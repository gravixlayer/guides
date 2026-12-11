import json, hashlib, time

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
