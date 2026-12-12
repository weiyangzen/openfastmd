# Real-host evidence logs (`fastmd-evidence/v1`)

T2 items (real GUI hosts, emulators, remote repositories) cannot be proven by a headless gate alone. Their proof is a
**structured text log** committed under `Tests/acceptance/evidence/<ITEM>/` and checked by `validate.py`.
Screenshots and recordings are never evidence and are never committed.

## Record

A log is a `.json` file (one record or a list of records) or a `.jsonl`/`.log` file (one record per line).

| Field | Required | Value |
|---|---|---|
| `schema` | yes | `"fastmd-evidence/v1"` |
| `item` | yes | blueprint item id, e.g. `FM-D-04` |
| `host_os` | yes | `macos` `windows` `ubuntu` `ios` `android` `web` `linux` |
| `host_version` | yes | as reported by the host (`macOS 26.1`, `Windows 11 24H2 (26100)`, `Ubuntu 24.04.1 LTS`, `Android API 35`) |
| `session` | yes | `aqua` `win32` `wayland` `x11` `ios-simulator` `android-emulator` `headless-browser` `cli` |
| `app_name`, `app_id`, `app_version` | yes | the app under test; `app_id` is one of the edition's identifiers in `release/identity.json`, `app_version` equals `VERSION` |
| `edition` | yes | `open` or `closed` |
| `recorded_at` | yes | ISO-8601 UTC, `2026-12-05T10:00:00Z` |
| `recorder` | yes | `automation` or `operator` |
| `scenarios` | yes | non-empty list of `{ name, result, observation }` (exactly these keys) |
| `host_arch`, `commit`, `cell`, `driver`, `notes` | no | free text; `commit` is a 7-40 digit hex sha |
| `trigger`, `owner_signoff` | no | `trigger`: `select-space` `open-with` `picker` `explicit-path`; a downgrade to `open-with` needs `owner_signoff` |

Scenario `name` matches `^[a-z0-9][a-z0-9:._-]*$` and is unique in its record; `result` is `pass`, `released` (the key
was handed back to the system, as the contract requires) or `fail`; `observation` (>= 8 characters) says what was seen.

`validate.py <log>` exits 0 only when every record is complete and well-typed **and** no scenario failed, and the text
contains no image/recording reference, no personal home path (`/Users/<name>`, `/home/<name>`, `C:\Users\<name>`;
neutral placeholders such as `example` are allowed) and no private IPv4 address. Empty files and `/dev/null` are invalid.

## Coverage

`requirements.json` names the scenario suites and, per item, what the union of its logs must reach (journey tests
call `lib/evidence.ts`):

- `per_session`: for each session, records of the item's `host_os` in that session cover the suite (`a|b` = either;
  `trigger-open-with` also needs a record with `trigger: "open-with"` and `owner_signoff`).
- `suites`: some records of the item cover the suite. `per_host`: keyed `os[|os][@version-substring]`.
- `launch_cells`: every ship cell of `release/matrix.json` has a passing `j14-launch-golden:<cell>` scenario.
- `same_commit`: all records name one `commit`, an ancestor of `HEAD` (closure on one commit).

| Item | Requirement |
|---|---|
| FM-D-01 | macOS, Aqua: `trigger` |
| FM-D-04 | Windows 11, Win32: `trigger`; `installer` |
| FM-D-05 | Ubuntu 24.04, Wayland and X11: `trigger` or signed `trigger-open-with`; `nautilus` |
| FM-M-04 | `writeback` on macOS and on a Tauri host; `mobile` on iOS, Android API 27 and API 35; launch of all 16 ship cells |
| FM-M-05 | `sync` (export checks, one community PR per public repo, no push loop, excluded-path patch refused) |
| FM-M-06 | `closure` on one commit |

## Drivers

`drivers/evidence_log.py` asks the operator for every scenario of a suite (nothing defaults to `pass`), writes the log
and validates it. Host wrappers fill in host version, arch and session:

    bash drivers/macos/record_evidence.sh  --item FM-D-01 --suite trigger --app-name ... --app-id ... --app-version ... --edition open --out evidence/FM-D-01/aqua.json
    bash drivers/ubuntu/record_evidence.sh --item FM-D-05 --suite trigger ...      # session from XDG_SESSION_TYPE
    powershell -File drivers\windows\record_evidence.ps1 -Item FM-D-04 -Suite trigger ...   # no Python needed
    ... --suite launch --cell open-web-noarch                                        # J-14 launch of one cell
