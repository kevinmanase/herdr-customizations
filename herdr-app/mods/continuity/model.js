// What the Continuity panel follows and how a run reads. No imports, so plain Node can test it.

export const HELPER = "~/.local/bin/continuity-panel";
const SESSION = /^[A-Za-z0-9._-]{1,64}$/;
// An ssh destination: host, user@host, an alias or ssh://user@host:port. Never an option.
const TARGET = /^(?!-)[A-Za-z0-9._@%:+/-]{1,255}$/;
const COMMAND = /^[A-Za-z0-9_./~-]{1,255}$/;
// The panel's own ssh options; a terminal's copies of these are left out.
const OWN = /^(BatchMode|ConnectTimeout|ServerAlive\w+|Control\w+|RemoteCommand|RequestTTY|SessionType|StdinNull|ForkAfterAuthentication|\w*Forward\w*|PermitLocalCommand|LocalCommand)$/i;
// Of a terminal's ssh options, these reach the same machine the same way. The rest are dropped.
const KEPT_WITH_VALUE = new Set(["-p", "-l", "-i", "-J", "-F", "-o"]);
const KEPT_ALONE = new Set(["-4", "-6", "-A", "-C"]);
const SSH_WITH_VALUE = new Set("BbcDEeFIiJLlmOoPpQRSWw".split("").map((c) => `-${c}`));

const word = (value, pattern) => (typeof value === "string" && pattern.test(value) ? value : null);

/** The panel's settings from mods/continuity/config.json; anything missing or malformed takes its default. */
export function readConfig(text) {
  let saved = {};
  try {
    const parsed = JSON.parse(text ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed;
  } catch {}
  return {
    remote: word(saved.remote, TARGET),
    session: word(saved.session, SESSION) ?? "default",
    follow: saved.follow === "remote" ? "remote" : "auto",
    command: word(saved.command, COMMAND) ?? HELPER,
  };
}

const optionName = (value) => String(value).split(/[=\s]/)[0];

function sshOptions(words) {
  const kept = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (SSH_WITH_VALUE.has(w)) {
      const value = words[++i];
      if (value === undefined) break;
      if (KEPT_WITH_VALUE.has(w) && !(w === "-o" && OWN.test(optionName(value)))) kept.push(w, value);
    } else if (/^-o./.test(w)) {
      if (!OWN.test(optionName(w.slice(2)))) kept.push("-o", w.slice(2));
    } else if (/^-[pliJF]./.test(w)) kept.push(w.slice(0, 2), w.slice(2));
    else if (KEPT_ALONE.has(w)) kept.push(w);
  }
  return kept;
}

/**
 * The machine a terminal's program attaches to: `herdr --remote <target> [--session <name>]` or
 * `ssh [options] <target> ...`. Null for anything else.
 */
export function remoteOf(argv) {
  if (!Array.isArray(argv) || argv.length === 0) return null;
  const words = argv.map(String);
  const at = words.findIndex((w) => /(^|\/)(herdr|ssh)$/.test(w));
  if (at < 0) return null;
  const rest = words.slice(at + 1);
  if (words[at].endsWith("herdr")) {
    let target = null;
    let session = "default";
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--remote") target = rest[++i] ?? null;
      else if (rest[i].startsWith("--remote=")) target = rest[i].slice(9);
      else if (rest[i] === "--session") session = rest[++i] ?? session;
      else if (rest[i].startsWith("--session=")) session = rest[i].slice(10);
    }
    target = word(target, TARGET);
    return target ? { target, session: word(session, SESSION) ?? "default", options: [] } : null;
  }
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i];
    if (w === "--") {
      const target = word(rest[i + 1], TARGET);
      return target ? { target, session: "default", options: sshOptions(rest.slice(0, i)) } : null;
    }
    if (w.startsWith("-") && w.length > 1) {
      if (SSH_WITH_VALUE.has(w)) i++;
      continue;
    }
    const target = word(w, TARGET);
    return target ? { target, session: "default", options: sshOptions(rest.slice(0, i)) } : null;
  }
  return null;
}

