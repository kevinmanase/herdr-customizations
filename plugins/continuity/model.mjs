// How a Continuity run reads, and which version a checkout is. No imports, so Node can test it.

// Finds Continuity where npm, Volta or a manual install puts it (Herdr's own PATH is often the bare
// one) and runs it with the arguments that follow.
export const CONTINUITY = [
  "-c",
  'for c in continuity "$HOME/.npm-global/bin/continuity" "$HOME/.local/bin/continuity" "$HOME/.volta/bin/continuity" /opt/homebrew/bin/continuity /usr/local/bin/continuity; do ' +
    'if command -v "$c" >/dev/null 2>&1; then exec "$c" "$@"; fi; done; echo "continuity: not found" >&2; exit 127',
  "continuity",
];

// Run statuses as Continuity reports them. A tone is a theme color name: working, blocked (Herdr's
// "needs you"), done, idle. `spin`: something is moving.
const RUN = {
  planning: { word: "Planning", tone: "working", spin: true },
  running: { word: "Running", tone: "working", spin: true },
  stopping: { word: "Stopping", tone: "working", spin: true },
  waiting: { word: "Waiting", tone: "idle" },
  paused: { word: "Paused", tone: "idle" },
  stopped: { word: "Stopped", tone: "idle" },
  verified: { word: "Verified", tone: "done" },
  delivered: { word: "Delivered", tone: "done" },
  "verification incomplete": { word: "Verification incomplete", tone: "idle" },
};

const TASK = {
  queued: { word: "Queued", tone: "idle" },
  claiming: { word: "Claiming", tone: "working", spin: true },
  working: { word: "Working", tone: "working", spin: true },
  checking: { word: "Checking", tone: "working", spin: true },
  releasing: { word: "Releasing", tone: "working", spin: true },
  accepted: { word: "Accepted", tone: "done" },
  integrated: { word: "Integrated", tone: "done" },
  blocked: { word: "Blocked", tone: "failed" },
};
const NEEDS = { word: "Needs you", tone: "blocked" };

const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");

export const openQuestions = (run) => (run?.questions ?? []).filter((q) => q && !q.answer);

/** The run as a word and a tone. Herdr's "needs you" color only when a person has to act. */
export function runLook(run) {
  if (!run) return { word: "No run", tone: "idle" };
  if (openQuestions(run).length) return NEEDS;
  const active = ["planning", "running", "waiting", "stopping"].includes(run.status);
  if (run.service === "offline" && active) return { word: "Scheduler offline", tone: "blocked" };
  if (run.status === "waiting" && run.budget != null && run.used >= run.budget) return { word: "Session limit", tone: "blocked" };
  return RUN[run.status] ?? { word: capital(String(run.status ?? "unknown")), tone: "idle" };
}

/** Whether the run can change on its own, so the panel asks again soon. */
export const moving = (run) =>
  Boolean(run) && (["planning", "running", "waiting", "stopping"].includes(run.status) || (run.tasks ?? []).some((t) => TASK[t?.status]?.spin));

/** A time as milliseconds: Continuity writes numbers, older runs ISO strings. */
const ms = (at) => (typeof at === "number" ? at : typeof at === "string" ? Date.parse(at) || null : null);

/** Attempts as Continuity reports them: a list (0.5) or a count (0.3). */
function attemptsOf(task) {
  const list = Array.isArray(task.attempts) ? task.attempts : [];
  const last = list.at(-1) ?? {};
  return { count: Array.isArray(task.attempts) ? list.length : Number(task.attempts) || 0, started: ms(last.started ?? task.started), failure: last.failure ?? task.failure ?? null };
}

/**
 * Tasks by what they need: a question for you (`asked`), a failure (`blocked`), in flight, up next and
 * done. Each carries its look and its attempts: how many, when the last started, why it failed.
 */
export function taskGroups(run) {
  const asked = new Set(openQuestions(run).map((q) => q.taskId).filter(Boolean));
  const groups = { asked: [], blocked: [], flight: [], next: [], done: [] };
  for (const task of run?.tasks ?? []) {
    if (!task?.id) continue;
    const look = asked.has(task.id) ? NEEDS : (TASK[task.status] ?? { word: capital(String(task.status)), tone: "idle" });
    const group = asked.has(task.id) ? "asked"
      : task.status === "blocked" ? "blocked"
      : TASK[task.status]?.spin ? "flight"
      : task.status === "queued" ? "next"
      : "done";
    groups[group].push({ ...task, look, ...attemptsOf(task) });
  }
  return groups;
}

/** Counts for the progress bar, in drawing order. */
export function progress(run) {
  const g = taskGroups(run);
  return {
    total: (run?.tasks ?? []).filter((t) => t?.id).length,
    integrated: g.done.filter((t) => t.status === "integrated").length,
    accepted: g.done.filter((t) => t.status !== "integrated").length,
    flight: g.flight.length,
    blocked: g.blocked.length + g.asked.length,
    queued: g.next.length,
  };
}

