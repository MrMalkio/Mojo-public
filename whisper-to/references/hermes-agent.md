# Whispering to a hermes-agent session  (adapter v1 — delivery untested)

Hermes Agent (Nous Research): desktop app and CLI (`hermes` / `hermes-agent`, a pip install).
It often runs scheduled (cron) sessions, so treat it as live infrastructure. Config/profiles:
`~/.hermes/`.

## Discovery
SQLite session store, browsed via CLI (never touch the DB directly):
```bash
hermes sessions list          # Title | Preview | Last Active | ID
hermes sessions export ...    # JSONL/Markdown export if you need transcript content
```
IDs look like `20260731_073622_f9a4d8`; scheduled sessions start with `cron_`.

## Delivery
```bash
hermes -z "MESSAGE" --resume <SESSION_ID> --no-restore-cwd
```
- `-z/--oneshot`: single prompt, prints ONLY the final response to stdout — the exact
  headless-whisper shape.
- `--no-restore-cwd`: skip cd-ing into the session's recorded cwd unless you want it.
- Model override per whisper: `-m <MODEL> [--provider <PROVIDER>]`.
- By name instead of id: `hermes -z "..." --continue <SESSION_NAME>`.

## New session
```bash
hermes -z "MISSION"                # fresh session; ID is in the store afterwards
```
`--worktree` isolates it in a git worktree for parallel work.

## Mid-turn
Store is SQLite (transactional — no raw-JSONL two-writer corruption class), but the
behavior of resuming a session that a cron/gateway run is actively driving is UNVERIFIED.
Until tested: treat like Codex — avoid whispering into a session that is mid-run (check
`Last Active` recency in `hermes sessions list`), and never into a cron session near its
scheduled fire time.

## Quirks / notes
- The whisper contract applies: include the SENDER/REPLY block (compose via whisper.mjs
  conventions in your message text).
- `--pass-session-id` exists for making a session know its own id — useful for future
  registry/switchboard-style patterns.
- Repair note: the venv shim broke once (`ModuleNotFoundError: hermes_cli`); fix is the
  official path — `<venv>/Scripts/python.exe -m pip install -U hermes-agent`.
- TODO: wire `whisper.mjs send --hermes <id>` after first-use verification of `-z --resume`
  against a non-critical session.
