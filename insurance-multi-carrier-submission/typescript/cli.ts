#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import {
  quoteOneCarrier, bindWithApproval, renderReport,
  EXPECTED_QUOTES, EXPECTED_BEST, CARRIERS, type CarrierId, type MachineLike,
} from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const carriers = Object.keys(CARRIERS) as CarrierId[];

console.log("preparing three carrier workers — one machine each, in parallel…");
const machines = (await Promise.all(
  carriers.map(() => gx.runtime.create({ template: "browser-small" })),
)) as unknown as MachineLike[];

try {
  console.log("submitting one application to three carriers — parallel…");
  const quoteResults = await Promise.all(
    machines.map((m, i) =>
      quoteOneCarrier(m, carriers[i]).then((premium) => ({ carrier: carriers[i], premium })),
    ),
  );
  const quotes: Record<string, number> = {};
  for (const q of quoteResults) quotes[q.carrier] = q.premium;
  for (const c of carriers) console.log(`  ${c}: $${quotes[c]}`);

  const best = carriers.reduce((a, b) => (quotes[a] <= quotes[b] ? a : b));
  const bestMachine = machines[carriers.indexOf(best)];
  console.log(`best quote: ${best} at $${quotes[best]} — binding waits on broker approval…`);

  const result = await runBinding(bestMachine, best);
  console.log();
  console.log(renderReport(quotes, best, result, (Date.now() - started) / 1000));
  const correct =
    quotes.meridian === EXPECTED_QUOTES.meridian &&
    quotes.cascade === EXPECTED_QUOTES.cascade &&
    quotes.heartland === EXPECTED_QUOTES.heartland &&
    best === EXPECTED_BEST &&
    result.premium === EXPECTED_QUOTES[EXPECTED_BEST];
  process.exit(correct ? 0 : 1);
} finally {
  await Promise.all(machines.map((m) => m.kill().catch(() => {})));
}

/** Bind with a live broker: start the binding flow (which parks inside
 *  approvalRequest), concurrently stream events and resolve the approval. */
async function runBinding(machine: MachineLike, carrier: CarrierId) {
  // the binding flow needs its browser id visible to the broker before it
  // parks — share it through this holder
  const shared: { browserId?: string } = {};
  const binding = bindWithApprovalShared(machine, carrier, shared);
  const broker = (async () => {
    const deadline = Date.now() + 120_000;
    while (!shared.browserId && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    if (!shared.browserId) throw new Error("binding browser never opened");
    const stream = await machine.browser.events(shared.browserId);
    for await (const ev of stream as AsyncIterable<any>) {
      const detail = ev?.data?.detail ?? ev?.detail ?? {};
      if (detail.approval_id) {
        await machine.browser.approvalResolve(shared.browserId, detail.approval_id, true);
        console.log(`  broker approved binding (${detail.approval_id})`);
        return;
      }
      if (Date.now() > deadline) throw new Error("broker never saw the approval request");
    }
    throw new Error("event stream ended without an approval request");
  })();
  const [bound] = await Promise.all([binding, broker]);
  return bound;
}

async function bindWithApprovalShared(machine: MachineLike, carrier: CarrierId, shared: { browserId?: string }) {
  return bindWithApproval(machine, carrier, shared);
}