/** The configured machine, as a source to follow, or null. */
export function configured(config) {
  return config?.remote ? { kind: "remote", target: config.remote, session: config.session ?? "default", options: [] } : null;
}

/**
 * What the panel follows: the machine a focused terminal attaches to, else the focused terminal's own
 * folder on this computer. While a panel or the sidebar has the keyboard it keeps `last`.
 */
export function follow({ focused, terminals, config, last }) {
  const remote = configured(config);
  if (config?.follow === "remote" && remote) return remote;
  const address = focused?.terminal;
  if (!address) return last ?? remote;
  const terminal = (terminals ?? []).find((t) => t?.address === address);
  const found = remoteOf(terminal?.foreground?.argv) ?? remoteOf(terminal?.argv);
  if (found) return { kind: "remote", ...found };
  if (address.includes("/")) return { kind: "machine", machine: address.split("/")[0] };
  return { kind: "local", cwd: focused.cwd ?? null };
}

export const keyOf = (source) =>
  source ? JSON.stringify([source.kind, source.target ?? source.machine ?? null, source.session ?? null, source.cwd ?? null]) : null;

/** ssh's arguments to run the helper there. One connection is kept for ten minutes, so polling stays cheap. */
export function sshArgs(source, config) {
  return [
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=8",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=2",
    "-o", "ControlMaster=auto",
    "-o", "ControlPath=~/.ssh/continuity-panel-%C",
    "-o", "ControlPersist=600",
    ...(source.options ?? []),
    "--",
    source.target,
    word(config?.command, COMMAND) ?? HELPER,
    "--session",
    word(source.session, SESSION) ?? "default",
  ];
}

const lastLine = (text) => (text ?? "").trim().split("\n").filter(Boolean).pop() ?? "";

/**
 * The helper's answer, or the problem that stopped it: `{ snap }` or `{ problem: { title, message, hint? } }`.
 * `where` names the machine for people ("box" or "this computer"); `target` is its ssh target, if any.
 * A hint is a command to copy.
 */
export function readAnswer(result, where, target = null) {
  const out = (result?.stdout ?? "").trim();
  const line = out.split("\n").find((l) => l.startsWith("{"));
  if (line) {
    try {
      const snap = JSON.parse(line);
      if (snap?.kind === "continuity_panel") return { snap };
    } catch {}
  }
  const said = lastLine(result?.stderr) || lastLine(out);
  if (result?.code === 255) {
    return {
      problem: {
        title: `Can't reach ${where}`,
        message: `${said} The panel logs in with ssh and can't answer a prompt.`.trim(),
        hint: target ? `ssh -o BatchMode=yes ${target} true` : undefined,
      },
    };
  }
  if (result?.code === 127 || /no such file|not found/i.test(said)) {
    return {
      problem: {
        title: `The panel's helper isn't on ${where}`,
        message: "Copy herdr-app/continuity-panel from herdr-customizations to ~/.local/bin/continuity-panel there.",
      },
    };
  }
  if (/xcode-select|developer tools/i.test(said)) {
    return { problem: { title: `${where} needs python3`, message: said, hint: "xcode-select --install" } };
  }
  return { problem: { title: "Couldn't read Continuity", message: said || `exit ${result?.code}` } };
}

/** States where a terminal on this computer says nothing about Continuity, so the configured machine shows instead. */
export const NOTHING_HERE = new Set(["not-git", "no-continuity", "no-focus"]);

const LOOK = {
  needs: { word: "Needs you", tone: "needs" },
  queued: { word: "Queued", tone: "idle" },
  claiming: { word: "Claiming", tone: "working", live: true },
  working: { word: "Working", tone: "working", live: true },
  checking: { word: "Checking", tone: "working", live: true },
  releasing: { word: "Releasing", tone: "working", live: true },
  accepted: { word: "Accepted", tone: "done" },
  integrated: { word: "Integrated", tone: "done" },
  blocked: { word: "Blocked", tone: "failed" },
};

