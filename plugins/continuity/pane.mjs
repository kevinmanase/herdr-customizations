// The Continuity panel for terminal Herdr.
//
//   panel   runs in the plugin's pane: follows you from tab to tab and draws the focused project's run.
//   toggle  the plugin's action: opens the panel on the right of the focused tab, or closes it.
//   reopen  what a closing panel leaves behind: opens a new one when the tab it was in closed under it,
//           and nothing when the panel itself was closed.
//   restore the plugin's startup hook: Herdr brings a panel back from a restart as a plain shell, so
//           this swaps that shell for a running panel.
//
// It talks to Herdr over the session socket Herdr passes down, and reads the project with `git` and
// `continuity status --json` in the folder of the pane you're in.

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openPlan, placeOf, plan } from "./dock.mjs";
import { CONTINUITY, moving, pickVersion, readStatus, repoName } from "./model.mjs";
import { ansi, frame, theme, view } from "./view.mjs";

const SOCKET = process.env.HERDR_SOCKET_PATH ?? "";
const PLUGIN = process.env.HERDR_PLUGIN_ID || "kevin.continuity";
const ENTRY = "panel";
const TITLE = "Continuity"; // the manifest's pane title, which Herdr gives the pane as its label
const SELF = fileURLToPath(import.meta.url);
const ROOT = path.dirname(SELF); // the plugin's folder, where Herdr starts its panes
const SHELL = /^-?(ba|z|da|fi|k|tc|c)?sh$/;
const STATE_DIR = process.env.HERDR_PLUGIN_STATE_DIR || path.join(os.tmpdir(), `herdr-continuity-${os.userInfo().uid}`);
// One panel per Herdr session; the socket names the session.
const STATE = path.join(STATE_DIR, `panel-${createHash("sha256").update(SOCKET).digest("hex").slice(0, 12)}.json`);

const FOLLOW_EVERY = 1500; // a snapshot, also catching a `cd` in the followed pane
const READ_MOVING = 3000; // `continuity status` while the run can change on its own
const READ_IDLE = 15000;
const VERSION_EVERY = 60000;

