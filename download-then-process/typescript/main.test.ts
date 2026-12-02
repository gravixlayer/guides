import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PORTAL, ANALYZER, execute, signIn, download, startPortal, REPORTS } from "./main.js";

// The portal and analyzer ship as embedded Python — they must be valid
// Python and the analyzer must produce correct numbers on known input.
function pyCompile(name: string, src: string) {
  const dir = mkdtempSync(join(tmpdir(), "b5test-"));
  const f = join(dir, name);
  writeFileSync(f, src);
  execFileSync("python3", ["-m", "py_compile", f]);
  return dir;
}

test("portal is valid Python", () => {
  pyCompile("portal.py", PORTAL);
});

test("portal serves login, reports and generated download links", () => {
  assert.match(PORTAL, /id=email/);
  assert.match(PORTAL, /id=signin/);
  // links are f-string generated for n in (1,2,3) — assert template + range + route
  assert.match(PORTAL, /report-\{n\}\.csv/);
  assert.match(PORTAL, /for n in \(1,2,3\)/);
  assert.match(PORTAL, /\/download\/report-/);
  assert.match(PORTAL, /Content-Disposition.*attachment/);
  // the fixture dataset: 120 invoices across three vendors, deterministic seed
  assert.match(PORTAL, /random\.seed\(42\)/);
  assert.match(PORTAL, /range\(1, 121\)/);
});

test("analyzer is valid Python and correct on fixture data", () => {
  const dir = pyCompile("analyze.py", ANALYZER);
  writeFileSync(join(dir, "report-1.csv"), "invoice_id,vendor,amount,status\nINV-1,acme,100.0,paid\nINV-2,acme,50.0,pending\n");
  writeFileSync(join(dir, "report-2.csv"), "invoice_id,vendor,amount,status\nINV-3,globex,200.0,overdue\n");
  const out = JSON.parse(execFileSync("python3", [join(dir, "analyze.py"), join(dir, "report-1.csv"), join(dir, "report-2.csv")], { encoding: "utf-8" }));
  assert.equal(out.invoices, 3);
  assert.equal(out.total_amount, 350);
  assert.deepEqual(out.by_status, { paid: 1, pending: 1, overdue: 1 });
  assert.equal(out.by_vendor.acme, 150);
  assert.equal(out.by_vendor.globex, 200);
});

// ---- Orchestration coverage: the browser lifecycle against a scripted fake ----

type Cmd = { cmd: string; args?: string[]; background?: boolean };

function csvRows(n: number): string {
  const head = "invoice_id,vendor,amount,status\n";
  return head + Array.from({ length: n }, (_, i) => `INV-${1001 + i},acme-supplies,${(100 + i).toFixed(2)},paid`).join("\n") + "\n";
}

/** A fake runtime faithful to the live contract: the portal flow, downloads
 *  with UUID guest paths, and the analyzer executed for real Python output. */
