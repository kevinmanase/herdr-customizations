// Continuity, beside your agents: the repository in the focused pane, its version, and what its
// Continuity run is doing. It follows focus the way Herdr's Changes panel does, on whichever machine
// the pane lives: git and `continuity status --json` run there through herdr-core. A pane that shows
// terminal Herdr is followed into it: the panel reads the folder of terminal Herdr's focused tab.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  spaces, panes, focused, terminals, exec, hc, run as perform, readTextFile, theme, settings, checking, layout, props,
  window as appWindow,
} from "herdr";
import {
  CONTINUITY, HERDR, age, commandIn, herdrClient, herdrFocus, logLine, machineFor, moving, noRun, openQuestions, pickVersion,
  progress, readStatus, repoName, runLook, short, sshKey, sshTargets, taskGroups, tilde, versionLabel,
} from "./model.js";

const MOD = "continuity";
const FOLLOW = 2000; // terminal Herdr's focus, while a pane shows it
const SOON = 3000; // a run that can change on its own
const LATER = 15000; // a settled run, or nothing to show
const SLOW = 60000; // the checkout's version and Continuity's own
const STALE = 30000; // older than this, the footer says when it was read
const RELEASES = "https://github.com/kevinmanase/continuity-releases/releases/latest";
const SECTIONS = [
  ["flight", "In flight"],
  ["blocked", "Blocked"],
  ["next", "Up next"],
  ["done", "Done"],
];

// Where the focused pane is: its live folder and its machine (null: this computer), as Changes finds
// it, and terminal Herdr when that's the program running in it.
function location() {
  const space = spaces().find((s) => s.active);
  const f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : (space?.machine ?? null);
  const address = f?.shown || f?.terminal;
  const terminal = address ? terminals().find((x) => x.address === address) : null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on, herdr: herdrClient(terminal?.foreground?.argv) };
}

const lastLine = (text) => String(text ?? "").trim().split("\n").pop().trim();

// Is a block showing this mod, with nothing on the way to it hidden? An unknown layout counts as shown.
function shown(tree) {
  let found = false;
  const visible = (node) => {
    if (!node || typeof node !== "object") return false;
    if (node.type === "block") {
      if (node.content?.mod !== MOD) return false;
      found = true;
      return !node.hidden;
    }
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.hidden) {
      kids.forEach(visible);
      return false;
    }
    if (node.type === "stack") {
      const active = kids.find((k) => k.id === node.active) ?? kids[0];
      return kids.map((k) => (k === active ? visible(k) : (visible(k), false))).some(Boolean);
    }
    return kids.map(visible).some(Boolean);
  };
  return visible(tree?.root ?? tree) || !found;
}

const toneColor = (t, tone) => ({ working: t.working, blocked: t.blocked, done: t.done, failed: t.ansi1 ?? t.blocked })[tone] ?? t.idle ?? t.dim;

// Herdr's own status marks, as its agent list draws them.
function mark(t, tone, spin, compact = false) {
  if (tone === "blocked") {
    return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
      .bg(`${t.blocked}26`).text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  }
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (spin) return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(toneColor(t, tone)).spin(900));
  const dot = div().size(7).rounded_full();
  if (tone === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return slot.child(dot.bg(toneColor(t, tone)));
}

