// The Continuity panel: the project in the focused tab, its version, and what its run is doing.
// It follows the focused terminal. When that terminal attaches to another machine (`herdr --remote` or
// `ssh`), it asks that machine's continuity-panel helper over ssh, which follows terminal Herdr's focused
// tab there. Otherwise it runs the helper here, in the terminal's folder. config.json (written by the
// installer) names the machine to show when a terminal here has nothing to say about Continuity.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { exec, focused, terminals, theme, settings, checking, appHome, home, readTextFile, layout, window as appWindow } from "herdr";
import {
  NOTHING_HERE, age, configured, fingerprint, follow, keyOf, logLine, openQuestions, progress, readAnswer, readConfig,
  runLook, short, sshArgs, taskGroups, tilde,
} from "./model.js";

const MOD = "continuity";
const EVERY = { remote: 2000, local: 3000, problem: 10000 };
const QUIET_LOCAL_MS = 30000; // how long a terminal here that says nothing about Continuity is skipped
const STALE_MS = 20000;
// Whether this computer has Continuity. Only then does the panel run its helper here: on a Mac without
// developer tools, starting python3 would ask to install them.
const HAS_CONTINUITY =
  'command -v continuity >/dev/null 2>&1 && exit 0; for f in "$HOME/.npm-global/bin/continuity" "$HOME/.local/bin/continuity" ' +
  '"$HOME/.volta/bin/continuity" "$HOME"/.nvm/versions/node/*/bin/continuity; do [ -x "$f" ] && exit 0; done; exit 1';
const SECTIONS = [
  ["flight", "In flight"],
  ["blocked", "Blocked"],
  ["next", "Up next"],
  ["done", "Done"],
];

const pulse = (el) => el.loop("opacity", { from: 0.25, to: 1, period: 1700 });

// A theme color at another opacity: "#rrggbb" or "#rrggbbaa" with alpha as two hex digits.
function tint(color, alpha) {
  return typeof color === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color) ? color.slice(0, 7) + alpha : color;
}

function toneColor(t, tone) {
  return { working: t.working, done: t.done, needs: t.blocked, failed: t.ansi1 ?? t.blocked, accent: t.accent }[tone] ?? t.dim;
}

// Is a block showing this mod, with nothing on the way to it hidden? Unknown layouts count as shown.
function shownIn(tree) {
  let found = false;
  const visible = (node) => {
    if (!node || typeof node !== "object") return false;
    if (node.type === "block") {
      if (node.content?.mod !== MOD) return false;
      found = true;
      return !node.hidden;
    }
    if (node.hidden) {
      (node.children ?? []).forEach(visible);
      return false;
    }
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.type === "stack") {
      const active = kids.find((k) => k.id === node.active) ?? kids[0];
      return kids.map((k) => (k === active ? visible(k) : (visible(k), false))).some(Boolean);
    }
    return kids.map(visible).some(Boolean);
  };
  const shown = visible(tree?.root ?? tree);
  return shown || !found;
}

