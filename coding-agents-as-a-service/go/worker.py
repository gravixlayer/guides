import json, sys

# the coding agent's work loop inside its sandbox: receive a task spec,
# implement, self-test, emit the artifact. Deterministic tasks make the
# service verifiable — production agents use models, but the SERVICE shape
# (isolation, fan-out, artifacts) is identical.

def task_fizzbuzz():
    code = "def fizzbuzz(n):\n    out = []\n    for i in range(1, n + 1):\n        out.append('FizzBuzz' if i % 15 == 0 else 'Fizz' if i % 3 == 0 else 'Buzz' if i % 5 == 0 else str(i))\n    return out\n"
    exec(code, globals())
    assert fizzbuzz(15)[14] == "FizzBuzz" and fizzbuzz(3)[2] == "Fizz"
    return {"artifact": "fizzbuzz.py", "lines": len(code.strip().split("\n")), "self_test": True}

def task_stats():
    code = "def median(xs):\n    s = sorted(xs)\n    n = len(s)\n    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2\n"
    exec(code, globals())
    assert median([3, 1, 2]) == 2 and median([4, 1, 3, 2]) == 2.5
    return {"artifact": "stats.py", "lines": len(code.strip().split("\n")), "self_test": True}

def task_slugify():
    code = "import re\ndef slugify(s):\n    return re.sub(r'-+', '-', re.sub(r'[^a-z0-9]+', '-', s.lower())).strip('-')\n"
    exec(code, globals())
    assert slugify("Hello, World!") == "hello-world" and slugify("  Multi   Space  ") == "multi-space"
    return {"artifact": "slugify.py", "lines": len(code.strip().split("\n")), "self_test": True}

TASKS = {"fizzbuzz": task_fizzbuzz, "stats": task_stats, "slugify": task_slugify}
result = TASKS[sys.argv[1]]()
result["task"] = sys.argv[1]
print(json.dumps(result))