const RUN_LOOK = {
  planning: { word: "Planning", tone: "working", live: true },
  running: { word: "Running", tone: "working", live: true },
  waiting: { word: "Waiting", tone: "idle" },
  paused: { word: "Paused", tone: "idle" },
  stopping: { word: "Stopping", tone: "idle", live: true },
  stopped: { word: "Stopped", tone: "idle" },
  verified: { word: "Verified", tone: "done" },
};

export const openQuestions = (run) => (run?.questions ?? []).filter((q) => q && !q.answer);

/** The run's status as a word and a tone. Amber ("needs") only when a person has to act. */
export function runLook(run) {
  if (!run) return { word: "No run", tone: "idle" };
  if (run.status === "waiting" && openQuestions(run).length) return LOOK.needs;
  if (run.status === "waiting" && run.budget != null && run.used >= run.budget) return { word: "Session limit", tone: "needs" };
  if (run.service === "offline" && ["planning", "running", "waiting", "stopping"].includes(run.status))
    return { word: "Scheduler offline", tone: "needs" };
  return RUN_LOOK[run.status] ?? { word: String(run.status ?? "Unknown"), tone: "idle" };
}

const IN_FLIGHT = new Set(["claiming", "working", "checking", "releasing"]);

/** Tasks by what they need: in flight, blocked (a question for you, or a failure), up next, and done. */
export function taskGroups(run) {
  const asked = new Set(openQuestions(run).map((q) => q.taskId).filter(Boolean));
  const groups = { flight: [], blocked: [], next: [], done: [] };
  for (const task of run?.tasks ?? []) {
    if (!task) continue;
    const look = asked.has(task.id) ? LOOK.needs : (LOOK[task.status] ?? { word: String(task.status), tone: "idle" });
    const group = asked.has(task.id) || task.status === "blocked" ? "blocked"
      : IN_FLIGHT.has(task.status) ? "flight"
      : task.status === "queued" ? "next"
      : "done";
    groups[group].push({ ...task, look });
  }
  return groups;
}

/** Counts for the progress bar, in drawing order. */
export function progress(run) {
  const g = taskGroups(run);
  return {
    total: (run?.tasks ?? []).length,
    integrated: g.done.filter((t) => t.status === "integrated").length,
    accepted: g.done.filter((t) => t.status !== "integrated").length,
    flight: g.flight.length,
    blocked: g.blocked.length,
    queued: g.next.length,
  };
}

/** "<1m", "4m", "2h" or "3d". */
export function age(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export const short = (sha) => (typeof sha === "string" && /^[0-9a-f]{7,64}$/.test(sha) ? sha.slice(0, 7) : null);

/** A log line as a time and a sentence, with run ids dropped and commits shortened. */
export function logLine(line) {
  const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) (.*)$/.exec(String(line ?? ""));
  const text = (m ? m[2] : String(line ?? ""))
    .replace(/ · [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "")
    .replace(/\b([0-9a-f]{7})[0-9a-f]{33}(?:[0-9a-f]{24})?\b/g, "$1");
  const at = m ? Date.parse(m[1]) : NaN;
  return { at: Number.isFinite(at) ? at : null, text };
}

/** A folder under home written with ~. Without `home` (another machine's), /home/<name> and /Users/<name> count. */
export function tilde(path, home) {
  if (!path) return "";
  if (!home) return path.replace(/^\/(home|Users)\/[^/]+(?=\/|$)/, "~");
  if (path === home) return "~";
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** What changed enough to draw again: everything but the clock, to the minute. */
export function fingerprint(entry) {
  if (!entry) return "";
  const { snap, problem, via } = entry;
  return JSON.stringify([snap ? { ...snap, at: Math.floor((snap.at ?? 0) / 60000) } : null, problem ?? null, via ?? null]);
}
