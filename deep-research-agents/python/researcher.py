import json, re, sys

# the deep-research loop — runs IN the sandbox on sandbox compute:
# multi-hop question answering over the corpus with iterative deepening.

def load_corpus(path):
    with open(path) as f:
        return {d["id"]: d for d in json.load(f)["docs"]}

def search(corpus, query_terms):
    hits = []
    for doc in corpus.values():
        text = (doc["title"] + " " + doc["text"]).lower()
        score = sum(1 for t in query_terms if t.lower() in text)
        if score:
            hits.append((score, doc))
    return [d for _, d in sorted(hits, key=lambda x: -x[0])]

def extract_facts(doc):
    # fact extraction: sentences carrying numeric or relational claims
    facts = []
    for sent in re.split(r"(?<=[.])\s+", doc["text"]):
        if re.search(r"\d|acquired|representing|specif|requires", sent):
            facts.append((doc["id"], sent.strip()))
    return facts

def research(corpus, question, max_depth=3):
    """iterative deepening: search, extract, follow references, expand."""
    terms = [w for w in re.findall(r"[a-zA-Z]+", question) if len(w) > 3]
    seen, evidence, frontier = set(), [], search(corpus, terms)
    depth = 0
    while frontier and depth < max_depth:
        depth += 1
        next_frontier = []
        for doc in frontier:
            if doc["id"] in seen:
                continue
            seen.add(doc["id"])
            evidence.extend(extract_facts(doc))
            for ref in doc["refs"]:
                if ref not in seen and ref in corpus:
                    next_frontier.append(corpus[ref])
        frontier = next_frontier
    return evidence, sorted(seen)

def answer_question(corpus):
    q = "What temperature constraint applies to Meridians acquired cold-chain contract, and what logging interval does compliance require?"
    evidence, chain = research(corpus, q)
    temp, interval, share = None, None, None
    for _, fact in evidence:
        m = re.search(r"maximum transit temperature of (minus \d+ celsius)", fact)
        if m: temp = m.group(1)
        m = re.search(r"at most (\d+ minutes) between readings", fact)
        if m: interval = m.group(1)
        m = re.search(r"representing (\d+ percent) of revenue", fact)
        if m: share = m.group(1)
    return {
        "temperature": temp, "logging_interval": interval, "revenue_share": share,
        "chain": chain, "hops": len(chain),
    }

if __name__ == "__main__":
    corpus = load_corpus("/workspace/corpus.json")
    result = answer_question(corpus)
    print(json.dumps(result))