function fakeRuntime(opts: { failSigninNav?: boolean } = {}) {
  const state = { page: "blank", emails: "", pw: "", downloads: [] as Array<{ filename: string; path: string; state: string; bytes: number }> };
  const kills: string[] = [];
  const cmds: Cmd[] = [];
  const files = new Map<string, string>();
  let clickCount = 0;
  const browser = {
    open: async () => ({ browserId: "b1", targets: [{ targetId: "t1" }] }),
    navigate: async (_b: string, url: string) => {
      if (opts.failSigninNav) return { settled: false, url };
      state.page = "login";
      return { settled: true, url };
    },
    evaluate: async (_b: string, expr: string) => {
      if (expr.includes("#email")) return { value: state.page !== "blank" };
      if (expr.includes("#pw").valueOf() && expr.includes(".value")) return { value: state.pw };
      if (expr.includes("location.pathname")) return { value: state.page === "reports" ? "/reports" : "/" };
      if (expr.includes("a.dl")) return { value: state.page === "reports" ? 3 : 0 };
      return { value: undefined };
    },
    fill: async (_b: string, target: { value: string }, opts: { text: string }) => {
      if (target.value === "#email") state.emails = opts.text;
      if (target.value === "#pw") state.pw = opts.text;
    },
    click: async (_b: string, target: { value: string }) => {
      clickCount++;
      if (target.value === "#signin" && state.pw === "demo-password") state.page = "reports";
      const m = target.value.match(/report-(\d)\.csv/);
      if (m && state.page === "reports" && Number(m[1]) <= 3) {
        const name = `report-${m[1]}.csv`;
        const content = csvRows(40);
        state.downloads.push({ filename: name, path: `/workspace/.gx-browser/b1/downloads/uuid-${m[1]}`, state: "completed", bytes: content.length });
        files.set(`/workspace/.gx-browser/b1/downloads/uuid-${m[1]}`, content);
      }
    },
    downloads: async () => state.downloads,
  };
  const runtime = {
    runtimeId: "fake-rt",
    browser,
    file: {
      write: async (path: string, content: string) => { files.set(path, content); },
      read: async (path: string) => ({ content: files.get(path) ?? "" }),
    },
    runCmd: async (cmd: string, o: { args?: string[]; background?: boolean } = {}) => {
      cmds.push({ cmd, args: o.args, background: o.background });
      if (cmd === "curl") return { success: true, exitCode: 0, stdout: "", stderr: "" };
      if (cmd === "python3" && o.args?.[0] === "/workspace/analyze.py") {
        // Run the real analyzer against the fake downloads — the numbers are real.
        const dir = mkdtempSync(join(tmpdir(), "b5ana-"));
        const a = join(dir, "analyze.py");
        writeFileSync(a, files.get("/workspace/analyze.py")!);
        const paths = o.args.slice(1).map((pp, i) => {
          const lp = join(dir, `r${i}.csv`);
          writeFileSync(lp, files.get(pp)!);
          return lp;
        });
        const stdout = execFileSync("python3", [a, ...paths], { encoding: "utf8" });
        return { success: true, exitCode: 0, stdout, stderr: "" };
      }
      return { success: true, exitCode: 0, stdout: "", stderr: "" };
    },
    kill: async () => { kills.push("kill"); },
  };
  return { runtime: runtime as unknown as Parameters<typeof execute>[0], state, kills, cmds, files, clicks: () => clickCount };
}

test("end-to-end against the fake: sign-in, three downloads, real analyzer output, artifacts written, machine killed", async () => {
  const f = fakeRuntime();
  const outDir = mkdtempSync(join(tmpdir(), "b5out-")) + "/";
  const summary = await execute(f.runtime, outDir);
  const parsed = JSON.parse(summary);
  assert.equal(parsed.invoices, 120); // 3 reports x 40 rows
  assert.equal(parsed.by_status.paid, 120);
  assert.ok(f.kills.length === 1);
  assert.equal(f.clicks(), 4); // sign-in + three download links
  assert.ok(JSON.parse(readFileSync(join(outDir, "summary.json"), "utf8")).invoices === 120);
  for (const name of REPORTS) assert.ok(readFileSync(join(outDir, name), "utf8").startsWith("invoice_id,"));
  const portalBg = f.cmds.find((c) => c.args?.[0] === "/workspace/portal.py");
  assert.ok(portalBg?.background === true); // the portal must not block the shell
});

test("signIn rejects an unsettled navigation rather than typing into a blank page", async () => {
  const f = fakeRuntime({ failSigninNav: true });
  await assert.rejects(signIn(f.runtime, "b1"), /did not settle/);
});

test("download rejects when the browser reports no completed entry", async () => {
  const f = fakeRuntime();
  f.state.page = "reports";
  // clicking a wrong selector produces no download entry
  await assert.rejects(download(f.runtime, "b1", "report-9.csv"), /did not complete/);
});

test("a crashed step still destroys the machine", async () => {
  const f = fakeRuntime({ failSigninNav: true });
  const outDir = mkdtempSync(join(tmpdir(), "b5out-")) + "/";
  await assert.rejects(execute(f.runtime, outDir), /did not settle/);
  assert.equal(f.kills.length, 1);
});

test("startPortal fails loudly when the readiness probe never passes", async () => {
  const dead = {
    runtimeId: "x",
    file: { write: async () => {} },
    runCmd: async () => ({ success: false, exitCode: 7, stdout: "", stderr: "curl: connection refused" }),
    kill: async () => {},
  } as unknown as Parameters<typeof startPortal>[0];
  await assert.rejects(startPortal(dead), /portal did not start/);
});
