#!/usr/bin/env tsx
/**
 * Legacy desktop-app automation (Linux): the computer-use pillar.
 *
 * The production shape: legacy desktop software — no API, no DOM, no
 * accessibility tree — driven exactly the way a human drives it: keyboard
 * and mouse at the display level. The proof chain in this guide is physical:
 * keystrokes are injected through the display, they land in a terminal
 * application's stdin, and the bytes come back verifiable in a file. If the
 * file contains the typed string, input injection genuinely works — nothing
 * simulated, nothing mocked.
 *
 * Linux-only today; the Windows section lands when Windows images ship.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start
 */

export const PROBE_STRING = "gravix-legacy-desktop-proof";
export const OUTPUT_PATH = "/workspace/typed.txt";

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }

/** The verified display contract: a client-level service, runtimeId first. */
export interface DisplayService {
  enable(runtimeId: string, options?: Record<string, unknown>): Promise<unknown>;
  status(runtimeId: string): Promise<any>;
  type(runtimeId: string, text: string, options?: Record<string, unknown>): Promise<unknown>;
  press(runtimeId: string, key: string, options?: Record<string, unknown>): Promise<unknown>;
  screenshot(runtimeId: string, options?: Record<string, unknown>): Promise<any>;
}
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

/** Discover the terminal application the desktop image actually ships —
 *  environment discovery, probed honestly, not guessed. */
export async function discoverTerminal(machine: MachineLike): Promise<string> {
  const probe = await machine.runCmd("sh", {
    args: ["-c", "for t in xterm xfce4-terminal gnome-terminal lxterminal mate-terminal; do command -v $t 2>/dev/null && break; done"],
    timeout: 20,
  });
  const terminal = probe.stdout.trim().split("\n")[0];
  if (!probe.success || !terminal) throw new Error("no terminal application found in the desktop image");
  return terminal;
}

/** The core proof: type into a real desktop application and read the bytes back. */
export async function proveInputInjection(display: DisplayService, machine: MachineLike): Promise<{ typed: string; echoed: string; matches: boolean }> {
  // the desktop agent boots asynchronously after the runtime starts —
  // synchronize on it: probe enable until the machine is in a state that allows it
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      await display.enable(machine.runtimeId, {});
      break;
    } catch (e) {
      if (Date.now() > deadline) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  const status = await display.status(machine.runtimeId);
  const statusText = JSON.stringify(status);
  if (!/enabled|running|active|true/i.test(statusText)) throw new Error(`desktop never enabled: ${statusText.slice(0, 200)}`);

  const terminal = await discoverTerminal(machine);

  // launch the terminal with stdin captured to a file — keystrokes become bytes
  await machine.runCmd("sh", {
    args: ["-c", `nohup ${terminal} -e "sh -c 'cat > ${OUTPUT_PATH}'" > /dev/null 2>&1 &`],
    timeout: 15,
  });
  // give the window time to appear and take focus — then type the probe
  await new Promise((r) => setTimeout(r, 4000));
  await display.type(machine.runtimeId, PROBE_STRING);
  await display.press(machine.runtimeId, "enter");

  // readiness probing: poll for the typed bytes in the output file
  let echoed = "";
  for (let attempt = 0; attempt < 20; attempt++) {
    const read = await machine.runCmd("cat", { args: [OUTPUT_PATH], timeout: 15 });
    echoed = read.stdout.trim();
    if (echoed.includes(PROBE_STRING)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return { typed: PROBE_STRING, echoed, matches: echoed.includes(PROBE_STRING) };
}

/** Visual evidence: screenshots before and after must differ — the display
 *  genuinely rendered the interaction. */
export async function captureVisualEvidence(display: DisplayService, machine: MachineLike): Promise<{ beforeBytes: number; afterBytes: number; differs: boolean }> {
  const before = await display.screenshot(machine.runtimeId, {});
  const beforeContent = screenshotContent(before);
  // type additional characters so the screen visibly changes
  await display.type(machine.runtimeId, "--visual-evidence-marker");
  await new Promise((r) => setTimeout(r, 1000));
  const after = await display.screenshot(machine.runtimeId, {});
  const afterContent = screenshotContent(after);
  return { beforeBytes: beforeContent.length, afterBytes: afterContent.length, differs: beforeContent !== afterContent };
}

function screenshotContent(shot: any): string {
  if (typeof shot === "string") return shot;
  if (shot && typeof shot === "object") {
    for (const key of ["data", "image", "png", "bytes", "base64"]) {
      if (typeof shot[key] === "string") return shot[key];
    }
    return JSON.stringify(shot);
  }
  return String(shot ?? "");
}

export function renderReport(proof: { typed: string; echoed: string; matches: boolean }, visual: { beforeBytes: number; afterBytes: number; differs: boolean }, wallSeconds: number): string {
  return [
    `input injection: typed "${proof.typed}" — file reads "${proof.echoed}" — ${proof.matches ? "PROOF HOLDS" : "PROOF FAILED"}`,
    `visual evidence: screenshot ${visual.beforeBytes}B → ${visual.afterBytes}B, display content ${visual.differs ? "changed" : "UNCHANGED"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s — physical input events, no API, no DOM`,
  ].join("\n");
}
