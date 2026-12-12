#!/usr/bin/env python3
"""validate.py <log>   validate one structured real-host evidence log (FM-M-09, SCHEMA.md). Exit 0 = valid.

<log> is a .json file (one record object or a list of records) or a .jsonl/.log file (one record per
non-empty line). Rejected: empty input, invalid JSON, missing/empty/unknown fields, bad enums or
timestamps, duplicate scenario names, any scenario with result "fail", image/recording references and
personal paths or private addresses anywhere in the text.
"""
import json
import re
import sys

SCHEMA = "fastmd-evidence/v1"
HOSTS = {"macos", "windows", "ubuntu", "ios", "android", "web", "linux"}
SESSIONS = {"aqua", "win32", "wayland", "x11", "ios-simulator", "android-emulator", "headless-browser", "cli"}
RESULTS = {"pass", "released", "fail"}
REQUIRED = {"schema", "item", "host_os", "host_version", "session", "app_name", "app_id", "app_version", "edition",
            "recorded_at", "recorder", "scenarios"}
OPTIONAL = {"host_arch", "commit", "trigger", "owner_signoff", "driver", "notes", "cell"}
TRIGGERS = {"select-space", "open-with", "picker", "explicit-path"}
ITEM = re.compile(r"^FM-[A-Z]{1,2}-\d{2}$")
STAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")
NAME = re.compile(r"^[a-z0-9][a-z0-9:._-]*$")
MEDIA = re.compile(r"\.(png|jpe?g|gif|webp|heic|bmp|tiff?|mov|mp4|m4v|webm|avi)\b|data:image/|screen[ _-]?shot|screen[ _-]?record", re.I)
PLACEHOLDERS = {"example", "user", "username", "you", "someone", "placeholder", "shared", "public", "runner",
                "linuxbrew", "demo", "test", "tester", "alice", "bob", "reader"}
HOME = [re.compile(r"/" + "Users" + r"/([A-Za-z0-9._-]+)"), re.compile(r"(?<![\w.])/" + "home" + r"/([A-Za-z0-9._-]+)"),
        re.compile(r"\b[A-Za-z]:(?:\\\\|\\|/)" + "Users" + r"(?:\\\\|\\|/)([A-Za-z0-9._-]+)", re.I)]
IPV4 = re.compile(r"(?<![\d.])(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}(?![\d.])")


def text_problems(text):
    out = []
    m = MEDIA.search(text)
    if m:
        out.append(f"image/recording reference {m.group(0)!r} (evidence is text only; screenshots are never committed)")
    for rx in HOME:
        for m in rx.finditer(text):
            if m.group(1).lower().rstrip(".") not in PLACEHOLDERS:
                out.append(f"personal path {m.group(0)!r}")
    for m in IPV4.finditer(text):
        a, b = int(m.group(1)), int(m.group(2))
        if a == 10 or (a == 172 and 16 <= b <= 31) or (a == 192 and b == 168):
            out.append(f"private address {m.group(0)!r}")
    return out


def record_problems(rec, where):
    if not isinstance(rec, dict):
        return [f"{where}: record is not an object"]
    out = [f"{where}: missing field {k}" for k in sorted(REQUIRED - set(rec))]
    out += [f"{where}: unknown field {k}" for k in sorted(set(rec) - REQUIRED - OPTIONAL)]
    for k in sorted((REQUIRED | OPTIONAL) & set(rec)):
        v = rec[k]
        if k != "scenarios" and (not isinstance(v, str) or not v.strip()):
            out.append(f"{where}: field {k} must be a non-empty string")
    checks = [("schema", lambda v: v == SCHEMA), ("item", ITEM.match), ("host_os", lambda v: v in HOSTS),
              ("session", lambda v: v in SESSIONS), ("edition", lambda v: v in ("open", "closed")),
              ("recorded_at", STAMP.match), ("recorder", lambda v: v in ("automation", "operator")),
              ("trigger", lambda v: v in TRIGGERS), ("commit", re.compile(r"^[0-9a-f]{7,40}$").match)]
    for k, ok in checks:
        if isinstance(rec.get(k), str) and rec[k].strip() and not ok(rec[k]):
            out.append(f"{where}: invalid {k} {rec[k]!r}")
    scen = rec.get("scenarios")
    if not isinstance(scen, list) or not scen:
        return out + [f"{where}: scenarios must be a non-empty list"]
    seen = set()
    for i, s in enumerate(scen):
        w = f"{where} scenario[{i}]"
        if not isinstance(s, dict) or set(s) != {"name", "result", "observation"}:
            out.append(f"{w}: needs exactly name, result, observation")
            continue
        if not isinstance(s["name"], str) or not NAME.match(s["name"]):
            out.append(f"{w}: invalid name {s['name']!r}")
        elif s["name"] in seen:
            out.append(f"{w}: duplicate scenario {s['name']}")
        seen.add(s["name"] if isinstance(s["name"], str) else None)
        if s["result"] not in RESULTS:
            out.append(f"{w}: result must be one of pass/released/fail")
        elif s["result"] == "fail":
            out.append(f"{w}: scenario {s['name']} failed on the host")
        if not isinstance(s["observation"], str) or len(s["observation"].strip()) < 8:
            out.append(f"{w}: observation must describe what was observed (>= 8 characters)")
    return out


def records(path, text):
    if path.endswith((".jsonl", ".log")):
        return [(f"line {n}", json.loads(line)) for n, line in enumerate(text.splitlines(), 1) if line.strip()]
    data = json.loads(text)
    return [(f"record {i}", r) for i, r in enumerate(data)] if isinstance(data, list) else [("record", data)]


def validate(path):
    try:
        text = open(path, encoding="utf-8-sig").read()  # tolerate the BOM PowerShell 5 writes
    except (OSError, UnicodeDecodeError) as e:
        return [f"cannot read {path}: {e}"]
    if not text.strip():
        return ["empty log"]
    try:
        recs = records(path, text)
    except ValueError as e:
        return [f"invalid JSON: {e}"]
    if not recs:
        return ["no records"]
    out = text_problems(text)
    for where, rec in recs:
        out += record_problems(rec, where)
    return out


def main(argv):
    if len(argv) != 2:
        sys.exit(__doc__)
    problems = validate(argv[1])
    for p in problems:
        print(f"{argv[1]}: {p}")
    print(f"validate: {argv[1]}: {'INVALID' if problems else 'valid'} ({len(problems)} problem(s))")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main(sys.argv)
