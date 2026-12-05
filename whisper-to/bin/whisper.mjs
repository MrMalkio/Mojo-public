#!/usr/bin/env node
// whisper.mjs — host-side delivery engine for the whisper-to skill.
//
// Runs ONLY on a host that owns the session stores (~/.codex, ~/.claude).
// Sandboxed/Cowork agents invoke it through Heimdall:
//   heimdall run "node \"<skill dir>/bin/whisper.mjs\" send --codex <uuid> --message-b64 <b64>" --on <host> --detached
//   heimdall job status <jid>
//
// Commands:
//   find <query>                          search all stores for a thread
//   send --codex <uuid|title> [opts]      whisper into an existing Codex thread
//   send --claude <uuid> --cwd <dir>      fork-resume a Claude Code session (see CAVEAT)
//   send --antigravity <uuid> [opts]      whisper into an existing Antigravity CLI conversation
//   new  --codex|--claude|--antigravity   start a brand-new thread with the message
// Message input (one required for send/new):
//   --message "text" | --message-file <path> | --message-b64 <base64 utf8>
// Options:
//   --cwd <dir>        working directory for the resumed/new agent (default: process cwd)
//   --model <name>     model override for this one turn (codex: -c model=…; claude/agy: --model)
//   --effort <level>   reasoning effort for this turn (codex: minimal|low|medium|high;
//                      antigravity: low|medium|high; claude: unsupported)
//   --timeout <dur>    antigravity only — agy --print-timeout (default 10m)
//   --yolo             antigravity only — pass --dangerously-skip-permissions so the
//                      whispered turn may actually run tools (default: tools auto-denied)
//   --payload-ref <s>  appends a standard "full payload lives at <s>" retrieval block —
//                      use with Heimdall mail / a file path so the whisper stays tiny
//   --from <s>         sender identity + session, e.g. "claude:03880242-... (PR review)"
//   --reply <s>        reply channel directive appended as a standard block. Forms:
//                        none                     — explicitly no reply wanted
//                        whisper                  — whisper back to the --from session
//                        heimdall-mail:<peer>     — reply via heimdall mail send <peer>
//                        file:<path>              — write the reply to a file
//                        any free text            — passed through verbatim
//                      Omitting --reply appends a "no reply channel was specified" note so
//                      the target never guesses.
//   --force            skip the Codex mid-turn (active-writer) guard
//   --allow-fork       required for send --claude (acknowledges the fork caveat)
//   --json             machine-readable result on stdout
//
// CAVEAT (--claude): `claude -p --resume` continues the transcript under a NEW
// session id (a fork). The original live session never sees it. The true
// mid-turn whisper for Claude targets is ccd_session_mgmt.send_message from
// inside a CCD session; this script is the from-anywhere fallback.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOME = os.homedir();
const CODEX_INDEX = path.join(HOME, ".codex", "session_index.jsonl");
const CODEX_SESSIONS = path.join(HOME, ".codex", "sessions");
const CLAUDE_PROJECTS = path.join(HOME, ".claude", "projects");
// Antigravity CLI (`agy`) store. The Antigravity IDE keeps its own conversations under
// ~/.gemini/antigravity/ — the CLI cannot reach those (see references/antigravity.md).
const AG_CLI_DIR = path.join(HOME, ".gemini", "antigravity-cli");
const AG_CONVERSATIONS = path.join(AG_CLI_DIR, "conversations");
const AG_SUMMARIES = path.join(AG_CLI_DIR, "conversation_summaries.db");
const AG_DEFAULT_TIMEOUT = "10m";
const ACTIVE_WRITER_WINDOW_MS = 60_000;

function fail(msg) { console.error(`whisper: ${msg}`); process.exit(1); }

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { args._.push(a); continue; }
    let key = a.slice(2);
    if (key === "ag") key = "antigravity"; // alias
    if (key === "force" || key === "json" || key === "allow-fork" || key === "yolo") { args[key] = true; continue; }
    if (["codex", "claude", "antigravity"].includes(key) && (argv[i + 1] === undefined || argv[i + 1].startsWith("--"))) {
      args[key] = true; continue; // bare flag form used by `new`
    }
    args[key] = argv[++i];
  }
  return args;
}