function load(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return Array.isArray(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export default class Continuity extends View {
  init(_props, cx) {
    this.scroll = ScrollHandle.new();
    this.folded = new Set(load("folded", ["done"]));
    this.cli = new Map(); // machine -> { version, at }
    this.context = null; // the folder being shown: { key, on, cwd, checkout, status, error, at, due, busy }
    this.tracked = null; // terminal Herdr in the focused pane: { key, from, client, on, cwd, tab, problem, read, due, busy }
    this.herd = null; // the machines added here, from `hc machine ls`: { list, reached, at }
    this.copied = null;
    if (checking()) return;
    cx.timer.every(1000, (cx) => this.tick(cx));
  }

  tick(cx) {
    if (appWindow()?.visible === false || !shown(layout())) return;
    const h = this.tracked;
    if (h && !h.busy && Date.now() >= h.due) this.track(h, cx);
    const c = this.context;
    if (c?.cwd && !c.busy && Date.now() >= c.due) this.read(c, cx);
  }

  // The folder to show: the focused pane's, or, when the pane shows terminal Herdr, that of terminal
  // Herdr's focused pane, on the machine it runs on.
  follow(here, cx) {
    if (!here.herdr) {
      this.tracked = null;
      return here;
    }
    const key = JSON.stringify([here.on, here.herdr]);
    if (this.tracked?.key !== key) {
      this.tracked = { key, from: here.on, client: here.herdr, on: null, cwd: null, tab: null, problem: null, read: false, due: 0, busy: false };
      if (!checking()) this.track(this.tracked, cx);
    }
    const h = this.tracked;
    return { on: h.on, cwd: h.cwd, herdr: h };
  }

  // Asks terminal Herdr which pane has focus, on its machine through herdr-core, every FOLLOW.
  track(h, cx) {
    h.busy = true;
    const look = () => JSON.stringify([h.on, h.cwd, h.tab, h.problem]);
    const before = look();
    cx.spawn(async (cx) => {
      try {
        const on = h.client.remote ? await this.machine(h.client.remote) : h.from;
        if (on === undefined) {
          h.problem = { kind: "machine", target: h.client.remote };
          return;
        }
        h.on = on;
        const r = await exec("sh", [...HERDR, "--session", h.client.session, "api", "snapshot"], { on, timeout: 10000 });
        const focus = r.code === 0 ? herdrFocus(r.stdout) : null;
        if (!focus) {
          h.problem = { kind: r.code === 127 ? "missing" : "herdr", message: lastLine(r.stderr || r.stdout) || `exit ${r.code}` };
          return;
        }
        Object.assign(h, { cwd: focus.cwd, tab: focus.tab, problem: null });
      } catch (error) {
        h.problem = { kind: "reach", message: String(error?.message ?? error) };
      } finally {
        h.busy = false;
        h.read = true;
        h.due = Date.now() + (h.problem ? LATER : FOLLOW);
        if (this.tracked === h && look() !== before) cx.notify();
      }
    });
  }

  // The machine a `herdr --remote` target reaches, among the machines added here; undefined if none is.
  async machine(target) {
    if (!this.herd || Date.now() - this.herd.at > LATER) {
      const r = await hc(["machine", "ls", "--json"]).catch(() => null);
      let list = [];
      try {
        list = JSON.parse(r?.stdout ?? "")?.machines ?? [];
      } catch {}
      this.herd = { list, reached: this.herd?.reached ?? {}, at: Date.now() };
    }
    const { list, reached } = this.herd;
    const named = machineFor(target, list, reached);
    if (named) return named;
    // Spelled another way (an ssh alias, user@address)? Ask ssh where each target goes; it connects nowhere.
    const ask = sshTargets([target, ...list.map((m) => m.target)]).filter((x) => !(x in reached));
    await Promise.all(ask.map(async (x) => {
      const r = await exec("ssh", ["-G", x], { timeout: 5000 }).catch(() => null);
      reached[x] = r?.code === 0 ? sshKey(r.stdout) : null;
    }));
    return machineFor(target, list, reached) ?? undefined;
  }

  visit(here, key, cx) {
    this.context = { key, on: here.on, cwd: here.cwd, due: 0, busy: false };
    if (here.cwd) this.read(this.context, cx);
  }

  read(c, cx) {
    c.busy = true;
    const before = this.fingerprint(c);
    cx.spawn(async (cx) => {
      try {
        if (!c.checkout || Date.now() - c.checkout.at > SLOW) c.checkout = await this.checkout(c);
        if (c.checkout.root) {
          const r = await exec("sh", [...CONTINUITY, "status", "--json"], { cwd: c.checkout.root, on: c.on, timeout: 30000 });
          c.status = readStatus(r.stdout) ?? {
            problem: r.code === 127 ? "missing" : (r.stderr || r.stdout).trim().split("\n").pop() || `exit ${r.code}`,
          };
          await this.cliVersion(c.on);
        }
        c.error = null;
        c.at = Date.now();
      } catch (error) {
        c.error = String(error?.message ?? error);
      } finally {
        c.busy = false;
        c.due = Date.now() + (!c.error && moving(c.status?.run) ? SOON : LATER);
        if (this.context === c && this.fingerprint(c) !== before) cx.notify();
      }
    });
  }

  // The checkout at the folder: its root, name, branch, commit and version. `root` is null outside Git.
  async checkout(c) {
    const args = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"];
    let r = await exec("git", [...args, "HEAD", "--abbrev-ref", "HEAD"], { cwd: c.cwd, on: c.on, timeout: 10000 });
    if (r.code !== 0) r = await exec("git", args, { cwd: c.cwd, on: c.on, timeout: 10000 }); // no commit yet
    if (r.code !== 0) return { root: null, at: Date.now() };
    const [root, common, head, branch] = r.stdout.trim().split("\n");
    const name = repoName(root, common);
    return {
      root,
      name,
      worktree: common && !common.startsWith(`${root}/`) ? root.split("/").pop() : null,
      head: head ?? null,
      branch: branch && branch !== "HEAD" ? branch : null,
      version: await this.version(root, name, c.on),
      at: Date.now(),
    };
  }

  async version(root, name, on) {
    const listed = await exec(
      "git",
      ["ls-files", "-z", "--", "package.json", ":(glob)*/package.json", ":(glob)*/*/package.json", "pyproject.toml", "Cargo.toml"],
      { cwd: root, on, timeout: 10000 },
    ).catch(() => null);
    const paths = listed?.code === 0 ? listed.stdout.split("\0").filter(Boolean).slice(0, 24) : ["package.json", "pyproject.toml", "Cargo.toml"];
    const files = {};
    await Promise.all(paths.map(async (path) => {
      files[path] = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
    }));
    const found = pickVersion(files, name);
    if (found) return found;
    const tag = await exec("git", ["describe", "--tags", "--abbrev=0"], { cwd: root, on, timeout: 10000 }).catch(() => null);
    return tag?.code === 0 && tag.stdout.trim() ? { version: tag.stdout.trim(), from: "the latest Git tag" } : null;
  }

  async cliVersion(on) {
    const known = this.cli.get(on ?? "");
    if (known && Date.now() - known.at < SLOW) return;
    const r = await exec("sh", [...CONTINUITY, "--version"], { on, timeout: 10000 }).catch(() => null);
    const version = r?.code === 0 ? r.stdout.trim().split("\n")[0].replace(/^continuity\s+/i, "") : null;
    this.cli.set(on ?? "", { version, at: Date.now() });
  }

  // What the panel shows from this context, to the minute, so a read that changed nothing draws nothing.
  fingerprint(c) {
    const { checkout, status, error } = c;
    return JSON.stringify([checkout ? { ...checkout, at: 0 } : null, status ?? null, error ?? null, Math.floor(Date.now() / 60000)]);
  }

  copy(text, cx) {
    cx.write_to_clipboard(text);
    this.copied = text;
    cx.notify();
    cx.timer.after(1500, (cx) => {
      if (this.copied === text) this.copied = null;
      cx.notify();
    });
  }

  fold(id, cx) {
    if (this.folded.has(id)) this.folded.delete(id);
    else this.folded.add(id);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  render(cx) {
    const here = this.follow(location(), cx);
    const key = JSON.stringify([here.on, here.cwd]);
    if (!checking() && key !== this.context?.key) this.visit(here, key, cx);
    const t = theme();
    const mono = settings()?.font_family || "JetBrains Mono";
    const c = this.context;
    const bare = props()?.bare === true;
    return v_flex()
      .id("continuity")
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .text_size(13)
      .text_color(t.foreground)
      .when(!bare, (el) => el.bg(t.chrome))
      .child(this.header(t, mono, c, here))
      .child(
        v_flex()
          .id("continuity-body")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .px(8)
          .pb(12)
          .child(this.body(t, mono, c, here)),
      )
      .child(this.footer(t, mono, c));
  }

  // The repository and its version, where the tab bar's row is.
  header(t, mono, c, here) {
    const checkout = c?.checkout;
    const version = checkout?.version;
    const name = checkout?.name ?? (c?.cwd ? tilde(c.cwd).split("/").pop() || "~" : "Continuity");
    return v_flex()
      .flex_none()
      .px(16)
      .pt(11)
      .pb(10)
      .gap(2)
      .child(
        h_flex()
          .h(22)
          .gap(8)
          .items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(name))
          .when(Boolean(version), (el) =>
            el.child(
              div()
                .id("continuity-version")
                .flex_none()
                .h(18)
                .px(6)
                .flex()
                .items_center()
                .rounded(5)
                .bg(`${t.accent}1f`)
                .text_color(t.accent)
                .font_family(mono)
                .text_size(11)
                .tooltip(`From ${version.from}`)
                .child(versionLabel(version.version)),
            ),
          ),
      )
      .when(Boolean(checkout?.root), (el) =>
        el.child(
          h_flex()
            .id("continuity-where")
            .gap(6)
            .items_center()
            .text_size(11.5)
            .text_color(t.dim)
            .tooltip(`${tilde(checkout.root)}${c.on ? ` on ${c.on}` : ""}${here.herdr?.tab ? `\nTerminal Herdr tab: ${here.herdr.tab}` : ""}`)
            .child(
              div()
                .min_w(0)
                .truncate()
                .font_family(mono)
                .child([checkout.branch ?? "detached", short(checkout.head), checkout.worktree && `worktree ${checkout.worktree}`].filter(Boolean).join(" · ")),
            )
            .when(Boolean(c.on), (el) => el.child(div().flex_none().text_size(10).child(c.on))),
        ),
      );
  }

  body(t, mono, c, here) {
    const h = here.herdr;
    if (h && !here.cwd) {
      const where = h.on ?? "this computer";
      if (h.problem?.kind === "machine") {
        return this.note(
          t, mono, `Terminal Herdr on ${h.problem.target}`,
          `Add ${h.problem.target} to your machines, with herdr-core there, and this panel follows the tab you're on.`,
          "Settings › Machines", () => perform("app.settings", { section: "machines" }),
        );
      }
      if (h.problem?.kind === "missing") return this.note(t, mono, `Terminal Herdr isn't on ${where}`, h.problem.message);
      if (h.problem) return this.note(t, mono, `Couldn't ask terminal Herdr on ${where}`, h.problem.message);
      if (!h.read) return this.note(t, mono, "Reading terminal Herdr…", null);
      return this.note(t, mono, "Nothing to follow", "Focus a tab in terminal Herdr.");
    }
    if (!here.cwd) return this.note(t, mono, "Nothing to follow", "Focus a terminal in a repository.");
    if (!c?.checkout && !c?.error) return this.note(t, mono, "Reading…", null);
    if (c.error) return this.note(t, mono, c.on ? `Can't reach ${c.on}` : "Couldn't read this folder", c.error);
    if (!c.checkout.root) return this.note(t, mono, "Not a repository", `${tilde(c.cwd)} isn't in a Git checkout.`);
    const status = c.status;
    if (!status) return this.note(t, mono, "Reading Continuity…", null);
    const where = c.on ?? "this computer";
    if (status.problem === "missing") {
      return this.note(t, mono, `Continuity isn't on ${where}`, "Install the latest release, then run continuity doctor.", "Continuity releases", RELEASES);
    }
    if (status.problem) return this.note(t, mono, "Couldn't read Continuity", status.problem);
    if (status.none) {
      const none = noRun(status.none);
      return this.note(t, mono, "No Continuity run here", none.text, none.command);
    }
    return this.run(t, mono, status.run);
  }

  note(t, mono, title, message, command = null, act = null) {
    return v_flex()
      .px(8)
      .pt(10)
      .gap(6)
      .child(div().text_size(13).font_medium().child(title))
      .when(Boolean(message), (el) => el.child(div().text_size(12).text_color(t.muted).child(message)))
      .when(Boolean(command), (el) => el.child(this.command(t, mono, command, act)));
  }

  // A command to copy, or with `act` (a page's URL, or what to do) a row to click.
  command(t, mono, text, act = null) {
    const copied = !act && this.copied === text;
    return h_flex()
      .id(`${act ? "open" : "copy"}-${text}`)
      .h(28)
      .px(9)
      .gap(8)
      .items_center()
      .rounded(7)
      .bg(t.raised)
      .border_1()
      .border_color(t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(typeof act === "string" ? act : act ? `Open ${text}` : copied ? "Copied" : "Copy")
      .on_click((_e, cx) => (typeof act === "string" ? cx.open_url(act) : act ? act(cx) : this.copy(text, cx)))
      .child(div().flex_1().min_w(0).truncate().when(!act, (s) => s.font_family(mono)).text_size(act ? 12 : 11.5).text_color(t.foreground).child(text))
      .child(div().flex_none().text_size(11).text_color(copied ? t.done : t.dim).child(act ? "Open" : copied ? "Copied" : "Copy"));
  }

  run(t, mono, run) {
    const look = runLook(run);
    const groups = taskGroups(run);
    const questions = openQuestions(run);
    const count = progress(run);
    const sessions = run.budget != null ? `${run.used ?? 0} of ${run.budget} sessions` : run.used ? `${run.used} sessions` : null;
    const goal = String(run.request ?? run.goal ?? "");
    const next = run.nextAction ? String(run.nextAction) : null;
    const nextCommand = commandIn(next);
    return v_flex()
      .gap(2)
      .child(
        v_flex()
          .mb(6)
          .p(12)
          .gap(9)
          .rounded(10)
          .bg(t.background)
          .border_1()
          .border_color(t.border)
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .child(mark(t, look.tone, look.spin))
              .when(look.tone !== "blocked", (el) => el.child(div().text_size(12).font_medium().text_color(toneColor(t, look.tone)).child(look.word)))
              .child(div().flex_1())
              .when(Boolean(sessions), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(sessions))),
          )
          .when(Boolean(goal), (el) =>
            el.child(
              div()
                .id("continuity-goal")
                .text_size(13)
                .line_height(1.4)
                .text_color(t.foreground)
                .when(goal.length > 220, (g) => g.tooltip(goal))
                .child(goal.length > 220 ? `${goal.slice(0, 217).trimEnd()}…` : goal),
            ),
          )
          .when(count.total > 0, (el) => el.child(this.bar(t, count)).child(this.tally(t, run, count)))
          .when(Boolean(next), (el) =>
            el.child(
              v_flex()
                .gap(6)
                .child(div().text_size(12).text_color(t.muted).line_height(1.4).child(next))
                .when(Boolean(nextCommand), (n) => n.child(this.command(t, mono, nextCommand))),
            ),
          ),
      )
      .when(questions.length > 0, (el) => el.child(this.questions(t, mono, run, questions)))
      .children(SECTIONS.filter(([id]) => groups[id].length).map(([id, label]) => this.section(t, mono, id, label, groups[id], run)))
      .when((run.queue ?? []).length > 0, (el) => el.child(this.followUps(t, run.queue)))
      .when((run.logs ?? []).length > 0, (el) => el.child(this.activity(t, mono, run.logs)));
  }

  // Integrated, accepted, in flight, blocked and queued tasks, as one bar.
  bar(t, count) {
    const parts = [
      [count.integrated, t.done, 1],
      [count.accepted, t.done, 0.55],
      [count.flight, t.working, 1],
      [count.blocked, t.ansi1 ?? t.blocked, 1],
      [count.queued, t.border, 1],
    ].filter(([n]) => n > 0);
    return h_flex()
      .h(5)
      .gap(2)
      .children(parts.map(([n, color, alpha]) => div().h_full().flex_grow(n).flex_basis(0).rounded(3).bg(color).opacity(alpha)));
  }

  tally(t, run, count) {
    const checks = run.proof?.checks;
    const proof = run.checks === "failed" || run.proof?.passed === false
      ? { text: "checks failed", color: t.ansi1 ?? t.blocked }
      : run.checks === "stale" ? { text: "checks stale", color: t.dim }
      : run.proof?.passed ? { text: `${Array.isArray(checks) ? checks.length : checks ?? ""} checks passed`.trim(), color: t.done }
      : null;
    return h_flex()
      .gap(6)
      .text_size(11.5)
      .text_color(t.dim)
      .child(`${count.integrated} of ${count.total} integrated`)
      .when(count.flight > 0, (el) => el.child("·").child(`${count.flight} in flight`))
      .when(Boolean(proof), (el) => el.child("·").child(div().text_color(proof.color).child(proof.text)));
  }

  questions(t, mono, run, questions) {
    const tasks = new Map((run.tasks ?? []).map((task) => [task.id, task]));
    return v_flex()
      .gap(6)
      .child(this.heading(t, "asked", "Needs you", questions.length, "blocked", false))
      .children(questions.map((q) =>
        v_flex()
          .p(10)
          .gap(6)
          .rounded(9)
          .bg(`${t.blocked}12`)
          .border_1()
          .border_color(`${t.blocked}2e`)
          .when(Boolean(tasks.get(q.taskId)?.title), (el) => el.child(div().text_size(11).text_color(t.dim).truncate().child(tasks.get(q.taskId).title)))
          .child(div().text_size(12.5).line_height(1.4).child(String(q.text ?? "")))
          .when(Boolean(q.recommendation), (el) => el.child(div().text_size(11.5).line_height(1.4).text_color(t.muted).child(`Recommended: ${q.recommendation}`)))
          .child(this.command(t, mono, `continuity answer ${q.id} ""`)),
      ));
  }

  heading(t, id, label, n, tone, foldable = true) {
    const open = !foldable || !this.folded.has(id);
    return h_flex()
      .id(`section-${id}`)
      .mt(6)
      .h(26)
      .px(8)
      .gap(7)
      .flex_none()
      .items_center()
      .text_size(11.5)
      .rounded(7)
      .text_color(tone ? toneColor(t, tone) : t.muted)
      .when(foldable, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.fold(id, cx)))
      .child(div().font_medium().child(label))
      .child(div().text_color(t.dim).child(String(n)))
      .child(div().flex_1())
      .when(foldable, (el) => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim)));
  }

  section(t, mono, id, label, tasks, run) {
    const open = !this.folded.has(id);
    const tone = { flight: "working", blocked: "failed" }[id] ?? null;
    const integrated = new Set((run.tasks ?? []).filter((x) => x?.status === "integrated").map((x) => x.id));
    return v_flex()
      .child(this.heading(t, id, label, tasks.length, tone))
      .when(open, (el) => el.children(tasks.map((task) => this.task(t, mono, task, integrated))));
  }

  task(t, mono, task, integrated) {
    const now = Date.now();
    const waiting = (task.dependsOn ?? []).filter((d) => !integrated.has(d)).length;
    const right = task.look.spin
      ? [task.count > 1 && `try ${task.count}`, task.started && age(now - task.started)].filter(Boolean).join(" · ")
      : task.status === "queued" ? (waiting ? `after ${waiting}` : "")
      : task.status === "blocked" ? (task.count > 1 ? `${task.count} tries` : "")
      : short(task.commit) ?? "";
    const why = task.status === "blocked" ? task.reason ?? task.failure : null;
    const about = [task.why ?? task.description, why && `Why it stopped: ${why}`].filter(Boolean).join("\n\n");
    return v_flex()
      .id(`task-${task.id}`)
      .px(8)
      .py(6)
      .gap(2)
      .rounded(7)
      .flex_none()
      .hover((s) => s.bg(t.hover))
      .when(Boolean(about), (el) => el.tooltip(about.length > 600 ? `${about.slice(0, 597)}…` : about))
      .child(
        h_flex()
          .gap(7)
          .items_center()
          .child(mark(t, task.look.tone, task.look.spin, true))
          .child(div().flex_1().min_w(0).truncate().text_color(task.look.tone === "done" ? t.muted : t.foreground).child(String(task.title ?? task.id)))
          .when(Boolean(right), (el) =>
            el.child(div().flex_none().text_size(11.5).text_color(t.dim).when(Boolean(short(task.commit)) && !task.look.spin, (d) => d.font_family(mono)).child(right)),
          ),
      )
      .when(Boolean(why), (el) => el.child(div().pl(21).text_size(11.5).line_height(1.35).text_color(t.muted).child(why.length > 160 ? `${why.slice(0, 157)}…` : why)));
  }

  followUps(t, queue) {
    const open = !this.folded.has("queue");
    return v_flex()
      .child(this.heading(t, "queue", "Follow-ups", queue.length, null))
      .when(open, (el) => el.children(queue.map((item, i) =>
        h_flex()
          .id(`queue-${item?.id ?? i}`)
          .px(8)
          .py(6)
          .gap(7)
          .items_start()
          .rounded(7)
          .hover((s) => s.bg(t.hover))
          .child(div().mt(5).child(mark(t, "idle", false)))
          .child(div().flex_1().min_w(0).text_size(12.5).line_height(1.35).text_color(t.muted).child(String(item?.text ?? item ?? ""))),
      )));
  }

  activity(t, mono, logs) {
    const open = !this.folded.has("activity");
    const lines = logs.map(logLine).filter(({ text }) => text && text !== "[redacted]").slice(-8).reverse();
    return v_flex()
      .child(this.heading(t, "activity", "Activity", lines.length, null))
      .when(open, (el) => el.child(v_flex().px(8).gap(5).children(lines.map(({ at, text }) => {
        const when = at ? new Date(at) : null;
        return h_flex()
          .gap(8)
          .items_start()
          .child(div().w(34).flex_none().font_family(mono).text_size(11).line_height(1.47).text_color(t.dim)
            .child(when ? `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}` : ""))
          .child(div().flex_1().min_w(0).text_size(12).line_height(1.35).text_color(t.muted).child(text));
      }))));
  }

  footer(t, mono, c) {
    const cli = this.cli.get(c?.on ?? "")?.version;
    const stale = c?.at && Date.now() - c.at > STALE ? `read ${age(Date.now() - c.at)} ago` : null;
    return h_flex()
      .h(28)
      .flex_none()
      .px(16)
      .gap(6)
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .font_family(mono)
      .text_size(11)
      .text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().child(cli ? `continuity ${cli}` : "continuity"))
      .when(Boolean(stale), (el) => el.child(div().flex_none().child(stale)));
  }
}