/** "<1m", "4m", "2h" or "3d", as Herdr's agent list writes them. */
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

const SUBCOMMANDS = "report|resume|start|answer|status|queue|stop|pause|questions|doctor|handoff|work|project";

/** The command a sentence tells you to run (`continuity report --check`, `git diff --stat a..b`), to copy. */
export function commandIn(text) {
  const s = String(text ?? "");
  const m = new RegExp(`\\bcontinuity (?:(?:project|work) [a-z]+|${SUBCOMMANDS})(?: --?[\\w-]+(?:[ =][\\w.+:-]+)?)*`).exec(s) ?? /\bgit diff --stat [\w.^~\/-]+/.exec(s);
  return m ? m[0].replace(/[.,;:]+$/, "") : null;
}

/**
 * `continuity status --json` output: `{ run }`, or `{ none }` with Continuity's own sentence. A project
 * with no run yet reports `{ "run": null }`.
 */
export function readStatus(stdout) {
  const text = String(stdout ?? "").trim();
  let data = null;
  // The whole output (Continuity prints one line), else its first JSON line after any warnings.
  for (const candidate of [text, text.split("\n").find((l) => l.startsWith("{"))]) {
    try {
      data = JSON.parse(candidate ?? "null");
      if (data) break;
    } catch {}
  }
  if (data?.run && typeof data.run === "object") return { run: data.run };
  if (data && data.ok === false) return { none: String(data.message ?? "No Continuity project here.") };
  if (data && data.run === null) return { none: 'No run here yet. Start one with continuity start "<goal>".' };
  return null;
}

/** Continuity's "no run" sentence, without the part that names the command the panel offers to copy. */
export function noRun(message) {
  const text = String(message ?? "").trim();
  const found = commandIn(text);
  if (!found) return { text, command: null };
  const rest = (text.match(/[^.!?]+[.!?]*/g) ?? [text]).filter((s) => !commandIn(s)).join("").trim();
  return { text: rest, command: found === "continuity start" ? 'continuity start "<goal>"' : found };
}

/** The repository's name: the folder of its main checkout, also from a linked worktree or a bare repository. */
export function repoName(root, commonDir) {
  const parts = (p) => String(p ?? "").replace(/\/+$/, "").split("/");
  const common = parts(commonDir);
  if (common.at(-1) === ".git" && common.length > 1) return common.at(-2);
  return common.at(-1)?.replace(/\.git$/, "") || parts(root).at(-1) || "";
}

function json(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/** A `version = "…"` under one of the TOML sections. */
export function tomlVersion(text, sections) {
  let section = "";
  for (const line of String(text ?? "").split("\n")) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) section = header[1].trim();
    const value = /^\s*version\s*=\s*["']([^"']+)["']/.exec(line);
    if (value && sections.includes(section)) return value[1];
  }
  return null;
}

/**
 * The checkout's version and the file it comes from. `files` maps paths (relative to the root) to their
 * text: package.json, the workspace packages' package.json, pyproject.toml, Cargo.toml. A published root
 * package wins, then the workspace package named like the repository (or the only published one), then
 * Python and Rust manifests, then a private root package's version.
 */
export function pickVersion(files, name) {
  const pkg = json(files["package.json"]);
  if (pkg?.version && !pkg.private) return { version: String(pkg.version), from: "package.json" };
  const members = Object.entries(files)
    .filter(([path]) => path !== "package.json" && path.endsWith("package.json"))
    .map(([path, text]) => ({ path, pkg: json(text) }))
    .filter(({ pkg }) => pkg?.version && !pkg.private);
  const named = members.find(({ pkg }) => String(pkg.name ?? "").split("/").pop() === name);
  const chosen = named ?? (members.length === 1 ? members[0] : null);
  if (chosen) return { version: String(chosen.pkg.version), from: chosen.path };
  const py = tomlVersion(files["pyproject.toml"], ["project", "tool.poetry"]);
  if (py) return { version: py, from: "pyproject.toml" };
  const rust = tomlVersion(files["Cargo.toml"], ["package", "workspace.package"]);
  if (rust) return { version: rust, from: "Cargo.toml" };
  if (pkg?.version) return { version: String(pkg.version), from: "package.json" };
  return null;
}

/** A version for the chip: "v1.4.0" for numbers, the tag as it is otherwise. */
export const versionLabel = (v) => (/^\d/.test(v ?? "") ? `v${v}` : v ?? "");

/** A folder under its machine's home, written with ~. */
export const tilde = (path) => String(path ?? "").replace(/^\/(home|Users)\/[^/]+(?=\/|$)/, "~");