// Herdr events that can change which tab the panel belongs in, or leave it alone in one.
const EVENTS = ["tab.focused", "pane.focused", "workspace.focused", "pane.closed", "tab.closed", "pane.moved", "layout.updated"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request to Herdr's socket API. Rejects with Herdr's error code, such as `tab_not_found`. */
function call(method, params = {}, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(SOCKET);
    let buffer = "";
    const finish = (fn, value) => {
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error(`${method} timed out`)), timeout);
    socket.on("connect", () => socket.write(`${JSON.stringify({ id: method, method, params })}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      let reply;
      try {
        reply = JSON.parse(buffer.slice(0, end));
      } catch (error) {
        return finish(reject, error);
      }
      if (reply.error) finish(reject, Object.assign(new Error(reply.error.message ?? method), { code: reply.error.code }));
      else finish(resolve, reply.result);
    });
    socket.on("error", (error) => finish(reject, error));
  });
}

// Commands run without the HERDR_* variables, which point at the plugin's pane, and find the Node that
// runs this panel (Continuity is a Node program; Herdr's PATH may not have it).
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("HERDR_")));
childEnv.PATH = [path.dirname(process.execPath), childEnv.PATH].filter(Boolean).join(path.delimiter);

function run(cmd, args, { cwd, timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, env: childEnv, maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      const code = !error ? 0 : error.killed ? "timeout" : typeof error.code === "number" ? error.code : 1;
      resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE, "utf8"));
  } catch {
    return null;
  }
}

function writeState(data) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(STATE, JSON.stringify(data));
  } catch {}
}

/** Forgets the panel, only if the state still names `pid` (a newer panel may have taken over). */
function clearState(pid) {
  const state = readState();
  if (state && state.pid === pid) fs.rmSync(STATE, { force: true });
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** Opens the panel beside the right-edge pane of the focused tab, then narrows it to its width. */
async function open() {
  const { snapshot } = await call("session.snapshot");
  const at = openPlan(snapshot);
  if (!at) return;
  const opened = await call("plugin.pane.open", {
    plugin_id: PLUGIN,
    entrypoint: ENTRY,
    placement: "split",
    direction: "right",
    target_pane_id: at.target,
    focus: false,
  });
  const id = opened?.plugin_pane?.pane?.pane_id;
  // A new split is 50/50; move the divider right until the pane beside keeps its share.
  if (id && at.ratio > 0.5) await call("pane.resize", { pane_id: id, direction: "right", amount: at.ratio - 0.5 }).catch(() => {});
}

async function toggle() {
  const state = readState();
  if (state?.pid && alive(state.pid)) {
    const there = await call("pane.get", { pane_id: state.pane }).then(() => true, () => false);
    if (there) return process.kill(state.pid, "SIGTERM");
  }
  await open();
}

async function reopen(tab, pid) {
  for (const signal of ["SIGHUP", "SIGINT", "SIGPIPE"]) process.on(signal, () => {});
  await sleep(400);
  const tabClosed = tab ? await call("tab.get", { tab_id: tab }).then(() => false, (error) => error.code === "tab_not_found") : false;
  clearState(pid);
  if (!tabClosed) return; // You closed the panel, or Herdr is going away.
  const state = readState();
  if (state?.pid && alive(state.pid)) return;
  await open();
}

/**
 * After a restart Herdr restores the panel's pane, labeled and in the plugin's folder, but runs a shell
 * in it. Close such leftovers and open one running panel, unless Herdr restored one already. A pane only
 * counts as a leftover when its label, its folder and its bare shell all say so.
 */
async function restore() {
  const { snapshot } = await call("session.snapshot");
  const root = realpath(ROOT);
  const leftovers = [];
  let running = false;
  for (const pane of snapshot.panes ?? []) {
    if (pane?.label !== TITLE || realpath(pane.cwd) !== root) continue;
    const info = await call("pane.process_info", { pane_id: pane.pane_id }).catch(() => null);
    const procs = info?.process_info?.foreground_processes ?? [];
    if (procs.some((p) => /pane\.mjs/.test(`${p.cmdline ?? ""} ${(p.argv ?? []).join(" ")}`))) running = true;
    else if (procs.length && procs.every((p) => SHELL.test(String(p.name ?? "")))) leftovers.push(pane.pane_id);
  }
  for (const id of leftovers) await call("pane.close", { pane_id: id }).catch(() => {});
  if (leftovers.length && !running) await open();
}

function realpath(dir) {
  try {
    return fs.realpathSync(String(dir ?? ""));
  } catch {
    return null;
  }
}

/** Herdr's config.toml: beside the plugins' config folder, else in the usual place. */
function configPath() {
  const plugins = process.env.HERDR_PLUGIN_CONFIG_DIR;
  if (plugins) return path.join(plugins, "..", "..", "..", "config.toml");
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "herdr", "config.toml");
}

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** The checkout at a folder: root, name, branch, commit, worktree and version. `root` is null outside Git. */
async function checkout(cwd, before) {
  const args = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"];
  let r = await run("git", [...args, "HEAD", "--abbrev-ref", "HEAD"], { cwd, timeout: 10000 });
  if (r.code !== 0) r = await run("git", args, { cwd, timeout: 10000 }); // no commit yet
  if (r.code !== 0) return { root: null };
  const [root, common, head, branch] = r.stdout.trim().split("\n");
  const name = repoName(root, common);
  const same = before?.root === root && before.head === (head ?? null) && Date.now() - (before.versionAt ?? 0) < VERSION_EVERY;
  return {
    root,
    name,
    worktree: common && !common.startsWith(`${root}/`) ? root.split("/").pop() : null,
    head: head ?? null,
    branch: branch && branch !== "HEAD" ? branch : null,
    version: same ? before.version : await version(root, name),
    versionAt: same ? before.versionAt : Date.now(),
  };
}

/** The checkout's version: its package manifests, else the latest Git tag. */
async function version(root, name) {
  const listed = await run(
    "git",
    ["ls-files", "-z", "--", "package.json", ":(glob)*/package.json", ":(glob)*/*/package.json", "pyproject.toml", "Cargo.toml"],
    { cwd: root, timeout: 10000 },
  );
  const paths = listed.code === 0 ? listed.stdout.split("\0").filter(Boolean).slice(0, 24) : ["package.json", "pyproject.toml", "Cargo.toml"];
  const files = Object.fromEntries(paths.map((p) => [p, readText(path.join(root, p))]));
  const found = pickVersion(files, name);
  if (found) return found;
  const tag = await run("git", ["describe", "--tags", "--abbrev=0"], { cwd: root, timeout: 10000 });
  return tag.code === 0 && tag.stdout.trim() ? { version: tag.stdout.trim(), from: "the latest Git tag" } : null;
}

async function panel() {
  const out = process.stdout;
  let colors = theme(readText(configPath()));
  let configAt = 0;
  const me = { pane: process.env.HERDR_PANE_ID ?? null, terminal: null, tab: process.env.HERDR_TAB_ID ?? null };
  const seen = {};
  const recent = [];
  const projects = new Map();
  const avoid = new Map(); // tabs a move into just failed, until when
  let place = null;
  let focused = false;
  let scroll = 0;
  let maxScroll = 0;
  let last = "";
  let closing = false;

  // The alternate screen, no cursor, no line wrap. No mouse reporting, so you can still select text.
  out.write("\x1b[?1049h\x1b[?25l\x1b[?7l");
  const leaveScreen = () => out.write("\x1b[?7h\x1b[?25h\x1b[?1049l");

  function draw() {
    if (closing) return;
    const cols = out.columns || 40;
    const rows = out.rows || 20;
    const p = (place?.cwd && projects.get(place.cwd)) || {};
    const v = view(
      { place, checkout: p.checkout, status: p.status, error: p.error, missing: p.missing, readAt: p.readAt, reading: p.reading && !p.readAt },
      { cols, now: Date.now(), focused },
    );
    const f = frame(v, rows, scroll);
    scroll = f.scroll;
    maxScroll = f.max;
    const screen = `\x1b[H${f.lines.map((line) => ` ${ansi(line, colors)}\x1b[K`).join("\r\n")}\x1b[J`;
    if (screen !== last) {
      last = screen;
      out.write(screen);
    }
  }

  async function refresh(force = false) {
    const cwd = place?.cwd;
    if (!cwd) return;
    if (!projects.has(cwd)) projects.set(cwd, {});
    const p = projects.get(cwd);
    if (p.reading || (!force && p.next > Date.now())) return;
    p.reading = true;
    draw();
    try {
      p.checkout = await checkout(cwd, p.checkout);
      if (p.checkout.root) {
        const r = await run("sh", [...CONTINUITY, "status", "--json"], { cwd: p.checkout.root, timeout: 30000 });
        const status = readStatus(r.stdout);
        p.missing = r.code === 127 && !status;
        if (status) [p.status, p.error] = [status, null];
        else if (!p.missing) p.error = r.code === "timeout" ? "continuity status took over 30 seconds." : r.stderr.trim().split("\n").pop() || "continuity status gave no answer.";
      }
      p.readAt = Date.now();
    } finally {
      p.reading = false;
      p.next = Date.now() + (moving(p.status?.run) ? READ_MOVING : READ_IDLE);
      draw();
    }
  }

  let syncing = false;
  let again = false;
  async function sync() {
    if (syncing) {
      again = true;
      return;
    }
    syncing = true;
    try {
      for (let round = 0; round < 3; round++) {
        again = false;
        const { snapshot } = await call("session.snapshot");
        const p = plan(snapshot, me, seen, recent);
        if (!p.self) break;
        [me.pane, me.tab] = [p.self.pane_id, p.self.tab_id];
        const f = (snapshot.panes ?? []).find((x) => x.pane_id === snapshot.focused_pane_id);
        if (f && f.pane_id !== me.pane) seen[f.tab_id] = f.pane_id;
        const tab = snapshot.focused_tab_id;
        if (tab && recent[0] !== tab) recent.splice(0, recent.length, tab, ...recent.filter((t) => t !== tab).slice(0, 30));
        focused = snapshot.focused_pane_id === me.pane;

        const to = p.move ?? p.leave;
        if (to && !(avoid.get(to.tab_id) > Date.now())) {
          try {
            const r = await call("pane.move", { pane_id: me.pane, destination: { type: "tab", ...to }, focus: false });
            if (!r?.move_result?.changed) throw new Error("not moved");
            me.pane = r.move_result.pane?.pane_id ?? me.pane;
            if (p.leave) await call("tab.focus", { tab_id: to.tab_id }).catch(() => {});
            writeState({ pid: process.pid, pane: me.pane });
            continue; // read the session again, from the new tab
          } catch {
            avoid.set(to.tab_id, Date.now() + 10000);
          }
        }

        const next = placeOf(snapshot, p.project);
        const moved = next?.cwd !== place?.cwd;
        place = next;
        if (moved) {
          scroll = 0;
          refresh(true);
        }
        draw();
        if (!again) break;
      }
    } catch {
      // Herdr is busy or going away; the next round tries again.
    } finally {
      syncing = false;
    }
  }

  let pending = null;
  const soon = () => {
    clearTimeout(pending);
    pending = setTimeout(sync, 40);
  };

  function listen() {
    if (closing) return;
    const socket = net.createConnection(SOCKET);
    let buffer = "";
    socket.on("connect", () =>
      socket.write(`${JSON.stringify({ id: "events", method: "events.subscribe", params: { subscriptions: EVENTS.map((type) => ({ type })) } })}\n`),
    );
    socket.on("data", (chunk) => {
      buffer += chunk;
      const end = buffer.lastIndexOf("\n");
      if (end < 0) return;
      buffer = buffer.slice(end + 1);
      soon();
    });
    socket.on("error", () => {});
    socket.on("close", () => setTimeout(listen, 2000));
  }

  async function close() {
    if (closing) return;
    closing = true;
    clearState(process.pid);
    leaveScreen();
    await call("plugin.pane.close", { pane_id: me.pane }).catch(() => {});
    process.exit(0);
  }

  // The pane closed: on its own, or with its tab. A helper decides which, once this process is gone. It
  // starts in a session of its own, and this process waits a moment before exiting: a helper started
  // as the pane closes can otherwise go down with it.
  function hangup() {
    if (closing) return;
    closing = true;
    try {
      spawn(process.execPath, [SELF, "reopen", me.tab ?? "", String(process.pid)], { detached: true, stdio: "ignore", env: process.env }).unref();
    } catch {}
    setTimeout(() => process.exit(0), 150);
  }

  function key(text) {
    if (/^[qQ]$|^\x03$/.test(text)) return close();
    if (text === "r" || text === "R") {
      const p = projects.get(place?.cwd);
      if (p) p.next = 0;
      return refresh(true);
    }
    const page = Math.max(1, (out.rows || 20) - 6);
    const steps = {
      j: 1, "\x1b[B": 1, "\x1bOB": 1, k: -1, "\x1b[A": -1, "\x1bOA": -1,
      " ": page, "\x1b[6~": page, "\x04": page >> 1, b: -page, "\x1b[5~": -page, "\x15": -(page >> 1),
      g: -Infinity, "\x1b[H": -Infinity, "\x1b[1~": -Infinity, G: Infinity, "\x1b[F": Infinity, "\x1b[4~": Infinity,
    };
    const step = steps[text] ?? 0;
    if (!step) return;
    scroll = Math.max(0, Math.min(maxScroll, scroll + step));
    draw();
  }

  process.on("SIGTERM", close);
  process.on("SIGINT", close);
  process.on("SIGHUP", hangup);
  process.stdin.on("end", hangup);
  out.on("resize", () => {
    last = "";
    draw();
  });
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", key);
  process.stdin.resume();

  writeState({ pid: process.pid, pane: me.pane });
  draw();
  if (me.pane) me.terminal = (await call("pane.get", { pane_id: me.pane }).catch(() => null))?.pane?.terminal_id ?? null;
  await sync();
  listen();
  setInterval(sync, FOLLOW_EVERY);
  setInterval(() => refresh(), 1000);
  setInterval(() => {
    // Ages and "read 12s ago" move on; a theme change in Herdr's config shows without a restart.
    const at = fs.statSync(configPath(), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (at !== configAt) {
      configAt = at;
      colors = theme(readText(configPath()));
      last = "";
    }
    draw();
  }, 5000);
}

const [mode = "panel", ...rest] = process.argv.slice(2);
if (!SOCKET) {
  console.error("Run this from terminal Herdr: it reads the session from HERDR_SOCKET_PATH.");
  process.exit(2);
}
if (mode === "toggle") await toggle();
else if (mode === "reopen") await reopen(rest[0], Number(rest[1]));
else if (mode === "restore") await restore();
else await panel();
