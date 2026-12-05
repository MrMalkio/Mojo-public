# Whispering to an OpenClaw agent session  (adapter v1 — mechanically verified paths, delivery UNTESTED)

OpenClaw is the friendliest harness: it has a native gateway command for exactly this.

## Discovery
Store: `~/.openclaw/agents/<agentId>/sessions/<uuid>.jsonl` (+ `.trajectory*.jsonl`
siblings). Enumerate:
```bash
openclaw sessions            # list stored conversation sessions
ls ~/.openclaw/agents/*/sessions/*.jsonl
```

## Delivery
```bash
openclaw agent --agent <agentId> --session-id <uuid> --message-file msg.md --json
openclaw agent --agent <agentId> -m "short message" --json          # agent's main session
```
Add `--model <id>` for a per-turn model override (native support). `--deliver` additionally
pushes the reply out on the session's channel (Telegram/Slack/etc.) — leave it OFF for
quiet whispers, ON when the human should see the reply on their channel.

## New session
`openclaw agent --agent <agentId> --session-key agent:<agentId>:whisper-<topic> -m "..."` —
a fresh session key starts a fresh conversation.

## Mid-turn
Delivery goes through the **Gateway**, which owns session writes — so unlike Codex there
is no two-writer file risk; the gateway serializes. (Queueing behavior on a busy session:
verify on first use.)

## Notes
- The whisper contract still applies: include SENDER/REPLY block (compose the message with
  `whisper.mjs`'s `--from/--reply` conventions manually or via `--message-file`).
- `whisper.mjs` does not yet shell out to openclaw; use the CLI directly. TODO: add
  `send --openclaw <agentId>:<uuid>` to the script once first-use verifies gateway
  behavior.
- Gateway must be running (`openclaw status`); it typically is (autostart via gateway.cmd).
