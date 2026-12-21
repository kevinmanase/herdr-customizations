// Runs the Continuity panel's pure logic on fixed cases and prints the results as JSON for
// tests/test_continuity_plugin.py.
import * as d from "../../plugins/continuity/dock.mjs";
import * as m from "../../plugins/continuity/model.mjs";
import * as v from "../../plugins/continuity/view.mjs";

const run = (extra) => ({ status: "running", service: "online", budget: null, used: 2, tasks: [], questions: [], ...extra });
const tasks = [
  { id: "a", status: "integrated", commit: "a".repeat(40), attempts: [{ id: "1", started: 5 }] },
  { id: "b", status: "working", attempts: [{ id: "1", started: 1, failure: "x" }, { id: "2", started: 9 }] },
  { id: "c", status: "blocked", reason: "npm test failed", attempts: 3 },
  { id: "d", status: "queued", dependsOn: ["b"], attempts: [] },
  { id: "e", status: "accepted", attempts: [] },
  { id: "f", status: "working", attempts: [] },
];
const questions = [{ id: "q", taskId: "f", text: "Which?", recommendation: "This" }, { id: "old", text: "Done?", answer: "yes" }];
const groups = m.taskGroups(run({ tasks, questions }));
const ids = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.map((t) => t.id)]));
const pkg = (o) => JSON.stringify(o);
// Where the panel docks, from session snapshots shaped like Herdr 0.9's.
const rect = (x, y, width, height = 40) => ({ x, y, width, height });
const pane = (id, tab, cwd, extra = {}) => ({ pane_id: id, tab_id: tab, workspace_id: tab.split(":")[0], terminal_id: `term-${id}`, cwd, ...extra });
function session(focusTab, focusPane, { zoomed = [], panes, layouts } = {}) {
  return {
    focused_workspace_id: "w1",
    focused_tab_id: focusTab,
    focused_pane_id: focusPane,
    workspaces: [{ workspace_id: "w1", label: "dev" }, { workspace_id: "w2", label: "ops" }],
    tabs: [
      { tab_id: "w1:t1", workspace_id: "w1", label: "api" },
      { tab_id: "w1:t2", workspace_id: "w1", label: "docs" },
      { tab_id: "w2:t1", workspace_id: "w2", label: "deploy" },
    ].filter((t) => layouts.some((l) => l.tab_id === t.tab_id)),
    panes,
    layouts: layouts.map((l) => ({ ...l, zoomed: zoomed.includes(l.tab_id) })),
  };
}
const me = { pane: "w1:pC", terminal: "term-w1:pC" };
const panel = (tab) => pane("w1:pC", tab, "/plugins/continuity", { label: "Continuity" });
// api: one pane; docs: the panel beside its pane; deploy: two columns in another workspace.
const base = (focusTab, focusPane, opts = {}) =>
  session(focusTab, focusPane, {
    panes: [pane("w1:p1", "w1:t1", "/code/api"), pane("w1:p2", "w1:t2", "/code/docs", { foreground_cwd: "/code/docs/site" }), panel("w1:t2"), pane("w2:p1", "w2:t1", "/code/ops"), pane("w2:p2", "w2:t1", "/code/ops/tf")],
    layouts: [
      { tab_id: "w1:t1", panes: [{ pane_id: "w1:p1", rect: rect(0, 0, 120) }] },
      { tab_id: "w1:t2", panes: [{ pane_id: "w1:p2", rect: rect(0, 0, 82) }, { pane_id: "w1:pC", rect: rect(82, 0, 38) }] },
      { tab_id: "w2:t1", panes: [{ pane_id: "w2:p1", rect: rect(0, 0, 60) }, { pane_id: "w2:p2", rect: rect(60, 0, 60, 20) }, { pane_id: "w2:p3", rect: rect(60, 20, 60, 20) }] },
    ],
    ...opts,
  });
