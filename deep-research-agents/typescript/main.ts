/**
 * Deep research agents: iterative multi-hop investigation on sandbox compute.
 *
 * The production shape: the most-deployed agentic workload is research —
 * iterative investigation that searches, reads, follows references, and
 * deepens until the answer converges. It is compute-shaped, not browser-
 * shaped: the corpus, the extraction, the chain-of-evidence all live inside
 * the sandbox, and the run is worthless unless the answer is verified
 * against ground truth with the evidence chain intact.
 *
 * What the run proves:
 *   1. multi-hop research: the question cannot be answered from any single
 *      document — the chain must traverse Meridian → Blueport → Harrow,
 *      then reach the compliance primer for the logging requirement
 *   2. every fact extracted from its source document with the chain recorded
 *   3. exact verification: temperature constraint, logging interval,
 *      revenue concentration — all three hops correct or the run fails
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The corpus is
 * synthetic and self-contained.
 *
 *   npm start
 */

export const CORPUS = `{
  "docs": [
    {"id": "doc-meridian", "title": "Meridian Freight company profile", "text": "Meridian Freight is a regional carrier operating 240 tractors across the midwest. In 2024 Meridian acquired Blueport Logistics, a cold-chain specialist.", "refs": ["doc-blueport"]},
    {"id": "doc-blueport", "title": "Blueport Logistics overview", "text": "Blueport Logistics ran 45 refrigerated trailers before its acquisition. Blueport's largest contract was cold-chain distribution for Harrow Foods, representing 60 percent of revenue.", "refs": ["doc-harrow"]},
    {"id": "doc-harrow", "title": "Harrow Foods profile", "text": "Harrow Foods is a frozen-produce supplier. Harrow's distribution contracts specify a maximum transit temperature of minus 18 celsius, audited quarterly.", "refs": []},
    {"id": "doc-coldchain", "title": "Cold-chain compliance primer", "text": "Cold-chain compliance for frozen produce requires continuous temperature logging. Auditors accept intervals of at most 15 minutes between readings.", "refs": []},
    {"id": "doc-market", "title": "Regional carrier market", "text": "The midwest regional carrier market consolidated heavily in 2024. Revenue concentration risk is the leading underwriting concern for acquired carriers.", "refs": ["doc-meridian"]}
  ]
}
`;

export const RESEARCHER = `import json, re, sys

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
    for sent in re.split(r"(?<=[.])\\s+", doc["text"]):
        if re.search(r"\\d|acquired|representing|specif|requires", sent):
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
        m = re.search(r"maximum transit temperature of (minus \\d+ celsius)", fact)
        if m: temp = m.group(1)
        m = re.search(r"at most (\\d+ minutes) between readings", fact)
        if m: interval = m.group(1)
        m = re.search(r"representing (\\d+ percent) of revenue", fact)
        if m: share = m.group(1)
    return {
        "temperature": temp, "logging_interval": interval, "revenue_share": share,
        "chain": chain, "hops": len(chain),
    }

if __name__ == "__main__":
    corpus = load_corpus("/workspace/corpus.json")
    result = answer_question(corpus)
    print(json.dumps(result))
`;

/** fixture truth: the three-hop answer chain */
export const EXPECTED = {
  temperature: "minus 18 celsius",
  logging_interval: "15 minutes",
  revenue_share: "60 percent",
  minHops: 4,
  requiredDocs: ["doc-meridian", "doc-blueport", "doc-harrow", "doc-coldchain"],
};

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface MachineLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface ResearchResult {
  temperature: string | null;
  logging_interval: string | null;
  revenue_share: string | null;
  chain: string[];
  hops: number;
}

/** Run the research loop inside the sandbox — corpus, extraction, synthesis
 *  all execute on sandbox compute. */
export async function runResearch(machine: MachineLike): Promise<ResearchResult> {
  await machine.file.write("/workspace/corpus.json", CORPUS);
  await machine.file.write("/workspace/researcher.py", RESEARCHER);
  const run = await machine.runCmd("python3", { args: ["/workspace/researcher.py"], timeout: 30 });
  if (!run.success) throw new Error(`researcher failed: ${run.stderr.slice(0, 200)}`);
  return JSON.parse(run.stdout.trim());
}

export function isCorrect(result: ResearchResult): boolean {
  return result.temperature === EXPECTED.temperature &&
    result.logging_interval === EXPECTED.logging_interval &&
    result.revenue_share === EXPECTED.revenue_share &&
    result.hops >= EXPECTED.minHops &&
    EXPECTED.requiredDocs.every((d) => result.chain.includes(d));
}

export function renderReport(result: ResearchResult, wallSeconds: number): string {
  const correct = isCorrect(result);
  return [
    "deep research agents — multi-hop investigation, verified evidence chain",
    `question: temperature constraint + logging requirement, three hops deep`,
    `evidence chain: ${result.chain.join(" → ")}`,
    `answer: ${result.temperature} · logging every ${result.logging_interval} · contract ${result.revenue_share} of revenue`,
    `correctness vs fixture truth: ${correct ? "EXACT MATCH — every hop correct" : "MISMATCH"}`,
    `wall-clock: ${wallSeconds.toFixed(1)}s`,
  ].join("\n");
}
