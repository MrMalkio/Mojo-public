---
name: whisper-to
description: Deliver a message directly into another agent's session ("whispering") instead
  of public channels (Asana comments, PR comments, Slack) — or start a brand-new session for
  an agent with a mission. Cross-harness: Claude Code, Codex, Antigravity CLI, OpenClaw agents
  (hermes-agent pending). Use when asked to "whisper to <agent/session>", "message that
  session directly", "resume their session with this", "have <agent> do X" via whisper, or
  when review feedback / findings should land in the exact session that owns the work.
---

# Whisper-To — direct session-to-session messaging

A **whisper** injects a message into an agent session's transcript so it arrives with that
session's full working context, off the public record. The receiving agent processes it as
a user turn and replies in its own session. Whispering is **harness-agnostic on the sending
side**: any agent or script that can run the host tooling can whisper to any store —
including its own harness (Codex→Codex, Claude→Claude) and, in principle, its own session
(self-whisper; supported mechanically, use cases TBD — mind the mid-turn rules).

Host script (the delivery engine — wraps every recipe):
`bin/whisper.mjs` in this skill's folder — `find` / `send` / `new` / `queue`.

## Step 1 — ROUTE FIRST: send vs new (do not skip)

**A whisper needs a target *thread*, not just a target *agent*.** "Whisper to Claude and have
it do the PR review" names an agent + a mission, NOT an existing thread. Decision:

1. Is there a specific existing session that owns this work (you have its id/title, or the
   requester named it)? → `send` into it.
2. Otherwise — the target is an agent name, a role, or a fresh mission → **`new`**: start a
   brand-new session in the target harness with the mission as the first message. Never go
   hunting for a thread with a name like your own session or the agent's name; if `find`
   returns no confident match, that is your answer — use `new`.
3. Target is a live Claude Code session and no fork is acceptable → `queue` (Switchboard).

## Step 2 — Identify the target harness

| Signal | Target | Reference |
|---|---|---|
| Codex, or a branch a Codex agent wrote | Codex | `references/codex.md` |
| Claude / a Claude Code (CCD) desktop session | Claude Code | `references/claude.md` |
| An OpenClaw agent (e.g. main) | OpenClaw | `references/openclaw.md` |
| hermes-agent (Nous) | Hermes | `references/hermes-agent.md` |
| Antigravity / `agy` / a Gemini agent on this machine | Antigravity CLI | `references/antigravity.md` |
| Only a session title known | search all stores | `whisper.mjs find "<title>"` |

Read the matching reference file for that harness's discovery, delivery, mid-turn rules,
and quirks. Do not improvise a delivery path that a reference file already defines.

## Universal contract (applies to every harness)

- **Route before you deliver** (Step 1). `new` for missions, `send` for threads.
- **Label sender AND reply path** — always pass `--from "<harness>:<session-id> (title)"`
  and `--reply <none|whisper|heimdall-mail:<peer>|file:<path>|free text>`. A whisper
  without a reply path strands the target. When requesting a `whisper` reply toward a
  CLAUDE sender, remember the reply forks and the human never sees it in the original
  thread — if human visibility matters, request a visible channel instead/in addition.
- **Model/effort per whisper:** `--model <name>` (all), `--effort <level>` (Codex and
  Antigravity) — one-turn overrides, like a user switching models before send. Cheap model
  for FYIs.
- **Pointer whispers:** payloads that are large ride the free channel (`heimdall mail send
  <peer>`, or a file); whisper a compact summary with `--payload-ref "<locator>"`. The
  script appends the standard retrieval block.
- **Cost:** a whisper costs the same as the user sending that message in that session —
  input replay of the thread. Warm cache ≈ 90% cheaper than cold; whisper into active
  threads or accept the cold price consciously.
- **Information, not actions:** headless resumes auto-decline MCP approvals (and Codex CLI
  whispered turns have no working sandbox; Antigravity denies every tool unless you pass
  `--yolo`) — if the whisper implies an action, do the action from your own session and say
  so, or grant tools deliberately.
- **Whisper reaches the CLI agent, not the IDE.** Antigravity's GUI-only powers (built-in
  browser, screen recording) are unreachable headlessly — never delegate work that needs
  them. Same caution for any harness: check the reference file before promising a capability.
- **Off-record means off-record:** decisions others need also go on the public channel.
- Never run two whispers into the same thread concurrently.

## From a Cowork/sandboxed agent

[Heimdall](https://github.com/MrMalkio/Heimdall) is the transport (sandbox has no host stores, ~45s call limit):

```bash
heimdall run "node \"<skill dir>/bin/whisper.mjs\" send --codex <uuid> --message-b64 <b64> --json" --on <host> --detached
heimdall job status <jid>
```

Same shape for `new` and `queue`. Whisper semantics live in the script, NOT in Heimdall.
(Known gap: ChatGPT-cloud Codex agents cannot reach Heimdall yet — tracked for the
Heimdall/bifrost roadmap; until bridged, cloud agents cannot whisper.)

## Switchboard (no-fork delivery into live Claude sessions)

`whisper.mjs queue --claude <ccd sessionId> --message-file … --from …` enqueues; an
attended CC relay session drains via send_message. Details, bootstrap prompt, and why the
drainer cannot be Heimdall/cron: `switchboard/SWITCHBOARD.md`.

## Installation

Copy the whole folder to `~/.claude/skills/whisper-to/` and `~/.codex/skills/whisper-to/`
(the same format works in both). Source: [Mojo](https://github.com/MrMalkio/Mojo-public/tree/main/whisper-to).

Related: [Upstream Relay](https://github.com/MrMalkio/upstream-relay) answers another
session's questions and approval requests (prompts and their answers); whisper-to carries
messages and missions.