function readMessage(args) {
  let msg;
  if (args["message-b64"]) msg = Buffer.from(args["message-b64"], "base64").toString("utf8");
  else if (args["message-file"]) msg = fs.readFileSync(args["message-file"], "utf8");
  else if (args.message) msg = args.message;
  else fail("a message is required: --message, --message-file, or --message-b64");
  if (args["payload-ref"]) {
    msg += `\n\n---\nFULL PAYLOAD: this whisper is a pointer. The complete message/directive/` +
      `artifacts live at: ${args["payload-ref"]}\nRetrieve it from there before acting ` +
      `(e.g. \`heimdall mail read <peer>\` for a Heimdall mailbox ref, or read the path ` +
      `directly). Do not act on this summary alone if it conflicts with the full payload.`;
  }
  msg += `\n\n---\nSENDER${args.from ? `: ${args.from}` : ": (not specified)"}`;
  const reply = args.reply;
  if (reply === "none") {
    msg += `\nREPLY: none wanted. Absorb this and continue your work; do not spend a turn responding.`;
  } else if (reply === "whisper") {
    msg += `\nREPLY: whisper back to the sender session above using the whisper-to skill ` +
      `(host script: bin/whisper.mjs in the whisper-to skill folder). If the sender is a Claude ` +
      `session, note that a whispered reply FORKS and the human may not see it — if your ` +
      `reply needs human eyes, ALSO surface it on a visible channel (Heimdall mail, Asana, ` +
      `or a file the sender names).`;
  } else if (reply && reply.startsWith("heimdall-mail:")) {
    msg += `\nREPLY: send your reply with \`heimdall mail send ${reply.slice("heimdall-mail:".length)}\` ` +
      `(reference this whisper in the first line).`;
  } else if (reply && reply.startsWith("file:")) {
    msg += `\nREPLY: write your reply to ${reply.slice("file:".length)} (create parent dirs if needed).`;
  } else if (reply) {
    msg += `\nREPLY: ${reply}`;
  } else {
    msg += `\nREPLY: no reply channel was specified by the sender. If you need to respond, ` +
      `use \`heimdall mail send\` toward the sender's machine/peer rather than guessing a ` +
      `session to whisper.`;
  }
  return msg;
}

function codexTurnOverrides(args) {
  const extra = [];
  if (args.model) extra.push("-c", `model="${args.model}"`);
  if (args.effort) extra.push("-c", `model_reasoning_effort="${args.effort}"`);
  return extra;
}

function claudeTurnOverrides(args) {
  const extra = [];
  if (args.model) extra.push("--model", args.model);
  if (args.effort) console.error("whisper: note — --effort is not supported by the claude CLI; ignored");
  return extra;
}

function agTurnOverrides(args) {
  const extra = ["--output-format", "json", "--print-timeout", args.timeout || AG_DEFAULT_TIMEOUT];
  if (args.model) extra.push("--model", args.model);
  if (args.effort) extra.push("--effort", args.effort);
  if (args.yolo) extra.push("--dangerously-skip-permissions");
  return extra;
}

function agConversationDb(uuid) {
  const p = path.join(AG_CONVERSATIONS, `${uuid}.db`);
  return fs.existsSync(p) ? p : null;
}

// Newest mtime across the conversation db and its WAL/SHM sidecars — agy writes the WAL
// during a live turn, so the bare .db mtime alone under-reports activity.
function agConversationMtimeMs(uuid) {
  let newest = 0;
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = path.join(AG_CONVERSATIONS, `${uuid}.db${suffix}`);
    try { newest = Math.max(newest, fs.statSync(p).mtimeMs); } catch {}
  }
  return newest;
}

// Titles live in a shared index that also covers the IDE's conversations; best-effort only
// (the CLI does not always summarise a headless conversation, and the db may be locked).
function agSummaries() {
  if (!fs.existsSync(AG_SUMMARIES)) return new Map();
  try {
    // node:sqlite is Node >=22 only, and the db can be locked by a running agy — soft-fail.
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const db = new DatabaseSync(AG_SUMMARIES, { readOnly: true });
    const rows = db.prepare("select conversation_id, title, preview from conversation_summaries").all();
    db.close();
    return new Map(rows.map((r) => [r.conversation_id, r]));
  } catch { return new Map(); }
}

function agEntries() {
  if (!fs.existsSync(AG_CONVERSATIONS)) return [];
  const summaries = agSummaries();
  return fs.readdirSync(AG_CONVERSATIONS)
    .filter((f) => f.endsWith(".db"))
    .map((f) => {
      const id = f.replace(/\.db$/, "");
      const s = summaries.get(id) || {};
      return { harness: "antigravity", id, title: s.title || "", preview: s.preview || "",
        updated_at: new Date(agConversationMtimeMs(id)).toISOString() };
    });
}