const brief = (p) => ({ self: p.self?.pane_id ?? null, move: p.move, leave: p.leave, project: p.project?.pane_id ?? null });
const alone = session("w1:t2", "w1:pC", {
  panes: [pane("w1:p1", "w1:t1", "/code/api"), panel("w1:t2")],
  layouts: [{ tab_id: "w1:t1", panes: [{ pane_id: "w1:p1", rect: rect(0, 0, 120) }] }, { tab_id: "w1:t2", panes: [{ pane_id: "w1:pC", rect: rect(0, 0, 120) }] }],
});
const onlyTab = session("w1:t2", "w1:pC", { panes: [panel("w1:t2")], layouts: [{ tab_id: "w1:t2", panes: [{ pane_id: "w1:pC", rect: rect(0, 0, 120) }] }] });
const renumbered = { ...base("w1:t1", "w1:p1"), panes: base("w1:t1", "w1:p1").panes.map((p) => (p.pane_id === "w1:pC" ? { ...p, pane_id: "w2:p9" } : p)) };

// The panel as text, from a run shaped like Continuity 0.5's.
const now = Date.parse("2026-12-21T12:00:00Z");
const demo = {
  release: "2.5.0", status: "running", service: "online", budget: 12, used: 7,
  goal: "Add rate limiting to the public API without breaking existing clients",
  tasks: [
    { id: "t1", title: "Measure current request rates", status: "integrated", commit: "5835c62" + "0".repeat(33), attempts: [] },
    { id: "t2", title: "Add a token bucket per API key", status: "working", attempts: [{ id: "a", started: now - 47 * 60e3 }, { id: "b", started: now - 5 * 60e3 }] },
    { id: "t3", title: "Load-test the gateway", status: "blocked", reason: "Checks failed: npm run loadtest exited 1", attempts: [{ id: "a" }, { id: "b" }] },
    { id: "t4", title: "Document the limits", status: "queued", dependsOn: ["t2", "t3"], attempts: [] },
    { id: "t6", title: "Pick the default limit", status: "working", attempts: [] },
  ],
  questions: [{ id: "9f3c2a1e", taskId: "t6", text: "Default limit per key: 60 or 120 requests a minute?", recommendation: "120." }],
  logs: ["2026-12-21T11:37:00.000Z Checking Return 429 with Retry-After"],
  proof: { passed: true, checks: ["npm test", "npm run lint"] },
};
const project = { root: "/code/orbit", name: "orbit", branch: "main", head: "5835c62aa", version: { version: "2.4.0", from: "package.json" } };
const place = { pane: "w1:p1", cwd: "/code/orbit", tab: "orbit api", space: "dev" };
const draw = (s, cols, extra = {}) => {
  const x = v.view(s, { cols, now, ...extra });
  return { head: x.head.map(v.plain), body: x.body.map(v.plain), foot: x.foot.map(v.plain) };
};
const widest = (s, cols) => {
  const x = v.view(s, { cols, now });
  return Math.max(...[...x.head, ...x.body, ...x.foot].map((l) => v.cells(v.plain(l))));
};
const tall = v.view({ place, checkout: project, status: { run: demo }, readAt: now }, { cols: 44, now });

