/**
 * Pre-warmed customer environments: prepare once, resume in milliseconds.
 *
 * The production shape: products that give every customer a coding or
 * analysis environment face the cold-start problem — dependency installs,
 * index builds, workspace preparation can take minutes, but customers expect
 * the environment to be there when they return. The warm shape: prepare the
 * environment once, pause it; when the customer comes back — minutes or days
 * later — resume and everything is exactly where it was, in milliseconds.
 *
 * What the run proves:
 *   1. real preparation work: a hash-chained workspace index (400k rounds),
 *      dependency manifest, application files
 *   2. pause and resume through the platform lifecycle — the machine is
 *      genuinely suspended in between
 *   3. byte-exact warm state after resume: same index hash, same manifest —
 *      nothing recomputed, nothing lost
 *   4. the timing proof: resume-to-ready is a fraction of cold preparation
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const SETUP = `import json, hashlib, time

# the expensive preparation a customer environment needs: dependency
# resolution, index building, cache warming. Deliberately compute-heavy
# enough that cold-start cost is measurable.
started = time.time()

# simulate dependency resolution + index build: hash-chained index of a
# synthetic workspace — real preparation work, not a sleep
state = b"workspace-seed"
for i in range(3_000_000):
    state = hashlib.sha256(state).digest()
index_hash = state.hex()

workspace = {
    "customer": "acme",
    "prepared_at": time.time(),
    "index_hash": index_hash,
    "packages": ["analyze-lib==2.1.0", "customer-sdk==1.4.2", "reporting==0.9.0"],
    "iterations": 3_000_000,
}
with open("/workspace/prepared-state.json", "w") as f:
    json.dump(workspace, f)
with open("/workspace/app.py", "w") as f:
    f.write("""import json, sys
state = json.load(open('/workspace/prepared-state.json'))
print(json.dumps({'customer': state['customer'], 'index_hash': state['index_hash'], 'packages': len(state['packages'])}))
""")
print(json.dumps({"prepared": True, "seconds": round(time.time() - started, 2), "index_hash": index_hash[:16]}))
`;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  pause(): Promise<unknown>;
  resume(): Promise<unknown>;
  kill(): Promise<unknown>;
}

export interface WarmResult {
  coldSeconds: number;
  resumeMs: number;
  indexHashBefore: string;
  indexHashAfter: string;
  stateIntact: boolean;
  packages: number;
}

/** The full lifecycle: prepare cold, pause, resume, verify byte-exact warmth. */
export async function measureWarmResume(machine: MachineLike): Promise<WarmResult> {
  // cold preparation — the work a customer should never wait for twice
  await machine.file.write("/workspace/setup.py", SETUP);
  const coldStart = Date.now();
  const prep = await machine.runCmd("python3", { args: ["/workspace/setup.py"], timeout: 120 });
  if (!prep.success) throw new Error(`preparation failed: ${prep.stderr.slice(0, 150)}`);
  const coldSeconds = (Date.now() - coldStart) / 1000;
  const prepOut = JSON.parse(prep.stdout.trim().split("\n").pop() || "{}");
  const hashBefore = prepOut.index_hash;

  // read full hash for exact comparison
  const hashRun = await machine.runCmd("python3", { args: ["-c",
    "import json; print(json.load(open('/workspace/prepared-state.json'))['index_hash'])"], timeout: 10 });
  const fullHashBefore = hashRun.stdout.trim();

  // the customer leaves — suspend the environment
  await machine.pause();

  // the customer returns — resume and measure time-to-ready
  const resumeStart = Date.now();
  await machine.resume();
  const ready = await machine.runCmd("python3", { args: ["/workspace/app.py"], timeout: 30 });
  const resumeMs = Date.now() - resumeStart;
  if (!ready.success) throw new Error(`post-resume app failed: ${ready.stderr.slice(0, 150)}`);
  const appOut = JSON.parse(ready.stdout.trim());

  return {
    coldSeconds,
    resumeMs,
    indexHashBefore: fullHashBefore,
    indexHashAfter: appOut.index_hash,
    stateIntact: appOut.index_hash === fullHashBefore && appOut.customer === "acme" && appOut.packages === 3,
    packages: appOut.packages,
  };
}

export function isCorrect(result: WarmResult): boolean {
  return result.stateIntact && result.indexHashBefore.length === 64
    && result.resumeMs < result.coldSeconds * 1000 * 0.9;
}

export function renderReport(result: WarmResult, wallSeconds: number): string {
  const correct = isCorrect(result);
  return [
    "pre-warmed customer environments — prepare once, resume warm",
    `cold preparation: ${result.coldSeconds.toFixed(1)}s — index build, dependency manifest, app files`,
    `pause → resume: machine suspended and resumed through the platform lifecycle`,
    `resume-to-ready: ${result.resumeMs}ms — vs ${(result.coldSeconds * 1000).toFixed(0)}ms cold`,
    `warm state: index hash ${result.indexHashBefore === result.indexHashAfter ? "byte-exact across suspension" : "CHANGED — warmth broken"}`,
    `correctness: ${correct ? "VERIFIED — nothing recomputed, nothing lost" : "FAILED"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
