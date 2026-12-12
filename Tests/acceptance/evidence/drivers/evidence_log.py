#!/usr/bin/env python3
"""evidence_log.py - record one structured evidence log (SCHEMA.md) from what an operator or automation observed.

  evidence_log.py --item ID --host-os OS --host-version V --session S --app-name N --app-id ID --app-version V
                  --edition open|closed --suite NAME [--cell CELL] [--result name=pass|released|fail:observation]...
                  [--commit SHA] [--trigger T --owner-signoff TEXT] [--recorder automation|operator] [--out FILE]

Scenarios come from ../requirements.json (suite "launch" = the single scenario j14-launch-golden:<cell>).
Every scenario not given with --result is asked interactively; nothing is ever filled in by default.
The record is written as given (a "fail" stays "fail") and then checked with ../validate.py.
"""
import argparse
import datetime
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for k in ("item", "host-os", "host-version", "session", "app-name", "app-id", "app-version", "edition", "suite"):
        ap.add_argument("--" + k, required=True)
    for k in ("cell", "commit", "trigger", "owner-signoff", "host-arch", "out"):
        ap.add_argument("--" + k)
    ap.add_argument("--recorder", choices=("automation", "operator"), default="operator")
    ap.add_argument("--result", action="append", default=[])
    a = ap.parse_args()
    suites = json.load(open(os.path.join(HERE, "..", "requirements.json"), encoding="utf-8"))["suites"]
    wanted = {f"j14-launch-golden:{a.cell}": "pass"} if a.suite == "launch" else suites.get(a.suite)
    if not wanted or (a.suite == "launch" and not a.cell):
        sys.exit(f"unknown suite {a.suite!r} (or --cell missing for launch); known: {', '.join(sorted(suites))}, launch")
    given = {}
    for r in a.result:
        name, _, rest = r.partition("=")
        result, _, obs = rest.partition(":")
        given[name] = {"name": name, "result": result, "observation": obs}
    scenarios = []
    for name, expect in wanted.items():
        if name not in given:
            print(f"\nScenario {name} (a correct product gives: {expect})", file=sys.stderr)
            res = input("  observed result [pass/released/fail]: ").strip()
            obs = input("  what did you observe (one line): ").strip()
            given[name] = {"name": name, "result": res, "observation": obs}
        scenarios.append(given[name])
    rec = {"schema": "fastmd-evidence/v1", "item": a.item, "host_os": a.host_os, "host_version": a.host_version,
           "session": a.session, "app_name": a.app_name, "app_id": a.app_id, "app_version": a.app_version,
           "edition": a.edition, "recorded_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "recorder": a.recorder, "driver": os.path.basename(__file__), "scenarios": scenarios}
    for k in ("cell", "commit", "trigger", "owner_signoff", "host_arch"):
        if getattr(a, k):
            rec[k] = getattr(a, k)
    text = json.dumps(rec, ensure_ascii=False, indent=1) + "\n"
    if a.out:
        open(a.out, "w", encoding="utf-8").write(text)
    else:
        sys.stdout.write(text)
    if a.out:
        sys.exit(subprocess.run([sys.executable, os.path.join(HERE, "..", "validate.py"), a.out]).returncode)


if __name__ == "__main__":
    main()
