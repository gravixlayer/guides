#!/usr/bin/env tsx
/** Executable entrypoint — thin shell over the tested library. */
import { GravixLayer } from "gravixlayer";
import { ORDER_APP, ORDERS, slices, orderEntryActions, renderReport, verifyUnion, type MachineLike, type Order } from "./main.ts";

if (!process.env.GRAVIXLAYER_API_KEY) {
  console.error("error: GRAVIXLAYER_API_KEY is not set — the one required secret.");
  process.exit(1);
}

const started = Date.now();
const gx = new GravixLayer();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const desktop = gx.runtime.desktop as unknown as {
  enable(id: string): Promise<unknown>;
  act(id: string, batch: { actions: unknown[]; settleMs?: number; timeoutMs?: number }): Promise<unknown>;
  windows(id: string): Promise<{ windows: Array<{ id: number; title: string }> }>;
  windowOp(id: string, windowId: number, op: string): Promise<unknown>;
};

console.log("parent machine — preparing the workflow exactly once…");
const coldStart = Date.now();
const parent = (await gx.runtime.create({ template: "desktop-small" })) as unknown as MachineLike;
const children: MachineLike[] = [];

const shOn = async (m: MachineLike, cmd: string) => m.runCmd("sh", { args: ["-c", cmd], timeout: 30 });

try {
  await desktop.enable(parent.runtimeId);
  await sleep(8000);

  await shOn(parent, "mkdir -p /tmp/forkdemo");
  await parent.file.write("/tmp/forkdemo/app.py", ORDER_APP);
  await shOn(parent, "cd /tmp/forkdemo && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up");

  // the parent discovers anchors once — every fork inherits them
  const parentAnchors = (await shOn(parent, "cat /tmp/forkdemo/anchors.json")).stdout.trim();
  if (!parentAnchors) throw new Error("parent preparation incomplete — no anchors");

  // CONTROL: one order in the parent — the same workload, never forked.
  // If this lands and forks fail, the differentiator is the forked session itself.
  {
    const anchors = JSON.parse(parentAnchors);
    await desktop.act(parent.runtimeId, { actions: orderEntryActions(anchors, { order_id: "ORD-CTRL", customer: "Control Co", sku: "SKU-C", quantity: "1" }), settleMs: 400, timeoutMs: 20000 });
    await sleep(600);
    const ctrl = (await shOn(parent, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null")).stdout.trim();
    console.log(`  control: parent entry landed ${ctrl.split("\n").filter(Boolean).length} record(s)`);
    await shOn(parent, "rm -f /tmp/forkdemo/entries.jsonl");
  }
  const coldSeconds = (Date.now() - coldStart) / 1000;
  console.log(`prepared in ${coldSeconds.toFixed(1)}s — app running, anchors discovered`);

  console.log("forking mid-workflow ×3…");
  const forkStart = Date.now();
  const response = await gx.runtime.fork(parent.runtimeId, { count: 3 });
  const forkRuntimesFn = (gx as unknown as { forkRuntimes?: unknown }).forkRuntimes;
  const children_info = (response.children || []).filter((c: Record<string, unknown>) => c.runtimeId || c.runtime_id);
  if (children_info.length !== 3) throw new Error(`fork produced ${children_info.length}/3 children`);

  // each fork: verify inheritance, enter its slice — all in parallel
  const results = await Promise.all(
    children_info.map(async (info: Record<string, unknown>, i: number) => {
      const childId = (info.runtimeId || info.runtime_id) as string;
      const child = (await gx.runtime.connect(childId)) as unknown as MachineLike;
      children.push(child);

      // inheritance proof: the marker and anchors exist BEFORE any setup command
      const marker = (await shOn(child, "cat /tmp/forkdemo/app_was_running 2>/dev/null")).stdout.trim();
      const anchorsRaw = (await shOn(child, "cat /tmp/forkdemo/anchors.json 2>/dev/null")).stdout.trim();
      if (marker !== "yes" || !anchorsRaw) throw new Error(`fork ${i}: inheritance broken — marker=${marker} anchors=${!!anchorsRaw}`);
      const readyAt = Date.now();

      // read the CURRENT anchors — the forked app republishes continuously
      // because geometry is machine-local; the fork-time file is stale
      await sleep(1500);
      const freshRaw = (await shOn(child, "cat /tmp/forkdemo/anchors.json 2>/dev/null")).stdout.trim();
      const anchors = JSON.parse(freshRaw || anchorsRaw);
      // window activation — production RPA's first rule. The forked window is
      // present but unfocused; click-to-focus would consume the first click.
      const winsResult = await desktop.windows(childId);
      const appWin = winsResult.windows.find((w) => w.title.includes("OrderEntry"));
      if (appWin) {
        await desktop.windowOp(childId, appWin.id, "focus");
        await desktop.windowOp(childId, appWin.id, "raise");
      }
      await sleep(400);
      const slice = slices()[i];
      for (const order of slice) {
        try {
          await desktop.act(childId, { actions: orderEntryActions(anchors, order), settleMs: 1200, timeoutMs: 30000 });
        } catch (err) {
          console.log(`  fork ${i}: act error on ${order.order_id}: ${String(err).slice(0, 120)}`);
        }
        const sofar = (await shOn(child, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null")).stdout.trim();
        console.log(`  fork ${i}: after ${order.order_id} — store has ${sofar.split("\n").filter(Boolean).length} entries`);
      }
      const forkSeconds = (readyAt - forkStart) / 1000;

      const log = (await shOn(child, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null")).stdout.trim();
      const entries = log.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Order);
      console.log(`  fork ${i}: inheritance verified, ${entries.length}/3 orders entered, fork-to-ready ${forkSeconds.toFixed(1)}s`);
      return { entries, forkSeconds };
    }),
  );

  const stores = results.map((r) => r.entries);
  const forkSeconds = Math.max(...results.map((r) => r.forkSeconds));
  console.log();
  console.log(renderReport(stores, forkSeconds, coldSeconds, (Date.now() - started) / 1000));
  process.exit(verifyUnion(stores).exact ? 0 : 1);
} finally {
  await Promise.all([
    ...children.map((c) => c.kill().catch(() => {})),
    parent.kill().catch(() => {}),
  ]);
}
