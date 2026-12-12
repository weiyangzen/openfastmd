# tools/fm_gates

Non-author acceptance tooling of the unified refactor stack (FM-M-02).

- `guards/<name> <root> [path ...]` — 11 shared guards (python3, no dependencies). Exit 0 = clean, 1 = violations
  (one `path:line: [rule] message` per hit plus a summary line), 2 = usage error. With `<root>` = repository top they scan
  tracked + untracked-not-ignored files (or the given paths); any other root is walked as a plain directory.
  `budget_tally <root> <base-rev> <item>` and `commit_domain_guard <root> [<range>]` are git-mode guards.
- `fixtures/<guard>/{violation,clean}/` — planted violations; never part of a real scan.
- `selfcheck.sh` — proves every guard FAILs on its violation and PASSes on its clean fixture, plus runtime modes.
- `lib/gate_common.sh` — helpers sourced by `verify/gates/fm/<ID>.sh`; `lib/fmscan.py` — shared scanner library.
- `mermaid_diff/` — upstream differential referee pinned to `mermaid@11.14.0`: `differ.mjs <orig> <roundtripped>`
  (exit 0 equal / 1 different), `differ.mjs --verdict <file>...`, `family_roundtrip.mjs`, `import_corpus.mjs`.
- `topology_corpus.mjs` — valid/invalid topology corpus driver.
- `loc_legacy_allowlist.txt` — files over 800 LOC at the baseline, each exempt only until its owner item touches it.
- `item_contracts.md` — what each item gate runs and the interface contracts it assumes.
