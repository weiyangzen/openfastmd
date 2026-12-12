# Contributing

Thanks for helping improve FastMD. Small, focused pull requests are easier to review and validate than broad
refactors.

## Before You Start

- Open an issue or discussion first for behaviour changes, larger refactors or new feature work.
- Keep changes narrow and explain the user-facing effect clearly.
- Avoid mixing unrelated cleanup with functional changes.

## How Pull Requests Are Merged

The public repository has no hosted CI, so pull requests are not merged directly on GitHub:

1. A maintainer imports your pull request branch into an isolated branch of the development repository.
2. A boundary check rejects any patch that touches paths outside the published tree.
3. The full test suite of both FastMD editions runs on the local CI runner `ci-linux-x64`.
4. Once green, the commits are published back to the public repository, and your pull request is marked as merged
   because its commits are now on `main`.

Contributions are accepted under the MIT license (see `LICENSE`). Code contributed under MIT may also be used by the
closed edition of FastMD.

## Local Development

```bash
(cd apps/macos && swift build && swift test)   # macOS app
npm --prefix ui test                           # shared preview shell
cargo test                                     # Rust workspace
bash Tests/acceptance/run.sh --list            # acceptance journeys and slices
```

## How the Desktop Trigger Works

FastMD previews a Markdown file when you select it in the file manager and press Space. It takes over the key only
when all of these hold:

1. The host file manager is frontmost: Finder (macOS), Explorer (Windows 11) or GNOME Files (Ubuntu 24.04).
2. Exactly one item is selected, and it is a regular local `.md` file.
3. The key is a plain Space press (no modifiers, not an auto-repeat).
4. The file manager is not editing text (rename field, search box, path bar).

Everything else fails open: zero or multiple selection, a non-Markdown file, a folder, a failed or uncertain
selection query all hand the key back to the system unchanged (Quick Look, sushi, Explorer's default). A second
Space closes an unpinned preview, and `Esc` is intercepted only while a FastMD preview is visible. Selection changes
never read, index or render a file. The pointer only positions the preview window; it never decides which file is
previewed. Pull requests that add pointer-driven triggers, cursor polling or screen capture will not be accepted.

## Manual Validation

For changes that affect the trigger or the preview window, run the scenarios above on the host you changed and
record the result as a structured text log in the format described in `Tests/acceptance/evidence/SCHEMA.md`
(host version, session type, and per scenario `pass` / `released` / `fail` with an observation). Check it with
`python3 Tests/acceptance/evidence/validate.py <log>`.

Do not attach or commit screenshots or screen recordings: they are not accepted as evidence.

## Pull Request Expectations

- Include a short summary of what changed and why.
- State the host OS version, session type (for Ubuntu: Wayland or X11) and toolchain version for behaviour-sensitive
  fixes.
- List the commands and manual scenarios you ran, and their results.
- Update documentation when behaviour, setup or limits change.

## Keep Out of the Repository

- Local automation directories, editor state, logs and build artifacts (`.gitignore` keeps most of them out).
- Screenshots and screen recordings.
- Personal paths such as your home directory, machine names, internal network addresses and credentials. Use neutral
  placeholders such as `$HOME/...` or `/Users/example/...` in docs, fixtures and tests.
