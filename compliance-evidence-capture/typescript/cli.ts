#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import {
  CONSOLE, PORTAL_PORT, EXPECTED, captureEvidence, renderReport, waitFor, type MachineLike,
} from "./main.ts";

const css = (value: string) => ({ by: "css" as const, value });

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one machine — admin console fixture, auditor session…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await machine.file.write("/workspace/console.py", CONSOLE);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/console.py >/workspace/console.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${PORTAL_PORT}/login`], timeout: 60 });
  if (!ready.success) throw new Error("console never became ready");

  const { browserId } = await machine.browser.open({ headless: true });
  await machine.browser.navigate(browserId, `http://127.0.0.1:${PORTAL_PORT}/login`);
  await waitFor(machine, browserId, "!!document.querySelector('#user')", (v) => v === true, 10_000, "login render");
  await machine.browser.fill(browserId, css("#user"), { text: "auditor@example.com" });
  await machine.browser.fill(browserId, css("#password"), { text: "audit-pass" });
  await waitFor(machine, browserId, "document.querySelector('#password').value",
    (v) => v === "audit-pass", 5_000, "fill settling");
  await machine.browser.click(browserId, css("#signin"));
  // settle the login redirect before any further navigation — navigating
  // away mid-POST aborts the sign-in and the session never establishes
  await waitFor(machine, browserId, "document.querySelectorAll('tr.user-row').length",
    (v) => Number(v) === 3, 10_000, "login redirect landing");
  console.log("auditor signed in — capturing evidence surfaces…");

  const pack = await captureEvidence(machine, browserId);
  await machine.browser.close(browserId).catch(() => {});

  console.log();
  console.log(renderReport(pack, (Date.now() - started) / 1000));
  const usersCorrect = JSON.stringify(pack.users) === JSON.stringify(EXPECTED.users);
  const controlsCorrect = Object.entries(EXPECTED.controls).every(([k, v]) => pack.controls[k] === v);
  const correct = usersCorrect && controlsCorrect && pack.findings.length === EXPECTED.mfaPendingCount;
  process.exit(correct ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
