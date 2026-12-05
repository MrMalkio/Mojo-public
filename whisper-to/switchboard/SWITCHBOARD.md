# Whisper Switchboard — no-fork delivery into live Claude Code sessions

## Why this exists

`claude -p --resume` always forks; the only no-fork channel into a CCD session is the
`ccd_session_mgmt.send_message` MCP tool, and that tool is **only callable from inside an
attended Claude Code session** (it is unavailable in scheduled-task / remote-dispatched
runs). Therefore the drainer cannot live in Heimdall's daemon or a cron job — [Heimdall](https://github.com/MrMalkio/Heimdall) can
*carry* whispers to this machine, but only a Claude session can inject them into another
Claude session. The Switchboard is that session.

## Architecture

```
any agent (Codex / Cowork via Heimdall / another CC session / a script)
    → whisper.mjs queue --claude <ccd sessionId> --message-... [--from ...]
    → switchboard/queue/<id>.json
        → SWITCHBOARD SESSION (attended CC session running /loop)
            → send_message(targetSessionId, message)   ← no fork, live delivery
            → move item to switchboard/delivered/  (or failed/ with reason)
```

Target session ids are the `local_*` ids from `ccd_session_mgmt.list_sessions`.

## Running the Switchboard (operator: one action, occasionally)

Open a new Claude Code Desktop session and paste:

> /loop You are the Whisper Switchboard. Each iteration, FIRST write the current ISO
> timestamp to "<skill dir>\switchboard\HEARTBEAT.txt"
> (overwrite). Then list files in
> "<skill dir>\switchboard\queue\". For each *.json item, read it
> and deliver its `message` to `targetSessionId` via ccd_session_mgmt.send_message, then
> move the file to ..\delivered\. If delivery fails (session archived/unattended/unknown),
> move it to ..\failed\ and append one line to ..\failed\LOG.md with the reason. Never
> modify message content. If the queue is empty, do nothing else. Pace yourself: check
> every few minutes when items were recently seen, otherwise back off to ~20-30 min.

### Workspace placement

**One Switchboard session serves ALL workspaces.** `send_message` targets sessions by
sessionId globally — the CCD session list spans every cwd — so the drain session's own
workspace is irrelevant to delivery. Recommendation: home it in
this skill's `switchboard\` folder as its working directory, deliberately outside every
project workspace, so it never collides with project sessions or shows up in project
contexts. There is no delivery reason to run more than one; the only reasons for
per-workspace instances would be org-level isolation policies — not applicable here.

This file is self-contained: the bootstrap prompt and heartbeat convention need nothing else.

### Registration / liveness convention

The session proves liveness by writing `HEARTBEAT.txt` every iteration (a CCD session
cannot easily learn its own sessionId — list_sessions excludes the current session — and
delivery doesn't need it: whispers go into the queue directory, not to the session). The
watchdog reads the heartbeat to distinguish three states and alert accordingly:
- no HEARTBEAT.txt → Switchboard was never started (alert: create it — this file, section
  above);
- stale heartbeat + stale queue items → Switchboard died (alert: restart it);
- fresh heartbeat + stale queue items → Switchboard is up but failing deliveries (check
  failed\LOG.md).

Maintenance reality: this is NOT zero-touch. The session must be (re)started after a
reboot or if it is closed. It is deliberately cheap while idle (empty-queue iterations are
near-free). If it is down, queued items simply wait — nothing is lost.

## Escalation path if the Switchboard is down

Senders who need delivery NOW and find their item unclaimed after one drain window may
fall back to `whisper.mjs send --claude <uuid> --allow-fork` (accepting the fork) or
`heimdall mail send` + a visible-channel ping.