function extra() {
  return {
    isoStarted: m.taskGroups({ tasks: [{ id: "g", status: "checking", attempts: [{ id: "1", started: "2026-12-20T06:40:58.421Z" }] }] }).flight[0].started,
    fit: [d.fit(200), d.fit(120), d.fit(100), d.fit(60), d.fit(0)],
    edge: [
      d.edgePane({ panes: [{ pane_id: "a", rect: rect(0, 0, 60) }, { pane_id: "b", rect: rect(60, 0, 40, 20) }, { pane_id: "c", rect: rect(60, 20, 40, 20) }] }, null),
      d.edgePane({ panes: [{ pane_id: "a", rect: rect(0, 0, 60) }, { pane_id: "b", rect: rect(60, 0, 40, 20) }, { pane_id: "c", rect: rect(60, 20, 40, 20) }] }, "b"),
      d.edgePane({ panes: [] }, null),
    ],
    plans: {
      follow: brief(d.plan(base("w1:t1", "w1:p1"), me)),
      otherSpace: brief(d.plan(base("w2:t1", "w2:p1"), me)),
      zoomed: brief(d.plan(base("w1:t1", "w1:p1", { zoomed: ["w1:t1"] }), me)),
      stay: brief(d.plan(base("w1:t2", "w1:p2"), me)),
      inPanel: brief(d.plan(base("w1:t2", "w1:pC"), me, { "w1:t2": "w1:p2" })),
      alone: brief(d.plan(alone, me, {}, ["w1:t2", "w1:t1"])),
      onlyTab: brief(d.plan(onlyTab, me)),
      renumbered: brief(d.plan(renumbered, me)),
      gone: brief(d.plan(base("w1:t1", "w1:p1"), { pane: "w9:p9", terminal: "term-gone" })),
    },
    open: [d.openPlan(base("w1:t1", "w1:p1")), d.openPlan(base("w2:t1", "w2:p1")), d.openPlan({ focused_tab_id: "x", layouts: [] })],
    places: [d.placeOf(base("w1:t2", "w1:p2"), base("w1:t2", "w1:p2").panes[1]), d.placeOf(base("w1:t1", "w1:p1"), null)],
    text: {
      run: draw({ place, checkout: project, status: { run: demo }, readAt: now - 7000 }, 44),
      focused: draw({ place, checkout: project, status: { run: demo }, readAt: now }, 44, { focused: true }).foot,
      none: draw({ place, checkout: project, status: { none: 'No goal in this checkout yet. Run continuity start "your goal".' } }, 40),
      notGit: draw({ place: { ...place, cwd: "/home/me/notes" }, checkout: { root: null } }, 40),
      missing: draw({ place, checkout: project, missing: true }, 40),
      error: draw({ place, checkout: project, error: "continuity status took over 30 seconds." }, 40),
      nothing: draw({ place: null }, 40),
      reading: draw({ place, checkout: project, reading: true }, 40),
    },
    widest: [widest({ place, checkout: project, status: { run: demo } }, 44), widest({ place, checkout: project, status: { run: demo } }, 30), widest({ place, checkout: project, status: { run: demo } }, 12)],
    frames: [
      (() => { const f = v.frame(tall, 16, 0); return { rows: f.lines.length, scroll: f.scroll, max: f.max, first: v.plain(f.lines[0]), last: v.plain(f.lines.at(-1)), more: v.plain(f.lines.at(-2)) }; })(),
      (() => { const f = v.frame(tall, 16, 999); return { scroll: f.scroll, above: v.plain(f.lines[3]) }; })(),
      (() => { const f = v.frame(tall, 4, 0); return { rows: f.lines.length, foot: f.lines.some((l) => v.plain(l).includes("orbit api")) }; })(),
    ],
    cells: [v.cells("abc"), v.cells("日本"), v.cells("e\u0301"), v.cells("🚀 go"), v.cells("a\u001bb")],
    clip: [v.clip("hello world", 8), v.clip("short", 8), v.clip("日本語のテキスト", 7), v.clip("x", 0)],
    wrap: [v.wrap("the quick brown fox jumps over the lazy dog", 10), v.wrap("the quick brown fox jumps over the lazy dog", 10, 2), v.wrap("supercalifragilistic", 8)],
    themes: {
      default: v.theme(""),
      terminal: v.theme('[theme]\nname = "terminal"\n'),
      custom: v.theme('[theme]\nname = "nord" # a comment\n\n[theme.custom]\naccent = "#ff0000"\nred = "rgb(1, 2, 3)"\n'),
      uiAccent: v.theme('[ui]\naccent = "magenta"\n\n[[keys.command]]\nkey = "prefix+y"\n'),
      light: v.theme('[theme]\nname = "something-latte"\n'),
    },
    sgr: [v.sgr("#89b4fa"), v.sgr("rgb(300,0,0)"), v.sgr("cyan"), v.sgr("bright_red"), v.sgr("reset"), v.sgr("nonsense")],
    tables: v.tomlTables('top = 1\n[theme]\nname = "x"\n[[keys.command]]\nkey = "prefix+c" # c\n[theme.custom]\naccent = \'#010203\'\n'),
    ansi: v.ansi([["ok", "green+b"], ["", "red"], [" x", "nope"]], { green: "32", text: "39" }),
  };
}

