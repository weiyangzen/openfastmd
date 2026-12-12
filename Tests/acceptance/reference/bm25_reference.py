#!/usr/bin/env python3
"""Reference ranking for golden/search_rank_fixture.json (FM-M-09; stdlib only).

  bm25_reference.py --check <fixture>   exit 0 when every tokenize case and every query's expected top-k
                                        equals this reference (and the scores are well separated)
  bm25_reference.py --write <fixture>   recompute tokenize_cases[].tokens and queries[].expected/scores

The normative specification is API_CONTRACT.md section "Search ranking"; this file is its executable form.
Three independent implementations (ui/ TS, iOS Swift, Android Kotlin) must reproduce `expected` exactly.
"""
import json
import math
import sys
import unicodedata

K1, B, EPS = 1.2, 0.75, 1e-9


def _cls(ch):
    o = ord(ch)
    if "a" <= ch <= "z" or "0" <= ch <= "9":
        return "W"
    if 0x3040 <= o <= 0x30FF or 0x3400 <= o <= 0x4DBF or 0x4E00 <= o <= 0x9FFF:
        return "C"
    return None


def runs(text):
    """[(class, run)] of maximal W / C runs after NFKC + lower-casing; everything else separates."""
    out, cur, kind = [], "", None
    for ch in unicodedata.normalize("NFKC", text).lower():
        k = _cls(ch)
        if k != kind and cur:
            out.append((kind, cur))
            cur = ""
        kind = k
        if k:
            cur += ch
    if cur:
        out.append((kind, cur))
    return out


def tokenize(text):
    toks = []
    for kind, run in runs(text):
        if kind == "W" or len(run) == 1:
            toks.append(run)
        else:
            toks.extend(run[i:i + 2] for i in range(len(run) - 1))
    return toks


class Index:
    def __init__(self, docs):
        self.docs = {d["id"]: tokenize(d["title"]) + tokenize(d["body"]) for d in docs}
        self.n = len(self.docs)
        self.avgdl = sum(len(t) for t in self.docs.values()) / self.n
        self.df = {}
        for toks in self.docs.values():
            for t in set(toks):
                self.df[t] = self.df.get(t, 0) + 1
        self.vocab = sorted(self.df)  # a trie in the products; a sorted list is equivalent for prefix lookup

    def score(self, term, doc):
        toks = self.docs[doc]
        tf = toks.count(term)
        if tf == 0:
            return 0.0
        df = self.df[term]
        idf = math.log(1.0 + (self.n - df + 0.5) / (df + 0.5))
        return idf * (tf * (K1 + 1.0)) / (tf + K1 * (1.0 - B + B * len(toks) / self.avgdl))

    def query(self, text, k):
        toks = tokenize(text)
        norm = unicodedata.normalize("NFKC", text).lower()
        prefix = toks[-1] if toks and norm and _cls(norm[-1]) == "W" else None
        full = []
        for t in (toks[:-1] if prefix else toks):
            if t not in full:
                full.append(t)
        expand = [t for t in self.vocab if prefix and t.startswith(prefix)]
        scored = []
        for doc in self.docs:
            s = 0.0
            for t in full:
                s += self.score(t, doc)
            if expand:
                s += max(self.score(t, doc) for t in expand)
            if s > 0.0:
                scored.append((doc, s))
        scored.sort(key=lambda x: x[0])
        scored.sort(key=lambda x: -x[1])  # stable: equal scores keep id order
        return scored[:k], scored[:k + 1]


def separated(rows):
    return all(a[1] - b[1] == 0.0 or a[1] - b[1] > 1e-6 for a, b in zip(rows, rows[1:]))


def main(argv):
    if len(argv) != 3 or argv[1] not in ("--check", "--write"):
        sys.exit(__doc__)
    path = argv[2]
    fx = json.load(open(path, encoding="utf-8"))
    idx, k, bad = Index(fx["documents"]), fx["spec"]["k"], []
    for case in fx["tokenize_cases"]:
        got = tokenize(case["text"])
        if argv[1] == "--write":
            case["tokens"] = got
        elif got != case["tokens"]:
            bad.append(f"tokenize {case['text']!r}: {got} != {case['tokens']}")
    for q in fx["queries"]:
        top, window = idx.query(q["text"], k)
        if not separated(window):
            bad.append(f"{q['id']}: scores within 1e-6 but not exactly tied: {window}")
        if argv[1] == "--write":
            q["expected"] = [d for d, _ in top]
            q["scores"] = [round(s, 6) for _, s in top]
        elif [d for d, _ in top] != q["expected"]:
            bad.append(f"{q['id']} {q['text']!r}: reference {[d for d, _ in top]} != fixture {q['expected']}")
    if argv[1] == "--write":
        lines = ['{', f' "schema": {json.dumps(fx["schema"])},', f' "spec": {json.dumps(fx["spec"], ensure_ascii=False)},']
        for key in ("tokenize_cases", "documents", "queries"):
            rows = [" " + json.dumps(r, ensure_ascii=False) for r in fx[key]]
            lines.append(f' "{key}": [\n' + ",\n".join(" " + r for r in rows) + "\n ]" + ("," if key != "queries" else ""))
        open(path, "w", encoding="utf-8").write("\n".join(lines) + "\n}\n")
    for b in bad:
        print("MISMATCH", b)
    print(f"bm25_reference: {len(fx['queries'])} queries, {len(fx['tokenize_cases'])} tokenize cases, {len(bad)} mismatch(es)")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main(sys.argv)
