# Whispering to a Codex session

## Discovery
`~/.codex/session_index.jsonl` — flat JSONL `{id, thread_name, updated_at}`:
```bash
grep -i "PART OF TITLE" ~/.codex/session_index.jsonl
```
Transcripts: `~/.codex/sessions/YYYY/MM/DD/rollout-<ts>-<uuid>.jsonl`. `codex exec resume`
accepts a thread name, but prefer the UUID (titles truncate with "…").

## Delivery
```bash
node ".../whisper.mjs" send --codex <uuid|title> --cwd "<repo>" --message-file msg.md --from ... --reply ...
node ".../whisper.mjs" new  --codex --cwd "<repo>" --message-file mission.md ...   # brand-new thread
```
(Direct form: `codex exec resume <uuid> - < msg.md`.) Model/effort: `--model`, `--effort`
map to `-c model=…` / `-c model_reasoning_effort=…`.

## Mid-turn: NOT safe
Codex has no in-band message bus. `codex exec resume` spawns a second process — the
running agent never sees the whisper, and two writers on one rollout JSONL risk transcript
corruption. The script refuses if the rollout mtime is <60s old (`--force` overrides).
Whispers land between turns only.

## Quirks
- Headless resume does NOT update `session_index.jsonl`; the script bumps it (backs up to
  `session_index.jsonl.bak-whisper` first). Codex Desktop still may not render the new
  turns until the thread is re-read (app restart) — the rollout file is canonical.
- Whispered turns cannot run sandboxed commands: the standalone `codex` CLI lacks the
  Windows sandbox helper (ships only in the Desktop app package), so target-side exec
  fails with `orchestrator_helper_launch_failed`. Information, not actions.
- Desktop access-mode bug (openai/codex#36497): a thread's Full-access grant is per-turn
  composer state and silently reverts to workspace-write on reopen/app restart. If a
  whispered-to thread later prompt-storms its human, that's this bug, not the whisper.
- MCP approval prompts during a whispered turn are auto-declined (non-interactive).