console.log(JSON.stringify({
  look: {
    asked: m.runLook(run({ status: "waiting", questions })),
    offline: m.runLook(run({ service: "offline" })),
    limit: m.runLook(run({ status: "waiting", budget: 4, used: 4 })),
    incomplete: m.runLook(run({ status: "verification incomplete" })),
    verified: m.runLook(run({ status: "verified" })),
    stoppedOffline: m.runLook(run({ status: "stopped", service: "offline" })),
    unknown: m.runLook(run({ status: "sequence paused" })),
    none: m.runLook(null),
  },
  groups: ids,
  working: { count: groups.flight[0].count, started: groups.flight[0].started, failure: groups.flight[0].failure },
  blockedCount: groups.blocked[0].count,
  progress: m.progress(run({ tasks, questions })),
  moving: [m.moving(run({ status: "stopped", tasks: [{ id: "x", status: "checking" }] })), m.moving(run({ status: "verified" })), m.moving(null)],
  commands: [
    m.commandIn("Verification incomplete because the branch advanced beyond the review. Run continuity report --check."),
    m.commandIn("Investigate check 2 in continuity report before queueing a correction."),
    m.commandIn("Review the changes against the goal with git diff --stat 6d0e920..392e26b"),
    m.commandIn("Raise the limit with continuity resume --budget 21."),
    m.commandIn("Nothing to run."),
    m.commandIn("See the claims with continuity work list --json."),
  ],
  status: [
    m.readStatus('{"run":{"id":"r","status":"running"}}\n'),
    m.readStatus('{"ok":false,"message":"No local project. Run continuity start with a goal."}'),
    m.readStatus("Error: boom"),
    m.readStatus('{"run":null}'),
    m.readStatus('warning: something\n{\n  "run": {\n    "id": "p"\n  }\n}'),
  ],
  noRun: [
    m.noRun('No goal in this checkout yet. Run continuity start "your goal".'),
    m.noRun("Run continuity project setup first."),
    m.noRun("Not a Git checkout."),
  ],
  versions: [
    m.pickVersion({ "package.json": pkg({ name: "app", version: "1.4.0" }) }, "app"),
    m.pickVersion({ "package.json": pkg({ private: true, version: "0.0.0", workspaces: ["packages/*"] }), "packages/cli/package.json": pkg({ name: "@me/cli", version: "2.0.0" }), "packages/app/package.json": pkg({ name: "@me/app", version: "3.1.0" }) }, "app"),
    m.pickVersion({ "package.json": pkg({ private: true }), "packages/only/package.json": pkg({ name: "only", version: "0.9.0" }), "packages/x/package.json": pkg({ name: "x", private: true, version: "1.0.0" }) }, "repo"),
    m.pickVersion({ "pyproject.toml": '[build-system]\nrequires = ["x"]\n\n[project]\nname = "p"\nversion = "0.7.2"\n' }, "p"),
    m.pickVersion({ "Cargo.toml": '[workspace]\nmembers = ["a"]\n\n[workspace.package]\nversion = "0.3.0"\n' }, "c"),
    m.pickVersion({ "package.json": pkg({ name: "@me/continuity", version: "0.5.1", private: true }) }, "continuity"),
    m.pickVersion({ "package.json": "not json" }, "x"),
  ],
  labels: [m.versionLabel("1.2.3"), m.versionLabel("release-7")],
  repos: [m.repoName("/h/dev/app", "/h/dev/app/.git"), m.repoName("/h/dev/app-fix", "/h/dev/app/.git"), m.repoName("/srv/w", "/srv/repo.git"), m.repoName("/a/b", null)],
  log: m.logLine("2026-12-20T06:40:58.421Z Integrated Fix it · 6d0e920d5965ba618d1f8cf74de3eb6bcffaab40 · 3 combined checks passed"),
  logRun: m.logLine("2026-12-20T06:38:18.771Z Claiming Draw · f37e69c4-dbfd-4919-ab72-59f19daeee20"),
  ages: [m.age(10e3), m.age(5 * 60e3), m.age(3 * 3600e3), m.age(50 * 3600e3), m.age(-1)],
  tilde: [m.tilde("/home/me/dev/app"), m.tilde("/Users/k"), m.tilde("/srv/app")],
  ...extra(),
}));
