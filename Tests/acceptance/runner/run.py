#!/usr/bin/env python3
"""Acceptance runner behind Tests/acceptance/run.sh (FM-M-09).

Registry: <dir>/slices.json = {"journeys": {"J-xx": title}, "items": {"FM-..": [test files]}} where <dir> is
Tests/acceptance (or $FM_ACCEPTANCE_DIR for the runner's own self-tests). A test file's journey is its directory
journeys/J-xx/; files outside journeys/ (selftest/, closure/) belong to no journey. Every invocation first checks the registry
against the files on disk: missing or unregistered test files, journeys or items without tests are errors.
TS tests run with `node --test` (Node >= 22.18, type stripping); host slices drive swift/cargo/gradle from TS.
"""
import json
import os
import re
import subprocess
import sys

sys.dont_write_bytecode = True
A = os.environ.get("FM_ACCEPTANCE_DIR") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
JOURNEY = re.compile(r"^J-(0[1-9]|1[0-6])$")
ITEM = re.compile(r"^FM-[A-Z]{1,2}-\d{2}$")
SUMMARY = re.compile(r"^\S+ (tests|pass|fail|cancelled|skipped|todo) (\d+)$")  # unindented: the run's own summary


def die(msg, code=2):
    print(f"run.sh: {msg}", file=sys.stderr)
    sys.exit(code)


def load():
    try:
        reg = json.load(open(os.path.join(A, "slices.json"), encoding="utf-8"))
    except (OSError, ValueError) as e:
        die(f"cannot read registry slices.json: {e}")
    journeys, items = reg.get("journeys", {}), reg.get("items", {})
    problems = [f"bad journey id {j}" for j in journeys if not JOURNEY.match(j)]
    problems += [f"bad item id {i}" for i in items if not ITEM.match(i)]
    on_disk = set()
    for sub in ("journeys", "selftest", "closure"):
        for d, _, fs in os.walk(os.path.join(A, sub)):
            on_disk.update(os.path.relpath(os.path.join(d, f), A) for f in fs if ".test." in f)
    registered = {f for fs in items.values() for f in fs}
    problems += [f"registered test file missing: {f}" for f in sorted(registered - on_disk)]
    problems += [f"test file not registered to any item: {f}" for f in sorted(on_disk - registered)]
    problems += [f"item {i} has no tests (a slice is never empty)" for i, fs in items.items() if not fs]
    by_j = {j: sorted(f for f in registered if journey_of(f) == j) for j in journeys}
    problems += [f"journey {j} has no tests" for j, fs in by_j.items() if not fs]
    problems += [f"test file {f} names unknown journey" for f in registered if journey_of(f) and journey_of(f) not in journeys]
    if problems:
        die("registry inconsistent:\n  " + "\n  ".join(problems))
    return journeys, items, by_j


def journey_of(f):
    m = re.match(r"journeys/(J-\d\d)/", f)
    return m.group(1) if m else None


def run_node(label, files):
    out = subprocess.run(["node", "-p", "process.versions.node"], capture_output=True, text=True)
    ver = tuple(int(x) for x in (out.stdout.strip() or "0.0").split(".")[:2])
    if out.returncode != 0 or ver < (22, 18):
        die(f"Node >= 22.18 (TypeScript type stripping) required, found {out.stdout.strip() or 'none'}")
    print(f"run.sh: {label}: {len(files)} test file(s)", flush=True)
    env = dict(os.environ, FM_ACCEPTANCE_SELECTION=label, NODE_NO_WARNINGS="1")
    env.pop("NODE_TEST_CONTEXT", None)  # when nested under another `node --test`, still report as a top-level run
    # one file at a time: host slices drive cargo/gradle/xcodebuild/npm builds that must not race each other
    proc = subprocess.Popen(["node", "--test", "--test-concurrency=1", "--test-reporter=spec", *[os.path.join(A, f) for f in files]],
                            cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    counts, paths, empty = {}, {os.path.join(A, f) for f in files}, []
    for line in proc.stdout:
        sys.stdout.write(line)
        raw = line.rstrip()
        m = SUMMARY.match(raw)
        if m and m.group(1) not in counts:
            counts[m.group(1)] = int(m.group(2))
        # node reports a file that registered no test as one passing test named by its path
        if raw.startswith("\u2714 ") and raw[2:].split(" (")[0] in paths:
            empty.append(os.path.relpath(raw[2:].split(" (")[0], A))
    rc = proc.wait()
    bad = [f"{k} {counts.get(k, 0)}" for k in ("fail", "cancelled", "skipped", "todo") if counts.get(k, 0)]
    bad += [f"no test registered in {f}" for f in empty]
    if counts.get("tests", 0) == 0:
        bad.append("no test ran")
    ok = rc == 0 and not bad
    print(f"run.sh: {label}: {'PASS' if ok else 'FAIL'} ({counts.get('tests', 0)} tests, {counts.get('pass', 0)} passed"
          + (f"; {', '.join(bad)}" if bad else "") + ")")
    return 0 if ok else 1


def main(argv):
    if len(argv) not in (2, 3) or argv[1] not in ("--list", "--slice", "--journey", "--all") or (argv[1] in ("--slice", "--journey")) != (len(argv) == 3):
        die("usage: run.sh --list | --slice <ITEM-ID> | --journey <J-xx> | --all")
    journeys, items, by_j = load()
    mode = argv[1]
    if mode == "--list":
        for j, title in sorted(journeys.items()):
            print(f"journey {j}  {title}  :: {' '.join(by_j[j])}")
        for i in sorted(items):
            print(f"slice {i}  :: {' '.join(items[i])}")
        return 0
    if mode == "--slice":
        if argv[2] not in items:
            die(f"unknown item id {argv[2]!r} (no slice registered; see run.sh --list)")
        return run_node(f"slice {argv[2]}", items[argv[2]])
    if mode == "--journey":
        if argv[2] not in journeys:
            die(f"unknown journey id {argv[2]!r} (J-01..J-16)")
        return run_node(f"journey {argv[2]}", by_j[argv[2]])
    return run_node("all", sorted({f for fs in items.values() for f in fs}))


if __name__ == "__main__":
    sys.exit(main(sys.argv))
