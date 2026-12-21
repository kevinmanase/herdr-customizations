// How the Continuity panel looks in a terminal: Herdr's theme colors, text that fits the column, and a
// project and its run drawn as lines. No I/O, so Node can test it.

import { age, commandIn, logLine, noRun, openQuestions, progress, runLook, short, taskGroups, tilde, versionLabel } from "./model.mjs";

// Herdr's built-in themes, as the few colors the panel needs. Herdr's default theme is catppuccin.
// `track` is the empty part of the progress bar.
const THEMES = {
  catppuccin: { text: "#cdd6f4", dim: "#a6adc8", faint: "#6c7086", track: "#45475a", accent: "#89b4fa", green: "#a6e3a1", yellow: "#f9e2af", red: "#f38ba8" },
  "catppuccin-latte": { text: "#4c4f69", dim: "#6c6f85", faint: "#9ca0b0", track: "#ccd0da", accent: "#1e66f5", green: "#40a02b", yellow: "#df8e1d", red: "#d20f39" },
  "tokyo-night": { text: "#c0caf5", dim: "#a9b1d6", faint: "#565f89", track: "#3b4261", accent: "#7aa2f7", green: "#9ece6a", yellow: "#e0af68", red: "#f7768e" },
  "tokyo-night-day": { text: "#3760bf", dim: "#6172b0", faint: "#a1a6c5", track: "#c4c8da", accent: "#2e7de9", green: "#587539", yellow: "#8c6c3e", red: "#f52a65" },
  dracula: { text: "#f8f8f2", dim: "#c0c0d0", faint: "#6272a4", track: "#44475a", accent: "#bd93f9", green: "#50fa7b", yellow: "#f1fa8c", red: "#ff5555" },
  nord: { text: "#eceff4", dim: "#d8dee9", faint: "#616e88", track: "#3b4252", accent: "#88c0d0", green: "#a3be8c", yellow: "#ebcb8b", red: "#bf616a" },
  gruvbox: { text: "#ebdbb2", dim: "#bdae93", faint: "#928374", track: "#504945", accent: "#83a598", green: "#b8bb26", yellow: "#fabd2f", red: "#fb4934" },
  "gruvbox-light": { text: "#3c3836", dim: "#665c54", faint: "#928374", track: "#d5c4a1", accent: "#076678", green: "#79740e", yellow: "#b57614", red: "#9d0006" },
  "one-dark": { text: "#abb2bf", dim: "#9da5b4", faint: "#5c6370", track: "#3e4451", accent: "#61afef", green: "#98c379", yellow: "#e5c07b", red: "#e06c75" },
  solarized: { text: "#93a1a1", dim: "#839496", faint: "#586e75", track: "#073642", accent: "#268bd2", green: "#859900", yellow: "#b58900", red: "#dc322f" },
  kanagawa: { text: "#dcd7ba", dim: "#c8c093", faint: "#727169", track: "#363646", accent: "#7e9cd8", green: "#98bb6c", yellow: "#e6c384", red: "#ff5d62" },
  "rose-pine": { text: "#e0def4", dim: "#908caa", faint: "#6e6a86", track: "#26233a", accent: "#c4a7e7", green: "#9ccfd8", yellow: "#f6c177", red: "#eb6f92" },
  vesper: { text: "#ffffff", dim: "#b0b0b0", faint: "#5f5f5f", track: "#282828", accent: "#ffc799", green: "#99ffe4", yellow: "#ffc799", red: "#ff8080" },
};

// The `terminal` theme follows the host terminal's palette, as Herdr's UI then does.
const ANSI = { text: "39", dim: "39;2", faint: "90", track: "90;2", accent: "36", green: "32", yellow: "33", red: "31" };

const NAMED = { black: 30, red: 31, green: 32, yellow: 33, blue: 34, magenta: 35, cyan: 36, white: 37, gray: 90, grey: 90, darkgray: 90, darkgrey: 90 };

/** A color from Herdr's config as an SGR foreground: hex, rgb(r,g,b) or a named color. Null when unknown. */
export function sgr(color) {
  const c = String(color ?? "").trim().toLowerCase();
  let m = /^#([0-9a-f]{6})$/.exec(c);
  if (m) return `38;2;${parseInt(m[1].slice(0, 2), 16)};${parseInt(m[1].slice(2, 4), 16)};${parseInt(m[1].slice(4), 16)}`;
  m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(c);
  if (m) return `38;2;${m.slice(1, 4).map((n) => Math.min(255, Number(n))).join(";")}`;
  const light = /^(?:light|bright)[_-]?(\w+)$/.exec(c);
  if (light && NAMED[light[1]] && NAMED[light[1]] < 90) return String(NAMED[light[1]] + 60);
  if (["reset", "default", "none", "transparent"].includes(c)) return "39";
  return NAMED[c] ? String(NAMED[c]) : null;
}