export default class Continuity extends View {
  init(_props, cx) {
    this.config = readConfig(null);
    this.loaded = false;
    this.source = null;
    this.key = null;
    this.entries = new Map(); // source key -> { snap | problem, via, at }
    this.due = new Map(); // source key -> when to ask again
    this.quiet = new Map(); // folder here -> until when it is skipped
    this.busy = false;
    this.here = false; // this computer has Continuity
    this.copied = null;
    this.scroll = ScrollHandle.new();
    try {
      this.folded = new Set(JSON.parse(localStorage.getItem("folded") ?? '["done"]'));
    } catch {
      this.folded = new Set(["done"]);
    }
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.config = readConfig(await readTextFile(`${appHome()}/mods/${MOD}/config.json`).catch(() => null));
      this.here = (await exec("/bin/sh", ["-c", HAS_CONTINUITY], { timeout: 10000 }).catch(() => null))?.code === 0;
      this.loaded = true;
      cx.notify();
    });
    cx.timer.every(1000, (cx) => this.tick(cx));
  }

  followed() {
    return follow({ focused: focused(), terminals: terminals(), config: this.config, last: this.source });
  }

  tick(cx) {
    if (!this.loaded || appWindow()?.visible === false || !shownIn(layout())) return;
    const source = this.followed();
    const key = keyOf(source);
    if (key !== this.key) {
      this.source = source;
      this.key = key;
      cx.notify();
    }
    const entry = this.entries.get(key);
    if (entry && !entry.staleShown && Date.now() - entry.at > STALE_MS) {
      entry.staleShown = true;
      cx.notify();
    }
    if (!source || this.busy || Date.now() < (this.due.get(key) ?? 0)) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      let next;
      try {
        next = await this.read(source);
      } catch (error) {
        next = { problem: { title: "Couldn't read Continuity", message: String(error?.message ?? error) } };
      }
      this.busy = false;
      next.at = Date.now();
      const before = this.entries.get(key);
      this.entries.set(key, next);
      const wait = next.problem ? EVERY.problem : source.kind === "local" && !next.via ? EVERY.local : EVERY.remote;
      this.due.set(key, Date.now() + wait);
      if (fingerprint(before) !== fingerprint(next) || before?.staleShown) cx.notify();
    });
  }

  async read(source) {
    if (source.kind === "remote") return this.remote(source);
    if (source.kind === "machine") {
      return { problem: { title: `This tab runs on ${source.machine}`, message: "The panel reads this computer and the machine in its config." } };
    }
    const fallback = configured(this.config);
    const cwd = source.cwd;
    if (!this.here && !fallback) {
      return { problem: { title: "Continuity isn't on this computer", message: "Focus a terminal that runs herdr --remote or ssh." } };
    }
    if (cwd && this.here && (this.quiet.get(cwd) ?? 0) < Date.now()) {
      const here = await exec(`${home()}/.local/bin/continuity-panel`, ["--cwd", cwd], { timeout: 20000 })
        .then((result) => readAnswer(result, "this computer"))
        .catch((error) => ({ problem: { title: "The panel's helper isn't on this computer", message: String(error?.message ?? error) } }));
      const silent = here.problem || NOTHING_HERE.has(here.snap?.state);
      if (!silent || !fallback) return here;
      this.quiet.set(cwd, Date.now() + QUIET_LOCAL_MS);
    }
    if (!fallback) return { problem: { title: "Nothing to follow", message: "Focus a terminal in a project." } };
    return { ...(await this.remote(fallback)), via: true };
  }

  async remote(source) {
    const result = await exec("ssh", sshArgs(source, this.config), { timeout: 20000 });
    return readAnswer(result, source.target.split("@").pop(), source.target);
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
    this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  render(_cx) {
    const t = theme();
    const mono = settings()?.font || "Menlo";
    const source = this.loaded ? this.followed() : null;
    const entry = this.entries.get(keyOf(source));
    const snap = entry?.snap;
    return v_flex()
      .id("continuity-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(13)
      .text_color(t.foreground)
      .child(this.header(t, snap))
      .child(
        v_flex()
          .id("continuity-body")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .child(this.where(t, mono, source, entry))
          .child(this.body(t, mono, source, entry)),
      )
      .child(this.footer(t, mono, entry));
  }

  header(t, snap) {
    const run = snap?.run;
    const online = run?.service === "online";
    return h_flex()
      .h(42)
      .flex_none()
      .px(16)
      .items_center()
      .justify_between()
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(div().size(9).rounded(2).bg(t.accent))
          .child(div().text_size(12.5).font_semibold().child("Continuity")),
      )
      .when(Boolean(run), (el) =>
        el.child(
          h_flex()
            .id("scheduler")
            .gap(6)
            .items_center()
            .text_size(11)
            .text_color(online ? t.muted : t.dim)
            .tooltip(online ? "The scheduler is running on this machine." : "The scheduler isn't running. continuity start reconnects it.")
            .child(online ? div().size(6).rounded(3).bg(t.done) : div().size(6).rounded(3).border(1).border_color(t.dim))
            .child(online ? "Scheduler online" : "Scheduler offline"),
        ),
      );
  }

  // Which project this is, its version, and the tab it comes from.
  where(t, mono, source, entry) {
    const snap = entry?.snap;
    if (!source && !snap) return div();
    const checkout = snap?.checkout;
    const focus = snap?.focus;
    const remote = source?.kind === "remote" || entry?.via;
    const host = remote ? (snap?.host ?? configured(this.config)?.target?.split("@").pop() ?? source?.target?.split("@").pop()) : null;
    const folder = focus?.cwd ?? (source?.kind === "local" ? source.cwd : null);
    const shownFolder = folder ? tilde(folder, remote ? null : home()) : null;
    const name = checkout?.name ?? (shownFolder ? shownFolder.split("/").pop() || shownFolder : host ?? "This computer");
    const version = checkout?.version;
    const detail = focus?.tab ? `tab ${focus.tab}` : shownFolder && shownFolder !== name ? shownFolder : null;
    const origin = detail || !remote
      ? [remote ? `on ${host}` : "on this computer", detail].filter(Boolean).join(" · ")
      : `terminal Herdr's ${source?.session ?? "default"} session`;
    return v_flex()
      .px(16)
      .pt(14)
      .pb(12)
      .gap(3)
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .justify_between()
          .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(name))
          .when(Boolean(version), (el) =>
            el.child(
              div()
                .id("version")
                .flex_none()
                .px(6)
                .h(20)
                .flex()
                .items_center()
                .rounded(5)
                .bg(tint(t.accent, "24"))
                .text_color(t.accent)
                .font_family(mono)
                .text_size(11.5)
                .tooltip(`From ${checkout.versionFrom}`)
                .child(/^\d/.test(version) ? `v${version}` : version),
            ),
          ),
      )
      .when(Boolean(checkout), (el) =>
        el.child(
          div()
            .truncate()
            .font_family(mono)
            .text_size(11.5)
            .text_color(t.muted)
            .child([checkout.branch ?? "detached", short(checkout.head), checkout.worktree && `worktree ${checkout.worktree}`].filter(Boolean).join(" · ")),
        ),
      )
      .child(
        div()
          .id("origin")
          .truncate()
          .text_size(11.5)
          .text_color(t.dim)
          .when(Boolean(folder), (el) => el.tooltip(folder))
          .child(origin),
      )
      .when(Boolean(entry?.via), (el) => el.child(div().text_size(11).text_color(t.dim).child("The focused tab here has no Continuity project.")));
  }

  body(t, mono, source, entry) {
    if (!this.loaded && !checking()) return this.note(t, mono, { title: "Starting", message: "" }, true);
    if (!source) return this.note(t, mono, { title: "Nothing to follow", message: "Focus a terminal in a project." });
    if (!entry) return this.note(t, mono, { title: "Reading", message: source.kind === "remote" ? `Asking ${source.target.split("@").pop()}` : "" }, true);
    if (entry.problem) return this.note(t, mono, entry.problem);
    const snap = entry.snap;
    if (snap.state !== "ok" || !snap.run) return this.note(t, mono, this.explain(snap));
    return this.run(t, mono, snap);
  }

  explain(snap) {
    const where = snap.host ?? "this machine";
    switch (snap.state) {
      case "no-focus":
        return { title: "Nothing to follow", message: snap.message };
      case "not-git":
        return { title: "Not a project", message: "The focused tab isn't in a Git checkout." };
      case "no-continuity":
        return { title: `Continuity isn't installed on ${where}`, message: "npm install -g @ligence/continuity installs it." };
      case "no-project":
        return { title: "No Continuity project here", message: "Start one with a goal:", hint: 'continuity start "goal"' };
      case "no-run":
        return { title: "No run yet", message: "This project hasn't started a run.", hint: 'continuity start "goal"' };
      default:
        return { title: "Couldn't read Continuity", message: snap.message ?? "" };
    }
  }

  note(t, mono, { title, message, hint }, busy = false) {
    return v_flex()
      .px(16)
      .py(18)
      .gap(6)
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .when(busy, (el) => el.child(pulse(div().size(7).rounded(4).bg(t.accent))))
          .child(div().text_size(13).font_semibold().child(title)),
      )
      .when(Boolean(message), (el) => el.child(div().text_size(12).text_color(t.muted).child(message)))
      .when(Boolean(hint), (el) => el.child(this.command(t, mono, hint, `hint-${hint}`)));
  }

  // A command to copy: click puts it on the clipboard.
  command(t, mono, text, id) {
    const copied = this.copied === text;
    return h_flex()
      .id(id)
      .mt(2)
      .px(8)
      .py(5)
      .gap(8)
      .items_center()
      .justify_between()
      .rounded(6)
      .bg(t.raised)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip("Copy")
      .on_click((_e, cx) => this.copy(text, cx))
      .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(11.5).text_color(t.foreground).child(text))
      .child(div().flex_none().text_size(10.5).text_color(copied ? t.done : t.dim).child(copied ? "Copied" : "Copy"));
  }

  run(t, mono, snap) {
    const run = snap.run;
    const groups = taskGroups(run);
    const questions = openQuestions(run);
    const now = snap.at ?? Date.now();
    const sections = [this.summary(t, mono, run)];
    if (questions.length) sections.push(this.questions(t, mono, run, questions));
    for (const [id, label] of SECTIONS) {
      if (groups[id].length) sections.push(this.tasks(t, mono, id, label, groups[id], now));
    }
    if ((run.queue ?? []).length) sections.push(this.followUps(t, mono, run.queue));
    if ((run.logs ?? []).length) sections.push(this.activity(t, mono, run.logs));
    return v_flex().pb(12).children(sections);
  }

  summary(t, mono, run) {
    const look = runLook(run);
    const color = toneColor(t, look.tone);
    const count = progress(run);
    const budget = run.budget == null ? `${run.used ?? 0} sessions` : `${run.used ?? 0} of ${run.budget} sessions`;
    const segments = [
      [count.integrated, t.done],
      [count.accepted, tint(t.done, "80")],
      [count.flight, t.working],
      [count.blocked, toneColor(t, count.blocked && openQuestions(run).length ? "needs" : "failed")],
      [count.queued, t.border],
    ].filter(([n]) => n > 0);
    const proof = run.proof;
    return v_flex()
      .px(16)
      .pt(14)
      .pb(14)
      .gap(8)
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(11.5).font_medium().text_color(t.dim).child(run.request ? "Follow-up" : "Goal"))
          .child(this.chip(t, look, color)),
      )
      .child(div().text_size(13).line_height(1.4).child(run.request ?? run.goal ?? ""))
      .when(Boolean(run.request), (el) => el.child(div().text_size(11.5).text_color(t.dim).truncate().tooltip(run.goal ?? "").child(`Goal: ${run.goal ?? ""}`)))
      .when(count.total > 0, (el) =>
        el.child(
          h_flex()
            .mt(2)
            .h(6)
            .w_full()
            .gap(2)
            .children(segments.map(([n, c], i) => div().id(`seg-${i}`).h_full().flex_basis(0).flex_grow(n).rounded(3).bg(c))),
        ),
      )
      .child(
        h_flex()
          .justify_between()
          .font_family(mono)
          .text_size(11)
          .text_color(t.muted)
          .child(count.total ? `${count.integrated}/${count.total} integrated` : "No tasks yet")
          .child(div().text_color(t.dim).tooltip(`${run.capacity ?? 1} at a time`).child(budget)),
      )
      .when(run.status === "verified" && proof && typeof proof === "object", (el) =>
        el.child(
          h_flex()
            .gap(6)
            .items_center()
            .text_size(11.5)
            .text_color(proof.passed ? t.done : toneColor(t, "failed"))
            .child(proof.passed ? `✓ ${proof.checks} ${proof.checks === 1 ? "check" : "checks"} passed` : `✗ ${proof.failure ?? "Checks failed"}`),
        ),
      )
      .when(look.word === "Scheduler offline", (el) => el.child(this.command(t, mono, "continuity start", "hint-reconnect")))
      .when(look.word === "Session limit", (el) => el.child(this.command(t, mono, `continuity resume --budget ${(run.budget ?? 0) + 3}`, "hint-budget")));
  }

  chip(t, look, color) {
    return h_flex()
      .flex_none()
      .gap(6)
      .px(7)
      .h(20)
      .items_center()
      .rounded(5)
      .bg(tint(color, look.tone === "needs" ? "2e" : "1f"))
      .text_size(11)
      .font_semibold()
      .text_color(color)
      .child(look.live ? pulse(div().size(6).rounded(3).bg(color)) : div().size(6).rounded(3).bg(color))
      .child(look.word);
  }

  heading(t, mono, id, label, count, color) {
    const open = !this.folded.has(id);
    return h_flex()
      .id(`head-${id}`)
      .px(16)
      .pt(12)
      .pb(4)
      .gap(6)
      .items_center()
      .cursor_pointer()
      .text_size(11.5)
      .font_medium()
      .text_color(color ?? t.dim)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => this.fold(id, cx))
      .child(label)
      .child(div().font_family(mono).text_color(t.dim).child(String(count)))
      .child(div().flex_1())
      .child(div().text_size(10).text_color(t.dim).child(open ? "▾" : "▸"));
  }

  questions(t, mono, run, questions) {
    const titles = new Map((run.tasks ?? []).map((task) => [task.id, task.title]));
    const open = !this.folded.has("questions");
    return v_flex()
      .child(this.heading(t, mono, "questions", "Needs you", questions.length, t.blocked))
      .when(open, (el) =>
        el.children(
          questions.map((q) =>
            h_flex()
              .id(`q-${q.id}`)
              .mx(12)
              .mb(6)
              .rounded(6)
              .bg(tint(t.blocked, "14"))
              .child(div().w(3).flex_none().rounded(2).bg(t.blocked))
              .child(
                v_flex()
                  .flex_1()
                  .min_w(0)
                  .px(10)
                  .py(8)
                  .gap(4)
                  .when(Boolean(titles.get(q.taskId)), (el) => el.child(div().truncate().text_size(11).text_color(t.dim).child(titles.get(q.taskId))))
                  .child(div().text_size(12.5).line_height(1.35).child(q.text ?? ""))
                  .when(Boolean(q.recommendation), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(`Recommended: ${q.recommendation}`)))
                  .child(this.command(t, mono, `continuity answer ${q.id} ""`, `answer-${q.id}`)),
              ),
          ),
        ),
      );
  }

  tasks(t, mono, id, label, list, now) {
    const open = !this.folded.has(id);
    return v_flex()
      .child(this.heading(t, mono, id, label, list.length))
      .when(open, (el) => el.children(list.map((task) => this.task(t, mono, task, now))));
  }

  task(t, mono, task, now) {
    const look = task.look;
    const color = toneColor(t, look.tone);
    const mark = look.live
      ? pulse(div().size(7).rounded(4).bg(color))
      : look.tone === "idle"
        ? div().size(7).rounded(4).border(1).border_color(t.dim)
        : div().size(7).rounded(4).bg(color);
    const detail = look.live
      ? [age(now - (task.started ?? now)), task.attempts > 1 && `attempt ${task.attempts}`]
      : task.status === "queued"
        ? [task.dependsOn?.length && `after ${task.dependsOn.length}`]
        : [short(task.commit)];
    const reason = task.reason ?? task.failure;
    return h_flex()
      .id(`task-${task.id}`)
      .mx(8)
      .px(8)
      .py(5)
      .gap(10)
      .items_start()
      .rounded(6)
      .hover((s) => s.bg(t.hover))
      .tooltip([task.title, reason, task.commit && `commit ${task.commit}`].filter(Boolean).join("\n"))
      .child(div().pt(5).flex_none().child(mark))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(1)
          .child(div().truncate().text_size(12.5).child(task.title ?? task.id))
          .child(
            h_flex()
              .gap(6)
              .text_size(11)
              .child(div().flex_none().font_medium().text_color(color).child(look.word))
              .children(detail.filter(Boolean).map((d) => div().flex_none().font_family(mono).text_color(t.dim).child(String(d))))
              .when(Boolean(reason) && !look.live, (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(reason))),
          ),
      );
  }

  followUps(t, mono, queue) {
    const open = !this.folded.has("queue");
    return v_flex()
      .child(this.heading(t, mono, "queue", "Queued follow-ups", queue.length))
      .when(open, (el) =>
        el.children(queue.map((q, i) => div().id(`fu-${i}`).px(16).py(3).truncate().text_size(12).text_color(t.muted).tooltip(q.text ?? "").child(q.text ?? ""))),
      );
  }

  activity(t, mono, logs) {
    const open = !this.folded.has("activity");
    const lines = logs.slice(-8).map(logLine).reverse();
    const clock = (at) => {
      if (at == null) return "";
      const d = new Date(at);
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    };
    return v_flex()
      .child(this.heading(t, mono, "activity", "Activity", lines.length))
      .when(open, (el) =>
        el.children(
          lines.map((line, i) =>
            h_flex()
              .id(`log-${i}`)
              .px(16)
              .py(2)
              .gap(8)
              .items_baseline()
              .tooltip(line.text)
              .child(div().flex_none().font_family(mono).text_size(10.5).text_color(t.dim).child(clock(line.at)))
              .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(i === 0 ? t.foreground : t.muted).child(line.text)),
          ),
        ),
      );
  }

  footer(t, mono, entry) {
    const snap = entry?.snap;
    const stale = entry && Date.now() - entry.at > STALE_MS;
    const left = [snap?.continuity?.version && `continuity ${snap.continuity.version}`, snap?.focus?.herdr && `herdr ${snap.focus.herdr}`]
      .filter(Boolean)
      .join(" · ");
    return h_flex()
      .h(28)
      .flex_none()
      .px(16)
      .items_center()
      .justify_between()
      .border_t(1)
      .border_color(t.border)
      .font_family(mono)
      .text_size(10.5)
      .text_color(t.dim)
      .child(div().truncate().child(left))
      .when(Boolean(stale), (el) => el.child(div().flex_none().child(`read ${age(Date.now() - entry.at)} ago`)));
  }
}
