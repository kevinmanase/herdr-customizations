"""The Continuity plugin for terminal Herdr (plugins/continuity).

Its pure logic runs with Node on fixed cases; its toggle, reopen, restore and panel modes run against a
fake of Herdr's socket API.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import signal
import socketserver
import subprocess
import tempfile
import threading
import time
import tomllib
from pathlib import Path

import pytest

TESTS = Path(__file__).resolve().parent
PLUGIN = TESTS.parent / "plugins" / "continuity"
CASES = TESTS / "fixtures" / "continuity-plugin-cases.mjs"
NODE = shutil.which("node")

needs_node = pytest.mark.skipif(not NODE, reason="needs node")


@pytest.fixture(scope="module")
def out():
    if not NODE:
        pytest.skip("needs node")
    # Activity shows local clock times; the cases are in UTC.
    result = subprocess.run(
        [NODE, str(CASES)], capture_output=True, text=True, check=True, env={**os.environ, "TZ": "UTC"}
    )
    return json.loads(result.stdout)


# What Continuity reports


def test_a_run_reads_as_a_word_and_a_tone(out):
    look = out["look"]
    assert look["asked"] == {"word": "Needs you", "tone": "blocked"}
    assert look["offline"] == {"word": "Scheduler offline", "tone": "blocked"}
    assert look["limit"] == {"word": "Session limit", "tone": "blocked"}
    assert look["incomplete"] == {"word": "Verification incomplete", "tone": "idle"}
    assert look["verified"] == {"word": "Verified", "tone": "done"}
    # A stopped run with the scheduler off needs nothing from you.
    assert look["stoppedOffline"] == {"word": "Stopped", "tone": "idle"}
    assert look["unknown"] == {"word": "Sequence paused", "tone": "idle"}
    assert look["none"]["word"] == "No run"


def test_tasks_group_by_what_they_need(out):
    assert out["groups"] == {"asked": ["f"], "blocked": ["c"], "flight": ["b"], "next": ["d"], "done": ["a", "e"]}
    # Attempts come as a list (Continuity 0.5) or a count (0.3), and start as a number or a time.
    assert out["working"] == {"count": 2, "started": 9, "failure": None}
    assert out["isoStarted"] == 1797748858421
    assert out["blockedCount"] == 3
    assert out["progress"] == {"total": 6, "integrated": 1, "accepted": 1, "flight": 1, "blocked": 2, "queued": 1}
    assert out["moving"] == [True, False, False]


def test_the_next_command_is_found_in_continuitys_sentence(out):
    assert out["commands"] == [
        "continuity report --check",
        "continuity report",
        "git diff --stat 6d0e920..392e26b",
        "continuity resume --budget 21",
        None,
        "continuity work list --json",
    ]


def test_status_output_is_a_run_or_continuitys_reason(out):
    run, none, garbage, no_run, chatty = out["status"]
    assert run == {"run": {"id": "r", "status": "running"}}
    assert none == {"none": "No local project. Run continuity start with a goal."}
    assert garbage is None
    assert no_run == {"none": 'No run here yet. Start one with continuity start "<goal>".'}
    # Continuity prints its JSON on one line, so a warning before JSON spread over lines is no answer.
    assert chatty is None


def test_the_no_run_note_offers_the_command_once(out):
    start, setup, plain = out["noRun"]
    assert start == {"text": "No goal in this checkout yet.", "command": 'continuity start "<goal>"'}
    assert setup == {"text": "", "command": "continuity project setup"}
    assert plain == {"text": "Not a Git checkout.", "command": None}


def test_the_version_comes_from_the_published_package(out):
    assert out["versions"] == [
        {"version": "1.4.0", "from": "package.json"},
        {"version": "3.1.0", "from": "packages/app/package.json"},
        {"version": "0.9.0", "from": "packages/only/package.json"},
        {"version": "0.7.2", "from": "pyproject.toml"},
        {"version": "0.3.0", "from": "Cargo.toml"},
        {"version": "0.5.1", "from": "package.json"},
        None,
    ]
    assert out["labels"] == ["v1.2.3", "release-7"]


def test_a_worktree_keeps_its_repositorys_name(out):
    assert out["repos"] == ["app", "app", "repo", "b"]


def test_log_lines_drop_ids_and_shorten_commits(out):
    assert out["log"]["text"] == "Integrated Fix it · 6d0e920 · 3 combined checks passed"
    assert out["log"]["at"] == 1797748858421
    assert out["logRun"]["text"] == "Claiming Draw"
    assert out["ages"] == ["<1m", "5m", "3h", "2d", ""]
    assert out["tilde"] == ["~/dev/app", "~", "/srv/app"]


# Where the panel goes


def test_the_panel_takes_about_a_third_of_the_tab(out):
    # Its width in columns, and the share the pane beside it keeps.
    assert out["fit"] == [
        {"want": 52, "ratio": 0.74},
        {"want": 38, "ratio": 0.683},
        {"want": 38, "ratio": 0.62},
        {"want": 38, "ratio": 0.5},
        {"want": 38, "ratio": 0.5},
    ]


def test_it_docks_beside_the_rightmost_top_pane(out):
    assert out["edge"] == [{"id": "b", "width": 40}, {"id": "c", "width": 40}, None]
    beside_api = {"target": "w1:p1", "ratio": 0.683}
    assert out["open"] == [beside_api, {"target": "w2:p2", "ratio": 0.5}, None]


def test_the_panel_follows_the_focused_tab(out):
    plans = out["plans"]
    into_api = {"tab_id": "w1:t1", "target_pane_id": "w1:p1", "split": "right", "ratio": 0.683}
    assert plans["follow"] == {"self": "w1:pC", "move": into_api, "leave": None, "project": "w1:p1"}
    # Into another workspace too, beside that tab's top-right pane.
    assert plans["otherSpace"]["move"] == {"tab_id": "w2:t1", "target_pane_id": "w2:p2", "split": "right", "ratio": 0.5}
    assert plans["otherSpace"]["project"] == "w2:p1"
    # A zoomed tab keeps its zoom; the panel shows its project from where it is.
    assert plans["zoomed"] == {"self": "w1:pC", "move": None, "leave": None, "project": "w1:p1"}
    assert plans["stay"] == {"self": "w1:pC", "move": None, "leave": None, "project": "w1:p2"}
    # In the panel itself, it keeps showing the pane you came from.
    assert plans["inPanel"]["project"] == "w1:p2"
    # Herdr can renumber a moved pane; its terminal still finds it.
    assert plans["renumbered"]["self"] == "w2:p9"
    assert plans["gone"] == {"self": None, "move": None, "leave": None, "project": None}


def test_a_panel_left_alone_goes_where_you_work(out):
    plans = out["plans"]
    into_api = {"tab_id": "w1:t1", "target_pane_id": "w1:p1", "split": "right", "ratio": 0.683}
    assert plans["alone"] == {"self": "w1:pC", "move": None, "leave": into_api, "project": "w1:p1"}
    assert plans["onlyTab"] == {"self": "w1:pC", "move": None, "leave": None, "project": None}


def test_the_project_is_the_shells_folder_and_its_tab(out):
    assert out["places"] == [{"pane": "w1:p2", "cwd": "/code/docs/site", "tab": "docs", "space": "dev"}, None]


# What it draws


def test_the_panel_draws_the_run(out):
    run = out["text"]["run"]
    assert run["head"] == ["orbit                               v2.4.0", "main · 5835c62", ""]
    body = run["body"]
    assert body[:6] == [
        "! Needs you                  release 2.5.0",
        "Add rate limiting to the public API",
        "without breaking existing clients",
        "━" * 42,
        "1 of 5 integrated · 1 in flight",
        "7 of 12 sessions · 2 checks passed",
    ]
    # The question, with the whole command to answer it.
    assert body[body.index("Needs you 1") + 1 :][:5] == [
        "! Pick the default limit",
        "  Default limit per key: 60 or 120",
        "  requests a minute?",
        "  Recommended: 120.",
        '  continuity answer 9f3c2a1e ""',
    ]
    assert body[body.index("In flight 1") + 1 :][:2] == ["◐ Add a token bucket per API key", "  try 2 · 5m"]
    assert body[body.index("Blocked 1") + 1 :][:2] == [
        "✗ Load-test the gateway            2 tries",
        "  Checks failed: npm run loadtest exited 1",
    ]
    assert "○ Document the limits              after 2" in body
    assert "✓ Measure current request rates    5835c62" in body
    assert body[-1] == "11:37 Checking Return 429 with Retry-After"
    assert run["foot"] == ["dev › orbit api                     7s ago"]
    assert out["text"]["focused"] == ["j k scroll · r refresh · q close       now"]


def test_the_panel_says_why_there_is_no_run(out):
    text = out["text"]
    assert text["none"]["body"] == ["○ No Continuity run", "No goal in this checkout yet.", 'continuity start "<goal>"']
    assert text["notGit"]["head"][:2] == ["notes", "~/notes"]
    assert text["notGit"]["body"][0] == "Not a Git checkout"
    assert text["missing"]["body"][0] == "○ Continuity not found"
    assert "~/.local/bin." in " ".join(text["missing"]["body"])
    assert text["error"]["body"] == ["✗ Couldn't read Continuity", "continuity status took over 30", "seconds."]
    assert text["nothing"]["head"][0] == "Continuity"
    assert text["reading"]["body"] == ["Reading…"]
    assert text["reading"]["foot"][0].endswith("reading…")


def test_no_line_runs_past_the_panels_edge(out):
    # Lines are drawn after a one-cell margin, so they get two cells less than the pane.
    assert out["widest"] == [42, 28, 10]


def test_the_head_and_foot_stay_while_the_body_scrolls(out):
    top, bottom, tiny = out["frames"]
    assert top == {
        "rows": 16,
        "scroll": 0,
        "max": 18,
        "first": "orbit                               v2.4.0",
        "last": "dev › orbit api                        now",
        "more": "↓ 18 more",
    }
    assert bottom == {"scroll": 18, "above": "↑ 18 above"}
    assert tiny["rows"] == 4


def test_text_is_measured_in_terminal_cells(out):
    assert out["cells"] == [3, 4, 1, 5, 2]
    assert out["clip"] == ["hello w…", "short", "日本語…", ""]
    assert out["wrap"] == [
        ["the quick", "brown fox", "jumps over", "the lazy", "dog"],
        ["the quick", "brown fox…"],
        ["supercal", "ifragili", "stic"],
    ]


def test_colors_follow_herdrs_theme(out):
    themes = out["themes"]
    # Catppuccin Mocha, Herdr's default.
    assert themes["default"]["text"] == "38;2;205;214;244"
    assert themes["default"]["accent"] == "38;2;137;180;250"
    assert themes["terminal"]["accent"] == "36"
    # [theme.custom] and [ui] accent override the named theme.
    assert themes["custom"]["text"] == "38;2;236;239;244"
    assert themes["custom"]["accent"] == "38;2;255;0;0"
    assert themes["custom"]["red"] == "38;2;1;2;3"
    assert themes["uiAccent"]["accent"] == "35"
    # A theme the panel doesn't know falls back by its name: light ones to Latte.
    assert themes["light"]["text"] == "38;2;76;79;105"
    assert out["sgr"] == ["38;2;137;180;250", "38;2;255;0;0", "36", "91", "39", None]
    assert out["tables"] == {
        "": {"top": "1"},
        "theme": {"name": "x"},
        "keys.command[]": {"key": "prefix+c"},
        "theme.custom": {"accent": "#010203"},
    }
    assert out["ansi"] == "\x1b[0;1;32mok\x1b[0;39m x\x1b[0m"


# The manifest


def test_the_manifest_declares_the_panel_its_toggle_and_its_restart_hook():
    manifest = tomllib.loads((PLUGIN / "herdr-plugin.toml").read_text())
    assert manifest["id"] == "kevin.continuity"
    assert manifest["min_herdr_version"] == "0.9.1"
    assert manifest["platforms"] == ["linux", "macos"]
    launch = '"$HERDR_PLUGIN_ROOT/bin/continuity-pane"'
    [pane] = manifest["panes"]
    assert (pane["id"], pane["title"]) == ("panel", "Continuity")
    assert pane["command"] == ["/bin/sh", "-c", f"exec /bin/sh {launch} panel"]
    [action] = manifest["actions"]
    assert action["id"] == "toggle"
    assert action["command"] == ["/bin/sh", "-c", f"exec /bin/sh {launch} toggle"]
    [startup] = manifest["startup"]
    assert startup["command"] == ["/bin/sh", "-c", f"exec /bin/sh {launch} restore"]
    # Nothing runs on Herdr's events: in a session where it's closed, the plugin does nothing.
    assert "events" not in manifest


def test_the_launcher_finds_node_off_herdrs_path(tmp_path):
    if any(Path(d, "node").exists() for d in ("/usr/bin", "/bin")):
        pytest.skip("a node on the bare PATH would answer instead of the stand-in")
    volta = tmp_path / ".volta" / "bin"
    volta.mkdir(parents=True)
    (volta / "node").write_text('#!/bin/sh\necho "node $*"\n')
    (volta / "node").chmod(0o755)
    launcher = PLUGIN / "bin" / "continuity-pane"
    env = {"HOME": str(tmp_path), "PATH": "/usr/bin:/bin"}
    ran = subprocess.run(["/bin/sh", str(launcher), "toggle"], env=env, capture_output=True, text=True)
    assert ran.stdout.strip() == f"node {PLUGIN.resolve()}/pane.mjs toggle"


# Against Herdr's socket


class FakeHerdr:
    """Herdr's socket API, as much as the plugin uses: answers from `snapshot` and records every call."""

    def __init__(self, path: str, snapshot: dict):
        self.path = path
        self.snapshot = snapshot
        self.processes: dict[str, list] = {}
        self.calls: list[tuple[str, dict]] = []
        self.lock = threading.Lock()
        fake = self

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                for line in self.rfile:
                    request = json.loads(line)
                    reply = fake.answer(request["method"], request.get("params") or {})
                    try:
                        self.wfile.write((json.dumps({"id": request.get("id"), **reply}) + "\n").encode())
                    except OSError:
                        return

        socketserver.ThreadingUnixStreamServer.daemon_threads = True
        self.server = socketserver.ThreadingUnixStreamServer(path, Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def methods(self):
        with self.lock:
            return [method for method, _ in self.calls]

    def params(self, method):
        with self.lock:
            return [params for name, params in self.calls if name == method]

    def wait_for(self, check, timeout=10.0):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if check():
                return True
            time.sleep(0.05)
        return False

    def answer(self, method, params):
        with self.lock:
            self.calls.append((method, params))
            snap = self.snapshot
            if method == "session.snapshot":
                return {"result": {"type": "session_snapshot", "snapshot": snap}}
            if method == "pane.get":
                pane = next((p for p in snap["panes"] if p["pane_id"] == params.get("pane_id")), None)
                return {"result": {"pane": pane}} if pane else {"error": {"code": "pane_not_found", "message": "gone"}}
            if method == "tab.get":
                tab = next((t for t in snap["tabs"] if t["tab_id"] == params.get("tab_id")), None)
                return {"result": {"tab": tab}} if tab else {"error": {"code": "tab_not_found", "message": "gone"}}
            if method == "pane.process_info":
                procs = self.processes.get(params["pane_id"], [])
                return {"result": {"process_info": {"pane_id": params["pane_id"], "foreground_processes": procs}}}
            if method == "plugin.pane.open":
                return {"result": {"plugin_pane": {"pane": {"pane_id": "w1:p9"}}}}
            if method == "pane.move":
                return self.move(params)
            if method == "events.subscribe":
                return {"result": {"type": "subscription_started"}}
            return {"result": {}}

    def move(self, params):
        """Puts the pane beside the target, in the target's tab, as Herdr does."""
        snap = self.snapshot
        to = params["destination"]
        pane = next(p for p in snap["panes"] if p["pane_id"] == params["pane_id"])
        pane["tab_id"] = to["tab_id"]
        pane["workspace_id"] = to["tab_id"].split(":")[0]
        for layout in snap["layouts"]:
            layout["panes"] = [p for p in layout["panes"] if p["pane_id"] != pane["pane_id"]]
            if layout["tab_id"] == to["tab_id"]:
                layout["panes"].append(
                    {"pane_id": pane["pane_id"], "rect": {"x": 82, "y": 0, "width": 38, "height": 40}}
                )
        return {"result": {"move_result": {"changed": True, "pane": {"pane_id": pane["pane_id"]}}}}


def session(panes, focus_tab, focus_pane):
    """A Herdr 0.9 session: tabs and one-row layouts from the panes, the first pane of a tab on the left."""
    tabs, layouts = [], []
    for pane in panes:
        if pane["tab_id"] not in [t["tab_id"] for t in tabs]:
            tabs.append(
                {"tab_id": pane["tab_id"], "workspace_id": pane["tab_id"].split(":")[0], "label": pane.pop("tab")}
            )
            layouts.append({"tab_id": pane["tab_id"], "zoomed": False, "panes": []})
        else:
            pane.pop("tab", None)
        layout = next(layout for layout in layouts if layout["tab_id"] == pane["tab_id"])
        x = 82 * len(layout["panes"])
        layout["panes"].append({"pane_id": pane["pane_id"], "rect": {"x": x, "y": 0, "width": 120 - x, "height": 40}})
        pane.setdefault("terminal_id", f"term-{pane['pane_id']}")
        pane.setdefault("workspace_id", pane["tab_id"].split(":")[0])
    return {
        "focused_workspace_id": focus_tab.split(":")[0],
        "focused_tab_id": focus_tab,
        "focused_pane_id": focus_pane,
        "workspaces": [{"workspace_id": "w1", "label": "dev"}],
        "tabs": tabs,
        "panes": panes,
        "layouts": layouts,
    }


@pytest.fixture
def home():
    """A short folder for the socket (Unix socket paths are short), the plugin's state and a fake HOME."""
    folder = Path(tempfile.mkdtemp(prefix="hcp-", dir="/tmp" if Path("/tmp").is_dir() else None))
    yield folder
    shutil.rmtree(folder, ignore_errors=True)


@pytest.fixture
def herdr(home):
    fakes = []

    def start(snapshot):
        fake = FakeHerdr(str(home / "herdr.sock"), snapshot)
        fakes.append(fake)
        return fake

    yield start
    for fake in fakes:
        fake.close()


def plugin_env(home, **extra):
    config = home / "config"
    (config / "plugins" / "config" / "kevin.continuity").mkdir(parents=True, exist_ok=True)
    env = {
        "HOME": str(home),
        "PATH": f"{home / 'bin'}:/usr/bin:/bin",
        "HERDR_SOCKET_PATH": str(home / "herdr.sock"),
        "HERDR_PLUGIN_ID": "kevin.continuity",
        "HERDR_PLUGIN_STATE_DIR": str(home / "state"),
        "HERDR_PLUGIN_CONFIG_DIR": str(config / "plugins" / "config" / "kevin.continuity"),
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_NOSYSTEM": "1",
    }
    return {**env, **extra}


def state_file(home):
    digest = hashlib.sha256(str(home / "herdr.sock").encode()).hexdigest()[:12]
    return home / "state" / f"panel-{digest}.json"


def plugin(home, *args, **env):
    return subprocess.run(
        [NODE, str(PLUGIN / "pane.mjs"), *args], env=plugin_env(home, **env), capture_output=True, text=True, timeout=20
    )


WORK = [
    {"pane_id": "w1:p1", "tab_id": "w1:t1", "tab": "api", "cwd": "/code/api"},
    {"pane_id": "w1:p2", "tab_id": "w1:t2", "tab": "docs", "cwd": "/code/docs"},
]


@needs_node
def test_toggle_opens_the_panel_beside_the_focused_tab(home, herdr):
    fake = herdr(session([dict(p) for p in WORK], "w1:t1", "w1:p1"))
    ran = plugin(home, "toggle")
    assert ran.returncode == 0, ran.stderr
    assert fake.params("plugin.pane.open") == [
        {
            "plugin_id": "kevin.continuity",
            "entrypoint": "panel",
            "placement": "split",
            "direction": "right",
            "target_pane_id": "w1:p1",
            "focus": False,
        }
    ]
    # Herdr opens it at half the tab; it narrows to about a third.
    [resize] = fake.params("pane.resize")
    assert (resize["pane_id"], resize["direction"]) == ("w1:p9", "right")
    assert resize["amount"] == pytest.approx(0.183)


@needs_node
def test_toggle_closes_an_open_panel(home, herdr):
    fake = herdr(session([*[dict(p) for p in WORK], {"pane_id": "w1:pC", "tab_id": "w1:t1"}], "w1:t1", "w1:p1"))
    running = subprocess.Popen(["sleep", "30"])
    try:
        state_file(home).parent.mkdir(parents=True)
        state_file(home).write_text(json.dumps({"pid": running.pid, "pane": "w1:pC"}))
        ran = plugin(home, "toggle")
        assert ran.returncode == 0, ran.stderr
        assert running.wait(timeout=5) == -signal.SIGTERM
        assert "plugin.pane.open" not in fake.methods()
    finally:
        running.kill()


@needs_node
def test_toggle_opens_a_new_panel_when_the_old_one_is_gone(home, herdr):
    fake = herdr(session([dict(p) for p in WORK], "w1:t1", "w1:p1"))
    running = subprocess.Popen(["sleep", "30"])
    try:
        state_file(home).parent.mkdir(parents=True)
        # Its process lives on, but Herdr no longer has its pane.
        state_file(home).write_text(json.dumps({"pid": running.pid, "pane": "w1:pC"}))
        assert plugin(home, "toggle").returncode == 0
        assert running.poll() is None
        assert [p["target_pane_id"] for p in fake.params("plugin.pane.open")] == ["w1:p1"]
    finally:
        running.kill()


@needs_node
def test_a_panel_whose_tab_closed_opens_again_in_the_focused_tab(home, herdr):
    fake = herdr(session([dict(p) for p in WORK], "w1:t2", "w1:p2"))
    ran = plugin(home, "reopen", "w1:t9", "999999")
    assert ran.returncode == 0, ran.stderr
    assert fake.params("tab.get") == [{"tab_id": "w1:t9"}]
    assert [p["target_pane_id"] for p in fake.params("plugin.pane.open")] == ["w1:p2"]


@needs_node
def test_a_panel_you_closed_stays_closed(home, herdr):
    fake = herdr(session([dict(p) for p in WORK], "w1:t2", "w1:p2"))
    state_file(home).parent.mkdir(parents=True)
    state_file(home).write_text(json.dumps({"pid": 999999, "pane": "w1:pC"}))
    ran = plugin(home, "reopen", "w1:t1", "999999")
    assert ran.returncode == 0, ran.stderr
    assert "plugin.pane.open" not in fake.methods()
    assert not state_file(home).exists()


BASH = [{"pid": 7, "name": "bash", "argv": ["/bin/bash"], "cmdline": "/bin/bash"}]
PANEL = [{"pid": 8, "name": "node", "argv": ["node", "pane.mjs", "panel"], "cmdline": "node pane.mjs panel"}]


@needs_node
def test_after_a_restart_the_panel_replaces_the_shell_herdr_restored(home, herdr):
    root = str(PLUGIN.resolve())
    panes = [
        *[dict(p) for p in WORK],
        {"pane_id": "w1:p5", "tab_id": "w1:t1", "label": "Continuity", "cwd": root},
        # Labeled the same, but somewhere else: yours, not the plugin's.
        {"pane_id": "w1:p6", "tab_id": "w1:t2", "label": "Continuity", "cwd": "/code/docs"},
    ]
    fake = herdr(session(panes, "w1:t1", "w1:p1"))
    fake.processes = {"w1:p5": BASH, "w1:p6": BASH}
    ran = plugin(home, "restore")
    assert ran.returncode == 0, ran.stderr
    assert fake.params("pane.close") == [{"pane_id": "w1:p5"}]
    assert len(fake.params("plugin.pane.open")) == 1


@needs_node
def test_after_a_restart_a_running_panel_is_left_be(home, herdr):
    root = str(PLUGIN.resolve())
    panes = [*[dict(p) for p in WORK], {"pane_id": "w1:p5", "tab_id": "w1:t1", "label": "Continuity", "cwd": root}]
    fake = herdr(session(panes, "w1:t1", "w1:p1"))
    fake.processes = {"w1:p5": PANEL}
    assert plugin(home, "restore").returncode == 0
    assert "pane.close" not in fake.methods()
    assert "plugin.pane.open" not in fake.methods()


def test_outside_herdr_it_says_so():
    if not NODE:
        pytest.skip("needs node")
    env = {k: v for k, v in os.environ.items() if not k.startswith("HERDR_")}
    ran = subprocess.run([NODE, str(PLUGIN / "pane.mjs"), "toggle"], env=env, capture_output=True, text=True)
    assert ran.returncode == 2
    assert "HERDR_SOCKET_PATH" in ran.stderr


RUN = {
    "release": "2.5.0",
    "status": "running",
    "service": "online",
    "goal": "Add rate limiting",
    "tasks": [{"id": "t2", "title": "Add a token bucket per API key", "status": "working", "attempts": []}],
    "questions": [],
}
ESC = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")


def project(home):
    """A checkout with a package version, and a `continuity` that reports a run in it."""
    if not shutil.which("git"):
        pytest.skip("needs git")
    repo = home / "code" / "orbit"
    repo.mkdir(parents=True)
    (repo / "package.json").write_text(json.dumps({"name": "orbit", "version": "2.4.0"}))
    env = plugin_env(
        home, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t"
    )
    for args in (["init", "-q", "-b", "main"], ["add", "package.json"], ["commit", "-q", "-m", "start"]):
        subprocess.run(["git", *args], cwd=repo, env=env, check=True)
    bin_dir = home / "bin"
    bin_dir.mkdir()
    (bin_dir / "continuity").write_text(f"#!/bin/sh\necho '{json.dumps({'run': RUN})}'\n")
    (bin_dir / "continuity").chmod(0o755)
    return repo


@needs_node
def test_the_panel_follows_you_and_shows_the_project(home, herdr):
    repo = project(home)
    panes = [
        {"pane_id": "w1:p1", "tab_id": "w1:t1", "tab": "api", "cwd": str(repo)},
        {"pane_id": "w1:p2", "tab_id": "w1:t2", "tab": "docs", "cwd": "/code/docs"},
        {"pane_id": "w1:pC", "tab_id": "w1:t2", "label": "Continuity", "cwd": str(PLUGIN)},
    ]
    fake = herdr(session(panes, "w1:t1", "w1:p1"))
    env = plugin_env(home, HERDR_PANE_ID="w1:pC", HERDR_TAB_ID="w1:t2")
    panel = subprocess.Popen(
        [NODE, str(PLUGIN / "pane.mjs"), "panel"],
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    screen = bytearray()

    def read():
        for chunk in iter(lambda: panel.stdout.read1(65536), b""):
            screen.extend(chunk)

    reader = threading.Thread(target=read, daemon=True)
    reader.start()

    def drawn():
        return ESC.sub("", screen.decode("utf8", "replace"))

    try:
        assert fake.wait_for(lambda: "release 2.5.0" in drawn()), drawn()
        # It moved beside the pane you're in, without taking your focus.
        [move] = fake.params("pane.move")
        assert move["pane_id"] == "w1:pC"
        assert move["focus"] is False
        assert move["destination"] == {
            "type": "tab",
            "tab_id": "w1:t1",
            "target_pane_id": "w1:p1",
            "split": "right",
            "ratio": 0.683,
        }
        text = drawn()
        for expected in ("orbit", "v2.4.0", "main · ", "Running", "Add a token bucket per API key", "dev › api"):
            assert expected in text
        assert json.loads(state_file(home).read_text())["pane"] == "w1:pC"
        # q closes it: the pane goes, and so does its state.
        panel.stdin.write(b"q")
        panel.stdin.flush()
        assert panel.wait(timeout=10) == 0
        assert fake.params("plugin.pane.close") == [{"pane_id": "w1:pC"}]
        assert not state_file(home).exists()
        assert bytes(screen).endswith(b"\x1b[?7h\x1b[?25h\x1b[?1049l")
    finally:
        panel.kill()
        reader.join(timeout=5)
