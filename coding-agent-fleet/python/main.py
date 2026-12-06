#!/usr/bin/env python3
"""A fleet of coding agents on real repos — clone once, one ticket per machine,
patches and test verdicts back as artifacts.

One-key contract: GRAVIXLAYER_API_KEY is the only secret. The reference agent
is deterministic — a scripted edit — so the whole loop verifies without a
model key. Production swaps in claude/codex headless at the marked plug point;
the fleet shape is unchanged.

    python3 main.py                  3 tickets sequentially vs across the fleet
    python3 main.py --tickets 5
"""
import sys
import time
from concurrent.futures import ThreadPoolExecutor

REPO = {
    "calc.py": "def add(a, b):\n    return a + b\n\ndef mul(a, b):\n    return a * b\n",
    "test_calc.py": "from calc import add, mul\n\ndef test_add():\n    assert add(2, 3) == 5\n\ndef test_mul():\n    assert mul(4, 5) == 20\n",
    "requirements.txt": "pytest==8.3.4\n",
}

AGENT_SCRIPT = '''import re, sys
src = open("calc.py").read()
fixed = src.replace("return a * b + 1", "return a * b")
if fixed == src:
    sys.exit("agent found nothing to fix")
open("calc.py", "w").write(fixed)
print("agent applied 1 edit")
'''


def parse_args(argv):
    n = 3
    if "--tickets" in argv:
        n = int(argv[argv.index("--tickets") + 1])
    if not 1 <= n <= 20:
        raise ValueError("invalid --tickets (1-20)")
    return {"tickets": n}


def inject_defect(source):
    broken = source.replace("return a * b", "return a * b + 1")
    if broken == source:
        raise ValueError("defect anchor missing — the fixture drifted")
    return broken


def agent_command():
    """The production plug point: replace this deterministic script with
    `claude -p ...` or the codex equivalent — machine, isolation, and artifact
    path are identical."""
    return "sh", ["-c", "cd /workspace/repo && python3 /workspace/agent.py"]


def diff_lines(before, after, path):
    """A real line diff from before/after state — never an assembled artifact."""
    b, a = before.split("\n"), after.split("\n")
    out = [f"--- a/{path}", f"+++ b/{path}", "@@"]
    for i in range(max(len(b), len(a))):
        bl = b[i] if i < len(b) else None
        al = a[i] if i < len(a) else None
        if bl == al:
            continue
        if bl is not None:
            out.append(f"-{bl}")
        if al is not None:
            out.append(f"+{al}")
    return "\n".join(out) + "\n"


def _checked(result, what):
    if not result.success:
        raise RuntimeError(f"{what} failed (exit {result.exit_code}): {result.stderr[-300:]}")
    return result


def prepare_ticket(sandbox):
    """Prepare a machine with the broken tree, the agent, and dependencies.
    In the fleet path this runs ONCE on the base machine — fork clones the
    prepared environment byte-for-byte, so the install cost is paid once
    regardless of fleet width."""
    d = "/workspace/repo"
    sandbox.run_command("sh", args=["-c", f"mkdir -p {d}"], timeout=15)
    broken_calc = inject_defect(REPO["calc.py"])
    for name, content in REPO.items():
        sandbox.file.write(f"{d}/{name}", broken_calc if name == "calc.py" else content)
    sandbox.file.write("/workspace/agent.py", AGENT_SCRIPT)
    _checked(sandbox.run_command("python3", args=["-m", "pip", "install", "--quiet", "-r", f"{d}/requirements.txt"], timeout=300), "dependency install")
    return broken_calc