/** The keys of a TOML file the panel reads: `{ "theme": { name }, "theme.custom": {...}, "ui": {...} }`. */
export function tomlTables(text) {
  const tables = {};
  let table = "";
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.replace(/^\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const header = /^\[(\[?)\s*([^\]]+?)\s*\]\]?/.exec(line);
    if (header) {
      table = header[1] ? `${header[2]}[]` : header[2];
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^#\s]+))/.exec(line);
    if (pair) (tables[table] ??= {})[pair[1]] = pair[2] ?? pair[3] ?? pair[4];
  }
  return tables;
}

/** The panel's colors, as SGR parameters, from Herdr's config.toml: its theme and any custom colors. */
export function theme(configText) {
  const conf = tomlTables(configText);
  const name = String(conf.theme?.name ?? "catppuccin").toLowerCase();
  const custom = conf["theme.custom"] ?? {};
  const base = name === "terminal" ? null : THEMES[name] ?? (/latte|light|day|dawn/.test(name) ? THEMES["catppuccin-latte"] : THEMES.catppuccin);
  const colors = base ? Object.fromEntries(Object.entries(base).map(([k, v]) => [k, sgr(v)])) : { ...ANSI };
  for (const key of ["text", "green", "yellow", "red"]) if (sgr(custom[key])) colors[key] = sgr(custom[key]);
  const accent = sgr(custom.accent) ?? sgr(conf.ui?.accent);
  if (accent) colors.accent = accent;
  return colors;
}

// Text in cells. Wide: CJK, Hangul, fullwidth forms and emoji. Zero: combining marks and joiners.
function cellsOf(cp) {
  if ((cp >= 0x300 && cp <= 0x36f) || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)
  ) return 2;
  return 1;
}

/** How many terminal cells a string takes. Control characters count as nothing. */
export function cells(text) {
  let n = 0;
  for (const ch of String(text ?? "")) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x20 && cp !== 0x7f) n += cellsOf(cp);
  }
  return n;
}

