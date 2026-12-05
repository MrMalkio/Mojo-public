# Whispering to a Claude Code session

## Discovery
- From inside a CCD session: `ccd_session_mgmt` MCP → `list_sessions` /
  `search_session_transcripts` (titles + `local_*` ids). Sees CCD sessions only.
- From the filesystem (works from any harness): `~/.claude/projects/<project-slug>/*.jsonl`
  — filename stem is the session UUID.

## Delivery — three routes, in preference order
1. **send_message (in-band, no fork, mid-turn safe).** From inside a CCD session:
   `ccd_session_mgmt.send_message(session_id, message)`. Delivers even while the target is
   RUNNING (queues as its next user turn). Cannot reach unattended (scheduled/remote)
   sessions. Does not burn a full agent turn.
2. **Switchboard queue (no fork, from anywhere).**
   `whisper.mjs queue --claude <ccd sessionId> --message-file … --from …` — an attended CC
   relay session drains it via send_message. See `../switchboard/SWITCHBOARD.md`.
3. **Fork-resume (from anywhere, FORKS).**
   `whisper.mjs send --claude <uuid> --allow-fork --cwd "<project dir>" …`
   (`claude -p --resume` under the hood). Continues the transcript under a NEW session id —
   the original live session never sees it, and the human is out of the loop on the reply.
   The script refuses without `--allow-fork` for exactly this reason.

## New session
`whisper.mjs new --claude --cwd "<repo>" --message-file mission.md` → `claude -p`;
result includes the new session id. `--model` supported; the claude CLI has no effort flag.

## Mid-turn
Route 1 is explicitly mid-turn safe. Routes 2–3 don't touch the live process (2 waits for
the drain; 3 forks), so there is no corruption risk — the concern is visibility, not safety.