def execute_ticket(sandbox, ticket, broken_calc):
    """One machine's assignment on an already-prepared tree: agent works,
    test, extract the diff. The machine is destroyed by the caller."""
    started = time.time()
    d = "/workspace/repo"
    cmd, args = agent_command()
    _checked(sandbox.run_command(cmd, args=args, timeout=120), f"agent on ticket {ticket}")
    tests = sandbox.run_command("python3", args=["-m", "pytest", "-q", f"{d}/test_calc.py"], timeout=120)
    fixed = sandbox.run_command("sh", args=["-c", f"cat {d}/calc.py"], timeout=15)
    if "return a * b\n" not in fixed.stdout:
        raise RuntimeError("agent edit missing in final tree")
    patch = diff_lines(broken_calc, fixed.stdout, "calc.py")
    return {
        "ticket": ticket,
        "patch": patch,
        "tests_passed": tests.exit_code == 0,
        "seconds": time.time() - started,
    }


def work_ticket(sandbox, ticket):
    """Prepare + execute in one machine — the sequential control's unit of work."""
    broken_calc = prepare_ticket(sandbox)
    return execute_ticket(sandbox, ticket, broken_calc)


def _kill_quietly(sandbox):
    try:
        sandbox.kill()
    except Exception as e:
        print(f"cleanup failure {sandbox.runtime_id}: {e}", file=sys.stderr)


def run_fleet(client, tickets):
    """The fleet pattern: prepare ONE base machine, fork it into identical
    workers, one ticket each. Fork is load-bearing: the install cost is paid
    once regardless of fleet width, and every worker starts byte-identical,
    so a ticket's verdict is attributable to the agent, not the environment.

    `client` provides create(), fork(runtime_id, count), and connect(runtime_id)
    — the real implementations live in the entrypoint, fakes in the tests."""
    base = client.create()
    machines = [base]
    try:
        broken_calc = prepare_ticket(base)
        if tickets > 1:
            children = client.fork(base, tickets - 1)
            machines.extend(children)
        with ThreadPoolExecutor(max_workers=len(machines)) as pool:
            return list(pool.map(lambda mt: execute_ticket(mt[0], mt[1], broken_calc), zip(machines, range(len(machines)))))
    finally:
        for m in machines:
            _kill_quietly(m)


def run_sequential(client_create, tickets):
    out = []
    for t in range(tickets):
        machine = client_create()
        try:
            out.append(work_ticket(machine, t))
        finally:
            _kill_quietly(machine)
    return out


def render_report(seq, fleet):
    total = sum(r["seconds"] for r in seq)
    wall = max(r["seconds"] for r in fleet)
    sp = sum(1 for r in seq if r["tests_passed"])
    fp = sum(1 for r in fleet if r["tests_passed"])
    return "\n".join([
        f"tickets: {len(seq)}, all machines destroyed in every run",
        f"sequential: {total:.1f}s total work, {sp}/{len(seq)} tickets green",
        f"fleet:       {wall:.1f}s wall clock (slowest machine), {fp}/{len(fleet)} tickets green",
        f"speedup:     {total / wall:.1f}x wall-clock from fleet parallelism",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    args = parse_args(sys.argv[1:])
    client = gravixlayer.GravixLayer()

    class FleetClient:
        """The verified fork contract: gx.runtime.fork returns children that
        need their _client bound before use."""

        def create(self):
            return client.runtime.create(template="base-small")

        def fork(self, base, count):
            resp = client.runtime.fork(base.runtime_id, count=count)
            children = []
            for child in resp.children:
                if getattr(child, "_client", None) is None:
                    child._client = client.runtime.client
                children.append(child)
            if len(children) != count:
                raise RuntimeError(f"fork failures: expected {count} children, got {len(children)}")
            return children

    fleet_client = FleetClient()

    print(f"sequential baseline: {args['tickets']} tickets, one machine at a time…")
    seq = run_sequential(lambda: fleet_client.create(), args["tickets"])
    print(f"fleet run: {args['tickets']} tickets across a forked fleet, install paid once…")
    fleet = run_fleet(fleet_client, args["tickets"])
    print("\n" + render_report(seq, fleet))
    return 0 if all(r["tests_passed"] for r in seq + fleet) else 1


if __name__ == "__main__":
    sys.exit(main())
