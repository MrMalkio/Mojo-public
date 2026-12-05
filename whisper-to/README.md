# whisper-to

An agent skill that sends a message straight into another agent session, or starts a new session with a mission.

A **whisper** lands in the session that owns the work, with all of that session's context, instead of in a public channel such as a PR comment or Slack. The receiving agent reads it as a normal message and replies in its own session.

Works with Claude Code, Codex, the Antigravity CLI and OpenClaw (Hermes Agent notes included, delivery not wired yet).

## What it does

- **`send`**: deliver a message into an existing session.
- **`new`**: start a new session in any supported harness with a mission as its first message.
- **`find`**: look up a session by title or id across every local store.
- **`queue`**: deliver into a live Claude Code session without forking it, through the Switchboard (see [switchboard/SWITCHBOARD.md](switchboard/SWITCHBOARD.md)).

Every whisper says who sent it and how to reply, so the receiving agent never has to guess.

## Install

Copy this folder to `~/.claude/skills/whisper-to/` (Claude Code) and `~/.codex/skills/whisper-to/` (Codex). The agent reads [SKILL.md](SKILL.md); the delivery engine is [bin/whisper.mjs](bin/whisper.mjs) (Node.js 22 or later). Run it with no arguments to see every command.

Agents in a sandbox (for example Cowork) can whisper through [Heimdall](https://github.com/MrMalkio/Heimdall), which runs the script on the host machine.

## Related

- [Upstream Relay](https://github.com/MrMalkio/upstream-relay): answers another session's questions and approval requests. Use the relay for prompts and their answers, and whisper-to for messages and missions.
- More agent skills in [Mojo](https://github.com/MrMalkio/Mojo-public).
