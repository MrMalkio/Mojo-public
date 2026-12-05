# Whispering to an Antigravity session

Antigravity ships as **two separate agents with two separate stores**. Only one is reachable.

| Surface | Store | Whisperable |
|---|---|---|
| Antigravity CLI (`agy`, `%LOCALAPPDATA%\agy\bin\agy.exe`) | `~/.gemini/antigravity-cli/` | **yes** |
| Antigravity IDE (the Electron app, incl. its built-in browser + recording) | `~/.gemini/antigravity/` | **no** |

The CLI loads conversations from its own app-data dir only. Passing an IDE conversation id
to `--conversation` returns `failed to send message: trajectory not found` — clean failure,
nothing is written to the IDE thread. There is no headless entry point into the IDE agent,
so **IDE-only capabilities (built-in browser, screen/browser recording) cannot be
delegated by whisper.** A whispered Antigravity agent has no browser tools at all
(`view_file`, `run_command`, `search_web`, `read_url_content`, `invoke_subagent`, … only).

## Discovery
`~/.gemini/antigravity-cli/conversations/<uuid>.db` — one SQLite db per conversation
(plus `-wal`/`-shm` while live). Titles, when the CLI has written one, live in the shared
`~/.gemini/antigravity-cli/conversation_summaries.db` (`conversation_id`, `title`,
`preview`, `app_data_dir` — rows with `app_data_dir='antigravity'` belong to the IDE).
Headless print-mode conversations are often untitled, so match on the uuid.

```bash
node ".../whisper.mjs" find "<uuid fragment or title>"
```

## Delivery
```bash
node ".../whisper.mjs" new  --antigravity --cwd "<repo>" --message-file mission.md --from ... --reply ...
node ".../whisper.mjs" send --antigravity <uuid> --cwd "<repo>" --message-file msg.md --from ... --reply ...
```
(Direct form: `agy --output-format json --conversation <uuid> --print "<msg>"`.)
`--model` → `--model` (see `agy models`), `--effort` → `--effort` (`low|medium|high`),
`--timeout` → `--print-timeout` (default 10m; agy's own default is 5m).

## Resume is in place — no fork
Unlike `claude -p --resume`, `agy --conversation <uuid>` appends to the same conversation
and returns the same `conversation_id` with an incremented turn count. The script flags
`resumedInPlace: false` if the returned id ever differs.

## Mid-turn: NOT safe
Same shape as Codex: a second `agy` process, two writers on one SQLite store. The script
refuses if the conversation db/WAL was written <60s ago (`--force` overrides).

## Quirks
- **An unknown `--conversation` id does not error — it silently starts a NEW conversation.**
  A typo'd uuid is a silent misdelivery, so the script refuses any uuid with no `.db` in
  the CLI store. (An id that exists in the shared summaries index but not in the CLI store
  — i.e. an IDE thread — is the one case agy reports properly, as `trajectory not found`.)
- **Tools are auto-denied by default.** Headless mode cannot show a permission prompt, so
  any tool call dies with `jetski: no output produced — a tool required the "command"
  permission that headless mode cannot prompt for`. Information, not actions — unless you
  deliberately pass `--yolo` (→ `--dangerously-skip-permissions`), which auto-approves
  *every* tool call for that turn. Grant it only for a mission that must act.
- **The message rides in argv, not stdin.** `agy` ignores piped stdin (and treats `-` as a
  literal prompt), so the script spawns without a shell and passes the message as one argv
  element. Very large payloads risk the ~32 KB Windows command-line limit — use
  `--payload-ref` and keep the whisper itself small.
- `agy` logs `You are not logged into Antigravity` in `~/.gemini/antigravity-cli/cli.log`
  even on turns that succeed; it is not a reliable auth signal. The real signal is
  `"status":"SUCCESS"` in the JSON result.
- Skills/slash commands resolve from `~/.gemini/skills/`, which is a different set from
  `~/.claude/skills/`. Do not assume a skill named in a whisper exists on the AG side.