function codexIndexEntries() {
  if (!fs.existsSync(CODEX_INDEX)) return [];
  return fs.readFileSync(CODEX_INDEX, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
}

function findCodexRollout(uuid) {
  // sessions/YYYY/MM/DD/rollout-<ts>-<uuid>.jsonl — walk shallow date tree.
  if (!fs.existsSync(CODEX_SESSIONS)) return null;
  for (const y of fs.readdirSync(CODEX_SESSIONS)) {
    const yd = path.join(CODEX_SESSIONS, y);
    if (!fs.statSync(yd).isDirectory()) continue;
    for (const m of fs.readdirSync(yd)) {
      const md = path.join(yd, m);
      if (!fs.statSync(md).isDirectory()) continue;
      for (const d of fs.readdirSync(md)) {
        const dd = path.join(md, d);
        if (!fs.statSync(dd).isDirectory()) continue;
        const hit = fs.readdirSync(dd).find((f) => f.includes(uuid) && f.endsWith(".jsonl"));
        if (hit) return path.join(dd, hit);
      }
    }
  }
  return null;
}

function resolveCodexId(idOrTitle) {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrTitle)) return idOrTitle;
  const q = idOrTitle.toLowerCase();
  const hits = codexIndexEntries().filter((e) => (e.thread_name || "").toLowerCase().includes(q));
  if (hits.length === 0) fail(`no Codex thread matches "${idOrTitle}"`);
  if (hits.length > 1) fail(`ambiguous title "${idOrTitle}" (${hits.length} matches) — use the UUID:\n` +
    hits.map((h) => `  ${h.id}  ${h.thread_name}`).join("\n"));
  return hits[0].id;
}

function bumpCodexIndex(uuid) {
  try {
    fs.copyFileSync(CODEX_INDEX, `${CODEX_INDEX}.bak-whisper`);
    const out = fs.readFileSync(CODEX_INDEX, "utf8").split("\n").filter(Boolean).map((l) => {
      try {
        const o = JSON.parse(l);
        if (o.id === uuid) { o.updated_at = new Date().toISOString(); return JSON.stringify(o); }
      } catch {}
      return l;
    });
    fs.writeFileSync(CODEX_INDEX, out.join("\n") + "\n");
    return true;
  } catch { return false; }
}

