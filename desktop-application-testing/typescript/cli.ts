#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { AUT_APP, TEST_CASES, renderReport, verifySuite, type MachineLike } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

console.log("one desktop machine — the calculator under test…");
const machine = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
};

const sh = async (cmd: string) => machine.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(machine.runtimeId);
  await sleep(8000);

  await sh("mkdir -p /tmp/aut");
  await machine.file.write("/tmp/aut/calc.py", AUT_APP);
  await sh("cd /tmp/aut && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 calc.py > calc.log 2>&1 & sleep 4; echo up");

  const anchors = JSON.parse((await sh("cat /tmp/aut/anchors.json")).stdout.trim());

  console.log(`executing ${TEST_CASES.length} intent-driven cases — one batch each…`);
  for (const testCase of TEST_CASES) {
    const actions = testCase.keys.flatMap((k) => {
      const a = anchors[k];
      return [
        { kind: "click", x: a[0], y: a[1] },
        { kind: "wait", ms: 130 },
      ];
    });
    await desktop.act(machine.runtimeId, { actions, settleMs: 300, timeoutMs: 15000 });
    console.log(`  executed: ${testCase.name}`);
  }

  // the application's own results log is the verdict — backend truth
  const raw = (await sh("cat /tmp/aut/results.jsonl 2>/dev/null")).stdout.trim();
  const results = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l).result as string);

  console.log();
  console.log(renderReport(results, (Date.now() - started) / 1000));
  process.exit(verifySuite(results).exact ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
