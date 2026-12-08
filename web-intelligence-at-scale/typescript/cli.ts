#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { WEB, WEB_PORT, EXPECTED, crawlSite, renderReport, type MachineLike, type SiteFingerprint } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const HOSTS = [
  "alpha-logistics.example", "bravo-retail.example", "charlie-fintech.example",
  "delta-health.example", "echo-manufacturing.example", "foxtrot-saas.example",
  "golf-education.example", "hotel-energy.example", "india-media.example",
  "juliet-insurance.example", "kilo-automotive.example", "lima-realestate.example",
];

console.log("one machine — the miniature web fixture, browsers for parallel crawl…");
const machine = (await gx.runtime.create({ template: "browser-small" })) as unknown as MachineLike;

try {
  await machine.file.write("/workspace/web.py", WEB);
  await machine.runCmd("sh", { args: ["-c", "nohup python3 /workspace/web.py >/workspace/web.log 2>&1 &"], timeout: 15 });
  const ready = await machine.runCmd("curl", { args: [
    "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
    "-o", "/dev/null", `http://127.0.0.1:${WEB_PORT}/site/alpha-logistics.example`], timeout: 60 });
  if (!ready.success) throw new Error("web fixture never became ready");

  // parallel crawl: four browsers, three sites each — the batch shape
  const lanes = 4;
  console.log(`crawling ${HOSTS.length} sites across ${lanes} parallel browsers…`);
  const results: SiteFingerprint[] = [];
  const chunks: string[][] = Array.from({ length: lanes }, () => []);
  HOSTS.forEach((h, i) => chunks[i % lanes].push(h));
  await Promise.all(chunks.map(async (lane) => {
    const { browserId } = await machine.browser.open({ headless: true });
    try {
      for (const host of lane) {
        results.push(await crawlSite(machine, browserId, host));
      }
    } finally {
      await machine.browser.close(browserId).catch(() => {});
    }
  }));
  results.sort((a, b) => a.host.localeCompare(b.host));

  console.log();
  console.log(renderReport(results, (Date.now() - started) / 1000));
  const counts: Record<string, number> = {};
  for (const s of results) for (const tag of s.stack) counts[tag] = (counts[tag] || 0) + 1;
  const correct =
    results.length === EXPECTED.totalSites &&
    counts["react"] === EXPECTED.segments.react &&
    counts["php-legacy"] === EXPECTED.segments["php-legacy"] &&
    counts["jquery"] === EXPECTED.segments.jquery &&
    counts["static"] === EXPECTED.segments.static;
  process.exit(correct ? 0 : 1);
} finally {
  await machine.kill().catch(() => {});
}