function run(cmd, cmdArgs, { cwd, input, shell }) {
  const r = spawnSync(cmd, cmdArgs, {
    cwd: cwd || process.cwd(),
    input,
    encoding: "utf8",
    // shell resolves .cmd shims on Windows, but mangles argv that carries newlines/quotes —
    // callers that pass the message as an argv element (agy) must opt out.
    shell: shell ?? process.platform === "win32",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) fail(`${cmd} failed to start: ${r.error.message}`);
  return r;
}

// agy --output-format json prints one JSON object, sometimes preceded by `jetski:` notices.
function parseAgResult(stdout) {
  for (const line of (stdout || "").split("\n").reverse()) {
    const t = line.trim();
    if (!t.startsWith("{")) continue;
    try { return JSON.parse(t); } catch {}
  }
  return null;
}

function emit(result, json) {
  if (json) { console.log(JSON.stringify(result, null, 2)); return; }
  console.log(result.ok ? "whisper delivered" : "whisper FAILED");
  for (const [k, v] of Object.entries(result)) if (k !== "outputTail") console.log(`  ${k}: ${v}`);
  if (result.outputTail) console.log(`--- agent output (tail) ---\n${result.outputTail}`);
}

const [command, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);

if (command === "find") {
  const q = (args._[0] || "").toLowerCase();
  if (!q) fail("usage: whisper find <query>");
  const results = [];
  for (const e of codexIndexEntries())
    if ((e.thread_name || "").toLowerCase().includes(q))
      results.push({ harness: "codex", id: e.id, title: e.thread_name, updated_at: e.updated_at });
  if (fs.existsSync(CLAUDE_PROJECTS))
    for (const slug of fs.readdirSync(CLAUDE_PROJECTS)) {
      const dir = path.join(CLAUDE_PROJECTS, slug);
      if (!fs.statSync(dir).isDirectory()) continue;
      for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")))
        if (slug.toLowerCase().includes(q) || f.toLowerCase().includes(q))
          results.push({ harness: "claude", id: f.replace(/\.jsonl$/, ""), project: slug,
            updated_at: fs.statSync(path.join(dir, f)).mtime.toISOString() });
    }
  for (const e of agEntries())
    if (`${e.id} ${e.title} ${e.preview}`.toLowerCase().includes(q)) results.push(e);
  console.log(JSON.stringify(results, null, 2));
  process.exit(0);
}

if (command === "send" && args.codex) {
  const uuid = resolveCodexId(typeof args.codex === "string" ? args.codex : fail("send --codex needs <uuid|title>"));
  const message = readMessage(args);
  const rollout = findCodexRollout(uuid);
  if (rollout && !args.force) {
    const ageMs = Date.now() - fs.statSync(rollout).mtimeMs;
    if (ageMs < ACTIVE_WRITER_WINDOW_MS)
      fail(`thread looks LIVE (rollout written ${Math.round(ageMs / 1000)}s ago). ` +
        `Whispering mid-turn risks transcript corruption — wait, or pass --force.`);
  }
  const r = run("codex", ["exec", ...codexTurnOverrides(args), "resume", uuid, "-"], { cwd: args.cwd, input: message });
  const indexBumped = bumpCodexIndex(uuid);
  emit({ ok: r.status === 0, harness: "codex", threadId: uuid, rollout, indexBumped,
    deliveredAt: new Date().toISOString(),
    outputTail: (r.stdout || "").split("\n").slice(-15).join("\n") }, args.json);
  process.exit(r.status === 0 ? 0 : 1);
}

if (command === "send" && args.claude) {
  const uuid = typeof args.claude === "string" ? args.claude : fail("send --claude needs <uuid>");
  if (!args["allow-fork"])
    fail("send --claude FORKS: `claude -p --resume` continues the transcript under a NEW " +
      "session id — the original live session never sees it. For true in-band delivery use " +
      "ccd_session_mgmt.send_message from inside a CCD session. If a fork is acceptable, " +
      "re-run with --allow-fork.");
  const message = readMessage(args);
  const r = run("claude", ["-p", "--resume", uuid, "--output-format", "json", ...claudeTurnOverrides(args)], { cwd: args.cwd, input: message });
  let newSessionId = null;
  try { newSessionId = JSON.parse(r.stdout).session_id ?? null; } catch {}
  emit({ ok: r.status === 0, harness: "claude", resumedFrom: uuid, forkedSessionId: newSessionId,
    caveat: "fork — original session does not see this; use ccd send_message for live delivery",
    deliveredAt: new Date().toISOString(),
    outputTail: (r.stdout || r.stderr || "").split("\n").slice(-8).join("\n") }, args.json);
  process.exit(r.status === 0 ? 0 : 1);
}

if (command === "send" && args.antigravity) {
  const uuid = typeof args.antigravity === "string" ? args.antigravity : fail("send --antigravity needs <uuid>");
  // agy silently STARTS A NEW conversation when --conversation names an id it cannot load,
  // so an unverified id is a silent misdelivery, not an error. Refuse up front.
  if (!agConversationDb(uuid))
    fail(`no Antigravity CLI conversation ${uuid} in ${AG_CONVERSATIONS}.\n` +
      `agy would silently start a NEW conversation instead of resuming — refusing. ` +
      `Run \`whisper find <query>\`, or use \`new --antigravity\` if a fresh thread is what you want. ` +
      `(Antigravity IDE conversations live in ~/.gemini/antigravity/ and are NOT reachable from the CLI.)`);
  const message = readMessage(args);
  if (!args.force) {
    const ageMs = Date.now() - agConversationMtimeMs(uuid);
    if (ageMs < ACTIVE_WRITER_WINDOW_MS)
      fail(`conversation looks LIVE (store written ${Math.round(ageMs / 1000)}s ago). ` +
        `Whispering mid-turn risks transcript corruption — wait, or pass --force.`);
  }
  const r = run("agy", [...agTurnOverrides(args), "--conversation", uuid, "--print", message],
    { cwd: args.cwd, shell: false });
  const res = parseAgResult(r.stdout);
  const forked = res?.conversation_id && res.conversation_id !== uuid;
  emit({ ok: r.status === 0 && res?.status === "SUCCESS" && !forked, harness: "antigravity",
    threadId: res?.conversation_id ?? uuid, resumedInPlace: !forked,
    agStatus: res?.status ?? "(unparsed)", agError: res?.error,
    toolsEnabled: Boolean(args.yolo), deliveredAt: new Date().toISOString(),
    outputTail: (res?.response ?? r.stdout ?? r.stderr ?? "").split("\n").slice(-15).join("\n") }, args.json);
  process.exit(r.status === 0 && res?.status === "SUCCESS" && !forked ? 0 : 1);
}

if (command === "new") {
  const message = readMessage(args);
  if (args.codex) {
    const r = run("codex", ["exec", ...codexTurnOverrides(args), "-"], { cwd: args.cwd, input: message });
    const last = codexIndexEntries().at(-1) || {};
    emit({ ok: r.status === 0, harness: "codex", threadId: last.id ?? "(see ~/.codex/session_index.jsonl)",
      title: last.thread_name, deliveredAt: new Date().toISOString(),
      outputTail: (r.stdout || "").split("\n").slice(-15).join("\n") }, args.json);
    process.exit(r.status === 0 ? 0 : 1);
  }
  if (args.claude) {
    const r = run("claude", ["-p", "--output-format", "json", ...claudeTurnOverrides(args)], { cwd: args.cwd, input: message });
    let sessionId = null;
    try { sessionId = JSON.parse(r.stdout).session_id ?? null; } catch {}
    emit({ ok: r.status === 0, harness: "claude", sessionId, deliveredAt: new Date().toISOString(),
      outputTail: (r.stdout || r.stderr || "").split("\n").slice(-8).join("\n") }, args.json);
    process.exit(r.status === 0 ? 0 : 1);
  }
  if (args.antigravity) {
    const r = run("agy", [...agTurnOverrides(args), "--print", message], { cwd: args.cwd, shell: false });
    const res = parseAgResult(r.stdout);
    emit({ ok: r.status === 0 && res?.status === "SUCCESS", harness: "antigravity",
      conversationId: res?.conversation_id ?? "(see ~/.gemini/antigravity-cli/conversations/)",
      agStatus: res?.status ?? "(unparsed)", agError: res?.error,
      toolsEnabled: Boolean(args.yolo), deliveredAt: new Date().toISOString(),
      outputTail: (res?.response ?? r.stdout ?? r.stderr ?? "").split("\n").slice(-15).join("\n") }, args.json);
    process.exit(r.status === 0 && res?.status === "SUCCESS" ? 0 : 1);
  }
  fail("new requires --codex, --claude, or --antigravity");
}

if (command === "queue" && args.claude) {
  // No-fork path for Claude targets: enqueue for the Switchboard session, which
  // delivers via ccd_session_mgmt.send_message (the only in-band CCD channel).
  const target = typeof args.claude === "string" ? args.claude : fail("queue --claude needs <ccd sessionId>");
  const message = readMessage(args);
  const qdir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "switchboard", "queue");
  fs.mkdirSync(qdir, { recursive: true });
  const id = `wsp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const item = { id, targetSessionId: target, from: args.from ?? null, queuedAt: new Date().toISOString(), message };
  fs.writeFileSync(path.join(qdir, `${id}.json`), JSON.stringify(item, null, 2));
  emit({ ok: true, harness: "claude", mode: "switchboard-queue", queueItem: `${id}.json`,
    queueDir: path.resolve(qdir),
    note: "delivered no-fork by the Switchboard session on its next drain" }, args.json);
  process.exit(0);
}

fail(`unknown or incomplete command. Usage:
  whisper find <query>
  whisper send --codex <uuid|title> [--cwd <dir>] [--model <m>] [--effort <e>] [--payload-ref <s>] [--force] (--message|--message-file|--message-b64) <msg> [--json]
  whisper send --claude <uuid> --allow-fork [--cwd <dir>] [--model <m>] [--payload-ref <s>] (--message|--message-file|--message-b64) <msg> [--json]
  whisper send --antigravity <uuid> [--cwd <dir>] [--model <m>] [--effort <e>] [--timeout <d>] [--yolo] [--force] (--message|--message-file|--message-b64) <msg> [--json]
  whisper new (--codex|--claude|--antigravity) [--cwd <dir>] [--model <m>] [--effort <e>] [--timeout <d>] [--yolo] [--payload-ref <s>] (--message|--message-file|--message-b64) <msg> [--json]`);