/** A string cut to `width` cells, ending in … when cut. Control characters become spaces. */
export function clip(text, width) {
  const s = String(text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ");
  if (cells(s) <= width) return s;
  if (width <= 0) return "";
  let out = "";
  let n = 0;
  for (const ch of s) {
    const w = cellsOf(ch.codePointAt(0));
    if (n + w > width - 1) break;
    out += ch;
    n += w;
  }
  return `${out.trimEnd()}…`;
}

/** Words wrapped to `width` cells, at most `max` lines; a cut last line ends in …. */
export function wrap(text, width, max = Infinity) {
  const words = String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [];
  let line = "";
  for (let word of words) {
    while (cells(word) > width) {
      if (line) {
        lines.push(line);
        line = "";
      }
      let head = "";
      for (const ch of word) {
        if (cells(head + ch) > width) break;
        head += ch;
      }
      lines.push(head);
      word = word.slice(head.length);
    }
    if (!word) continue;
    if (!line) line = word;
    else if (cells(`${line} ${word}`) <= width) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  kept[max - 1] = clip(`${kept[max - 1]} ${lines[max]}`, width);
  if (!kept[max - 1].endsWith("…")) kept[max - 1] = clip(`${kept[max - 1]}…`, width);
  return kept;
}

// A line is a list of [text, style] segments; a style names a theme color, with "+b" for bold.
const seg = (text, style = "text") => [String(text ?? ""), style];

/** Segments laid out in `width` cells: `left` cut to leave room for `right`, which sits at the right edge. */
export function spread(left, right, width) {
  const rightText = right.map(([t]) => t).join("");
  const room = right.length ? width - cells(rightText) - 1 : width;
  if (room < 4) return fitSegs(left, width);
  const l = fitSegs(left, room);
  const used = cells(l.map(([t]) => t).join(""));
  return [...l, seg(" ".repeat(width - used - cells(rightText))), ...right];
}

function fitSegs(segs, width) {
  const out = [];
  let used = 0;
  for (const [text, style] of segs) {
    const left = width - used;
    if (left <= 0) break;
    const t = cells(text) <= left ? text : clip(text, left);
    out.push([t, style]);
    used += cells(t);
    if (t !== text) break;
  }
  return out;
}

/** Plain text of a line, for tests and widths. */
export const plain = (line) => line.map(([t]) => t).join("");

/** A line as terminal output in a theme. */
export function ansi(line, colors) {
  let out = "";
  for (const [text, style] of line) {
    if (!text) continue;
    const [name, bold] = style.split("+");
    out += `\x1b[0;${bold ? "1;" : ""}${colors[name] ?? colors.text}m${text}`;
  }
  return `${out}\x1b[0m`;
}

const TONE = { working: "yellow", blocked: "red", failed: "red", done: "green", idle: "faint" };
const MARK = { working: "◐", blocked: "!", failed: "✗", done: "✓", idle: "○" };

const SECTIONS = [
  ["flight", "In flight", "yellow", Infinity],
  ["blocked", "Blocked", "red", Infinity],
  ["next", "Up next", "dim", 6],
  ["done", "Done", "dim", 4],
];

function clock(at) {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** How long ago something was read: "now", "12s", "4m". */
export function freshness(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 5000) return "now";
  if (ms < 60000) return `${Math.floor(ms / 1000)}s ago`;
  return `${age(ms)} ago`;
}

/**
 * The panel as lines for a terminal `cols` wide: `head` stays at the top, `body` scrolls, `foot` stays at
 * the bottom. `s` holds what the panel knows: `place` (the followed pane: cwd, tab, space), `checkout`
 * (root, name, branch, head, worktree, version), `status` ({ run } or { none }), `error`, `missing` (no
 * Continuity on this machine), `readAt`, and `cli` (Continuity's version).
 */
export function view(s, { cols = 40, now = Date.now(), focused = false } = {}) {
  const w = Math.max(10, cols - 2);
  const head = [];
  const body = [];
  const foot = [];
  const { place, checkout, status } = s ?? {};
  const say = (text, style = "dim", max = 3) => wrap(text, w, max).forEach((l) => body.push([seg(l, style)]));

  // Head: the project, its version, and where in Git it is.
  if (checkout?.root) {
    const version = checkout.version?.version ? [seg(versionLabel(checkout.version.version), "accent")] : [];
    head.push(spread([seg(checkout.name || "repository", "text+b")], version, w));
    const where = [checkout.branch ?? "detached", short(checkout.head), checkout.worktree && `worktree ${checkout.worktree}`].filter(Boolean).join(" · ");
    head.push([seg(clip(where, w), "dim")]);
  } else if (place?.cwd) {
    head.push([seg(clip(place.cwd.split("/").filter(Boolean).pop() ?? "/", w), "text+b")]);
    head.push([seg(clip(tilde(place.cwd), w), "dim")]);
  } else {
    head.push([seg("Continuity", "text+b")]);
  }
  head.push([]);

  // Body: what Continuity says about this checkout.
  if (!place) {
    say("Focus a tab and its project shows here.");
  } else if (checkout && !checkout.root) {
    body.push([seg("Not a Git checkout", "text")]);
    say("Continuity runs in Git checkouts. Focus a pane inside one.");
  } else if (s?.missing) {
    body.push([seg(MARK.idle, "faint"), seg(" Continuity not found", "text")]);
    say("Herdr's server can't find the continuity command on this machine. Install it, or link it into ~/.local/bin.", "dim", 4);
  } else if (status?.run) {
    run(status.run, body, w, now);
  } else if (status?.none) {
    const { text, command } = noRun(status.none);
    body.push([seg(MARK.idle, "faint"), seg(" No Continuity run", "text")]);
    if (text) say(text, "dim", 4);
    if (command) body.push(...commandLines(command, w, ""));
  } else if (s?.error) {
    body.push([seg(MARK.failed, "red"), seg(" Couldn't read Continuity", "text")]);
    say(s.error, "dim", 4);
  } else {
    body.push([seg("Reading…", "dim")]);
  }

  // Foot: the tab being followed, or the keys while you're in the panel, and how fresh the read is.
  const fresh = s?.reading ? "reading…" : s?.readAt ? freshness(now - s.readAt) : "";
  const left = focused
    ? "j k scroll · r refresh · q close"
    : [place?.space, place?.tab].filter(Boolean).join(" › ");
  foot.push(spread([seg(left, "faint")], fresh ? [seg(fresh, "faint")] : [], w));
  // Nothing runs past the edge, whatever the width: commands already wrap to fit, the rest is cut.
  const fit = (lines) => lines.map((line) => fitSegs(line, w));
  return { head: fit(head), body: fit(body), foot: fit(foot) };
}

function run(r, body, w, now) {
  const look = runLook(r);
  const count = progress(r);
  const tone = TONE[look.tone] ?? "faint";
  const sessions = r.budget != null ? `${r.used ?? 0} of ${r.budget} sessions` : r.used ? `${r.used} sessions` : null;
  const release = r.release ? [seg(`release ${r.release}`, "accent")] : sessions ? [seg(sessions, "dim")] : [];
  body.push(spread([seg(MARK[look.tone] ?? MARK.idle, tone), seg(` ${look.word}`, `${tone === "faint" ? "dim" : tone}+b`)], release, w));

  const goal = String(r.request ?? r.goal ?? "");
  if (goal) wrap(goal, w, 3).forEach((l) => body.push([seg(l, "text")]));
  if (count.total) {
    body.push(bar(count, w));
    // How far along, then what it cost and whether the checks passed, each cut short rather than cropped.
    const integrated = `${count.integrated} of ${count.total} integrated`;
    const flight = count.flight ? ` · ${count.flight} in flight` : "";
    body.push([seg(cells(integrated + flight) <= w ? integrated + flight : clip(`${count.integrated}/${count.total} integrated${flight}`, w), "dim")]);
    const proof = r.checks === "failed" || r.proof?.passed === false ? seg("checks failed", "red")
      : r.checks === "stale" ? seg("checks stale", "faint")
      : r.proof?.passed ? seg(`${Array.isArray(r.proof.checks) ? `${r.proof.checks.length} ` : ""}checks passed`, "green")
      : null;
    const cost = r.release ? sessions : null;
    if (cost || proof) body.push(fitSegs([...(cost ? [seg(cost, "faint")] : []), ...(cost && proof ? [seg(" · ", "faint")] : []), ...(proof ? [proof] : [])], w));
  }
  const upcoming = [r.upcoming ?? []].flat().filter(Boolean);
  if (upcoming.length) body.push([seg(clip(`then ${upcoming.join(", ")}${r.releasePaused ? " · paused" : ""}`, w), "faint")]);
  if (r.nextAction) {
    const next = String(r.nextAction);
    wrap(next, w, 3).forEach((l) => body.push([seg(l, "dim")]));
    const command = commandIn(next);
    if (command) body.push(...commandLines(command, w, ""));
  }

  const tasks = new Map((r.tasks ?? []).map((t) => [t?.id, t]));
  const questions = openQuestions(r);
  if (questions.length) {
    body.push([]);
    body.push([seg("Needs you", "red+b"), seg(` ${questions.length}`, "faint")]);
    for (const q of questions) {
      const title = tasks.get(q.taskId)?.title;
      body.push([seg(MARK.blocked, "red"), seg(` ${clip(title ?? "Question", w - 2)}`, "dim")]);
      wrap(String(q.text ?? ""), w - 2, 5).forEach((l) => body.push([seg(`  ${l}`, "text")]));
      if (q.recommendation) wrap(`Recommended: ${q.recommendation}`, w - 2, 3).forEach((l) => body.push([seg(`  ${l}`, "dim")]));
      body.push(...commandLines(`continuity answer ${q.id} ""`, w, "  "));
    }
  }

  const groups = taskGroups(r);
  const integrated = new Set((r.tasks ?? []).filter((t) => t?.status === "integrated").map((t) => t.id));
  for (const [id, label, color, cap] of SECTIONS) {
    const list = id === "done" ? [...groups[id]].reverse() : groups[id];
    if (!list.length) continue;
    body.push([]);
    body.push([seg(label, `${color}+b`), seg(` ${list.length}`, "faint")]);
    for (const task of list.slice(0, cap)) body.push(...taskLines(task, integrated, w, now));
    if (list.length > cap) body.push([seg(`  +${list.length - cap} more`, "faint")]);
  }

  if (r.queue?.length) {
    body.push([]);
    body.push([seg("Follow-ups", "dim+b"), seg(` ${r.queue.length}`, "faint")]);
    for (const q of r.queue.slice(0, 4)) body.push([seg("·", "faint"), seg(` ${clip(q?.text ?? q, w - 2)}`, "dim")]);
  }

  const logs = (r.logs ?? []).slice(-5).reverse().map(logLine).filter((l) => l.text);
  if (logs.length) {
    body.push([]);
    body.push([seg("Activity", "dim+b")]);
    for (const l of logs) body.push(fitSegs([seg(l.at ? `${clock(l.at)} ` : "", "faint"), seg(l.text, "dim")], w));
  }
}

/** A command to copy, indented when that fits, else wrapped at its spaces: never cut. */
function commandLines(command, w, indent) {
  const pad = cells(indent + command) <= w ? indent : "";
  return wrap(command, w - cells(pad)).map((l) => [seg(`${pad}${l}`, "accent")]);
}

/**
 * A task as one line, its detail at the right edge, when that fits. Otherwise a task in flight, blocked
 * or waiting on you keeps its whole title over two lines, with the detail under it; one that's queued or
 * done is cut to a line.
 */
function taskLines(task, integrated, w, now) {
  const tone = TONE[task.look.tone] ?? "faint";
  const waiting = (task.dependsOn ?? []).filter((d) => !integrated.has(d)).length;
  const right = task.look.spin
    ? [task.count > 1 && `try ${task.count}`, task.started && age(now - task.started)].filter(Boolean).join(" · ")
    : task.status === "queued" ? (waiting ? `after ${waiting}` : "")
    : task.status === "blocked" ? (task.count > 1 ? `${task.count} tries` : "")
    : short(task.commit) ?? (task.status === "accepted" ? "accepted" : "");
  const title = String(task.title ?? task.id);
  const mark = seg(MARK[task.look.tone] ?? MARK.idle, tone);
  const style = task.look.tone === "done" ? "dim" : "text";
  const meta = right ? [seg(right, "faint")] : [];
  const lines = [];
  if (cells(title) + (right ? cells(right) + 1 : 0) <= w - 2 || !(task.look.spin || task.status === "blocked")) {
    lines.push(spread([mark, seg(` ${title}`, style)], meta, w));
  } else {
    const wrapped = wrap(title, w - 2, 2);
    wrapped.forEach((l, i) => lines.push(i ? [seg(`  ${l}`, style)] : [mark, seg(` ${l}`, style)]));
    const lastFits = cells(wrapped.at(-1)) + 2 + (right ? cells(right) + 1 : 0) <= w;
    if (right && wrapped.length > 1 && lastFits) lines[lines.length - 1] = spread(lines.at(-1), meta, w);
    else if (right) lines.push([seg(`  ${right}`, "faint")]);
  }
  const why = task.status === "blocked" ? task.reason ?? task.failure : null;
  if (why) wrap(String(why), w - 2, 2).forEach((l) => lines.push([seg(`  ${l}`, "dim")]));
  return lines;
}

/** The run's tasks as one bar: integrated, accepted, in flight, blocked, then queued on the track. */
function bar(count, w) {
  const parts = [
    [count.integrated, "green"],
    [count.accepted, "green"],
    [count.flight, "yellow"],
    [count.blocked, "red"],
    [count.queued, "track"],
  ];
  const total = parts.reduce((n, [k]) => n + k, 0) || 1;
  // Largest remainders, with at least one cell for each part that has tasks.
  const sizes = parts.map(([k]) => (k ? Math.max(1, Math.floor((k / total) * w)) : 0));
  let left = w - sizes.reduce((a, b) => a + b, 0);
  const order = parts.map(([k], i) => [((k / total) * w) % 1, i]).filter(([, i]) => parts[i][0]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; left > 0 && order.length; i = (i + 1) % order.length, left--) sizes[order[i][1]]++;
  while (left < 0) {
    const i = sizes.indexOf(Math.max(...sizes));
    sizes[i]--;
    left++;
  }
  return parts.map(([, color], i) => seg("━".repeat(sizes[i]), color)).filter(([t]) => t);
}

/**
 * The screen for `rows` lines: the head, as much of the body as fits from `scroll`, and the foot at the
 * bottom. Returns the lines and the scroll position, kept in range.
 */
export function frame(v, rows, scroll = 0) {
  const foot = rows >= v.head.length + v.foot.length + 2 ? v.foot : [];
  const room = Math.max(0, rows - v.head.length - foot.length);
  const max = Math.max(0, v.body.length - room);
  const top = Math.max(0, Math.min(scroll, max));
  const shown = v.body.slice(top, top + room);
  if (max > 0 && room > 0) {
    // Say there's more below (or above) in the last visible body line's place.
    if (top < max) shown[room - 1] = [seg(`↓ ${max - top} more`, "faint")];
    else if (top > 0 && room > 1) shown[0] = [seg(`↑ ${top} above`, "faint")];
  }
  const lines = [...v.head, ...shown, ...Array(Math.max(0, room - shown.length)).fill([]), ...foot].slice(0, rows);
  return { lines, scroll: top, max };
}
