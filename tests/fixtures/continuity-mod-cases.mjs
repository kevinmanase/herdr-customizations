// Runs the Continuity mod's pure logic on fixed cases and prints the results as JSON for
// tests/test_continuity_mod.py.
import * as m from "../../herdr-app/continuity/mods/continuity/model.js";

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
const snapshot = {
  focused_pane_id: "p2",
  panes: [
    { pane_id: "p1", tab_id: "t1", workspace_id: "w", cwd: "/a" },
    { pane_id: "p2", tab_id: "t2", workspace_id: "w", cwd: "/b", foreground_cwd: "/b/sub" },
  ],
  tabs: [{ tab_id: "t1", label: "one" }, { tab_id: "t2", label: "fix login" }],
  workspaces: [{ workspace_id: "w", label: "dev" }],
};
const herd = [{ name: "box", target: "hetzner" }, { name: "pi", target: "me@10.0.0.9" }, { name: "tmp", target: "tmp", temporary: true }];
const reached = { "me@203.0.113.7": "me@203.0.113.7:22", hetzner: "me@203.0.113.7:22", "me@10.0.0.9": "me@10.0.0.9:22" };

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
    m.pickVersion({ "package.json": pkg({ name: "@ligence/continuity", version: "0.5.1", private: true }) }, "continuity"),
    m.pickVersion({ "package.json": "not json" }, "x"),
  ],
  labels: [m.versionLabel("1.2.3"), m.versionLabel("release-7")],
  repos: [m.repoName("/h/dev/app", "/h/dev/app/.git"), m.repoName("/h/dev/app-fix", "/h/dev/app/.git"), m.repoName("/srv/w", "/srv/repo.git"), m.repoName("/a/b", null)],
  log: m.logLine("2026-12-20T06:40:58.421Z Integrated Fix it · 6d0e920d5965ba618d1f8cf74de3eb6bcffaab40 · 3 combined checks passed"),
  logRun: m.logLine("2026-12-20T06:38:18.771Z Claiming Draw · f37e69c4-dbfd-4919-ab72-59f19daeee20"),
  ages: [m.age(10e3), m.age(5 * 60e3), m.age(3 * 3600e3), m.age(50 * 3600e3), m.age(-1)],
  tilde: [m.tilde("/home/me/dev/app"), m.tilde("/Users/k"), m.tilde("/srv/app")],
  herdrLauncher: m.HERDR,
  herdrClients: [
    m.herdrClient(["herdr"]),
    m.herdrClient(["/home/me/.local/bin/herdr", "--remote", "box", "--session", "work"]),
    m.herdrClient(["herdr", "--remote=me@10.0.0.7:2222"]),
    m.herdrClient(["herdr", "session", "attach", "cty-1"]),
    m.herdrClient(["herdr", "--remote-keybindings", "server", "--handoff", "--remote", "box"]),
    m.herdrClient(["herdr", "tab", "list"]),
    m.herdrClient(["herdr", "--session", "x", "server"]),
    m.herdrClient(["herdr", "--remote", "-oProxyCommand=x"]),
    m.herdrClient(["zsh"]),
    m.herdrClient(null),
  ],
  focus: [
    m.herdrFocus(JSON.stringify({ result: { snapshot } })),
    m.herdrFocus(JSON.stringify({ result: { snapshot: { ...snapshot, focused_pane_id: null } } })),
    m.herdrFocus("Error: no server"),
  ],
  ssh: [m.sshKey("user me\nhostname 203.0.113.7\nport 22\nidentityfile ~/.ssh/id\n"), m.sshKey("Hostname Box.Example\nUser me\n"), m.sshKey("")],
  machines: [
    m.machineFor("hetzner", herd),
    m.machineFor("box", herd),
    m.machineFor("me@203.0.113.7", herd, reached),
    m.machineFor("tmp", herd),
    m.machineFor("other", herd, { other: null }),
  ],
  sshTargets: m.sshTargets(["box", "box", "fly ssh console -a x", "-oProxyCommand=x", "me@10.0.0.9"]),
}));
