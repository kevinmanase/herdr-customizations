// Cases for the Continuity panel's pure logic. test_continuity_panel.py runs this with node and checks the output.
import * as m from "../../herdr-app/mods/continuity/model.js";
const term = (address, argv, foreground) => ({ address, argv, foreground: foreground && { pid: 1, argv: foreground } });
const out = {
  herdr: m.remoteOf(["/opt/homebrew/bin/herdr", "--remote", "me@box", "--session", "work"]),
  herdrEq: m.remoteOf(["herdr", "--remote=box"]),
  herdrLocal: m.remoteOf(["herdr"]),
  herdrBadSession: m.remoteOf(["herdr", "--remote", "box", "--session", "a;b"]),
  sshDashes: m.remoteOf(["/usr/bin/ssh", "-i", "key", "--", "box"]),
  sshOption: m.remoteOf(["ssh", "-oProxyCommand=x", "-p"]),
  sshBadTarget: m.remoteOf(["ssh", "-x", "box;rm"]),
  zsh: m.remoteOf(["-zsh"]),
  followRemote: m.follow({ focused: { terminal: "t1", cwd: "/Users/k" }, terminals: [term("t1", ["zsh"], ["herdr", "--remote", "box"])],
    config: m.readConfig('{"remote":"me@other"}'), last: null }),
  followLocal: m.follow({ focused: { terminal: "t2", cwd: "/Users/k/dev/app" }, terminals: [term("t2", ["zsh"], ["claude"])],
    config: m.readConfig("{}"), last: null }),
  followSticky: m.follow({ focused: { terminal: null, cwd: null }, terminals: [], config: m.readConfig("{}"),
    last: { kind: "local", cwd: "/x" } }),
  followConfigured: m.follow({ focused: null, terminals: [], config: m.readConfig('{"remote":"me@box"}'), last: null }),
  followAlways: m.follow({ focused: { terminal: "t2", cwd: "/x" }, terminals: [term("t2", ["zsh"], ["claude"])],
    config: m.readConfig('{"remote":"me@box","follow":"remote","session":"w"}'), last: null }),
  followMachine: m.follow({ focused: { terminal: "mini/t3", cwd: "/x" }, terminals: [], config: m.readConfig("{}"), last: null }),
  config: m.readConfig('{"remote":"-oProxyCommand=x","command":"rm -rf /","session":"a b"}'),
  configBroken: m.readConfig("not json"),
  sshArgs: m.sshArgs({ target: "me@box", session: "work", options: ["-p", "2222"] }, m.readConfig("{}")),
  answered: m.readAnswer({ code: 0, stdout: '{"kind":"continuity_panel","state":"ok"}\n', stderr: "" }, "box"),
  unreachable: m.readAnswer({ code: 255, stdout: "", stderr: "ssh: connect to host box port 22: Connection refused\n" }, "box", "me@box"),
  missing: m.readAnswer({ code: 127, stdout: "", stderr: "bash: line 1: /home/me/.local/bin/continuity-panel: No such file or directory\n" }, "box"),
  looks: [
    m.runLook({ status: "running", service: "online", questions: [] }),
    m.runLook({ status: "waiting", service: "online", questions: [{ id: "q", text: "?" }] }),
    m.runLook({ status: "waiting", service: "online", questions: [{ id: "q", answer: "y" }], budget: 3, used: 3 }),
    m.runLook({ status: "running", service: "offline", questions: [] }),
    m.runLook({ status: "verified", service: "offline", questions: [] }),
  ].map((l) => `${l.word}/${l.tone}`),
  groups: Object.fromEntries(Object.entries(m.taskGroups({
    questions: [{ id: "q", taskId: "t4", text: "?" }],
    tasks: [{ id: "t1", status: "working" }, { id: "t2", status: "queued" }, { id: "t3", status: "integrated" },
      { id: "t4", status: "working" }, { id: "t5", status: "blocked" }, { id: "t6", status: "accepted" }],
  })).map(([k, v]) => [k, v.map((t) => `${t.id}:${t.look.word}`)])),
  progress: m.progress({ questions: [], tasks: [{ status: "integrated" }, { status: "accepted" }, { status: "checking" },
    { status: "queued" }, { status: "blocked" }] }),
  log: m.logLine("2026-12-19T01:38:18.771Z Claiming Fix it · f37e69c4-dbfd-4919-ab72-59f19daeee20 at " + "a".repeat(40)),
  ages: [m.age(10e3), m.age(5 * 60e3), m.age(3 * 3600e3), m.age(50 * 3600e3), m.age(-1)],
  tilde: [m.tilde("/Users/k", "/Users/k"), m.tilde("/Users/k/dev", "/Users/k"), m.tilde("/opt", "/Users/k"),
    m.tilde("/home/kev/dev/app", null), m.tilde("/home/kev", null), m.tilde("/srv/app", null)],
};
// A terminal's port, user, agent and jump host reach the same machine; its tunnels and control options don't.
out.kept = m.remoteOf(["ssh", "-t", "-p", "2222", "-o", "ControlMaster=no", "-oUser=me", "-L", "8000:x:80", "-A",
  "-J", "jump", "box", "herdr"]);
out.keptArgs = m.sshArgs(out.kept, m.readConfig('{"command":"bin/panel"}'));
console.log(JSON.stringify(out));
