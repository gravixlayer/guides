#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import {
  ENGINE, ENGINE_PORT, QUERIES, EXPECTED, askEngine, renderReport, type MachineLike,
} from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();

console.log("one machine — answer-engine fixture, one real browser…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await machine.file.write("/workspace/engine.py", ENGINE);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/engine.py >/workspace/engine.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${ENGINE_PORT}/`], timeout: 60 });
  if (!ready.success) throw new Error("engine never became ready");

  // control: what a non-browser sees — curl against the same URL gets the shell, no answer
  const shell = await machine.runCmd("curl", { args: [
    "-s", `http://127.0.0.1:${ENGINE_PORT}/search?q=${encodeURIComponent(QUERIES[0])}`], timeout: 15 });
  const shellHasAnswer = shell.stdout.includes("frequently cited");
  console.log(`control (plain HTTP client): ${shellHasAnswer ? "sees the answer — fixture broken" : "sees only the shell — content is JS-gated, as in production"}`);

  const { browserId } = await machine.browser.open({ headless: true });
  const results = [];
  console.log("asking questions through the browser…");
  for (const query of QUERIES) {
    const r = await askEngine(machine, browserId, query);
    results.push(r);
    console.log(`  "${query.slice(0, 40)}…" — ${r.citations.length} citations, brand ${r.brandCited ? "cited" : "absent"}`);
  }
  await machine.browser.close(browserId).catch(() => {});

  console.log();
  console.log(renderReport(results, (Date.now() - started) / 1000));
  const correct =
    JSON.stringify(results.map((r) => r.citations.length)) === JSON.stringify(EXPECTED.citationsPerQuery) &&
    results.filter((r) => r.brandCited).length === EXPECTED.brandMentions;
  process.exit(correct && !shellHasAnswer ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
