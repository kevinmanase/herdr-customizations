"""The Herdr app's Continuity panel: the helper that reads a machine, and the mod's pure logic."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / "herdr-app/continuity-panel"
MODEL_CASES = Path(__file__).resolve().parent / "fixtures/continuity-model-cases.mjs"
FAKE_HERDR = Path(__file__).resolve().parent / "fake_herdr.py"

FAKE_CONTINUITY = """#!/usr/bin/env python3
import json, os, sys
home = os.environ["HOME"]
with open(os.path.join(home, "continuity-calls.jsonl"), "a") as log:
    log.write(json.dumps({"args": sys.argv[1:], "cwd": os.getcwd(),
                          "session": os.environ.get("CONTINUITY_SESSION_ID")}) + "\\n")
answer = json.load(open(os.path.join(home, "continuity-answer.json")))
sys.stdout.write(answer.get("stdout", ""))
sys.stderr.write(answer.get("stderr", ""))
sys.exit(answer.get("code", 0))
"""


def git(cwd, *args):
    subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True)


def a_run(**changes):
    run = {
        "id": "run-1",
        "projectId": "proj-main",
        "branch": "main",
        "head": "a" * 40,
        "goal": "Make the login page fast",
        "status": "running",
        "service": "online",
        "capacity": 2,
        "budget": 6,
        "used": 2,
        "queue": [{"id": "f1", "text": "Then the signup page", "head": "b" * 40}],
        "tasks": [
            {
                "id": "t1",
                "lane": "l1",
                "title": "Cache the session lookup",
                "status": "working",
                "dependsOn": [],
                "attempts": [
                    {"id": "a1", "workRun": "w1", "started": 1000, "failure": "timed out"},
                    {"id": "a2", "workRun": "w2", "started": 2000},
                ],
            },
            {
                "id": "t2",
                "lane": "l1",
                "title": "Inline the CSS",
                "status": "integrated",
                "commit": "c" * 40,
                "dependsOn": [],
                "attempts": [{"id": "a3", "workRun": "w3", "started": 500}],
            },
        ],
        "questions": [{"id": "q1", "taskId": "t1", "text": "Keep the old cookie?", "recommendation": "Yes"}],
        "logs": [f"2026-12-19T01:{i:02d}:00.000Z line {i}" for i in range(20)],
        "proof": {"head": "a" * 40, "checks": ["npm test", "npm run lint"], "passed": True},
        "report": "Outcome review at " + "a" * 40,
    }
    return {**run, **changes}


@pytest.fixture
def machine(tmp_path):
    """A home with terminal Herdr (fake), the continuity CLI (fake, 9.9.9 from its package) and a Git checkout."""
    bin_dir = tmp_path / ".local/bin"
    bin_dir.mkdir(parents=True)
    (bin_dir / "herdr").symlink_to(FAKE_HERDR)
    package = tmp_path / ".npm-global/lib/node_modules/@ligence/continuity"
    (package / "bin").mkdir(parents=True)
    (package / "package.json").write_text(json.dumps({"name": "@ligence/continuity", "version": "9.9.9"}))
    cli = package / "bin/continuity"
    cli.write_text(FAKE_CONTINUITY)
    cli.chmod(0o755)
    (tmp_path / ".npm-global/bin").mkdir()
    (tmp_path / ".npm-global/bin/continuity").symlink_to(cli)

    project = tmp_path / "proj"
    (project / "src").mkdir(parents=True)
    (project / "package.json").write_text(json.dumps({"name": "proj", "version": "1.4.0"}))
    git(project, "init", "-q", "-b", "main")
    git(project, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "start")

    state = tmp_path / "herdr-state.json"
    snapshot = {
        "focused_pane_id": "w1:p2",
        "panes": [
            {"pane_id": "w1:p1", "tab_id": "w1:t1", "workspace_id": "w1", "cwd": str(tmp_path)},
            {
                "pane_id": "w1:p2",
                "tab_id": "w1:t2",
                "workspace_id": "w1",
                "cwd": str(tmp_path),
                "foreground_cwd": str(project / "src"),
                "agent": "claude",
            },
        ],
        "tabs": [{"tab_id": "w1:t1", "label": "notes"}, {"tab_id": "w1:t2", "label": "⏳ fix login"}],
        "workspaces": [{"workspace_id": "w1", "label": "work"}],
        "version": "0.9.1",
    }
    state.write_text(json.dumps({"tabs": {}, "panes": [], "snapshot": snapshot}))

    class Machine:
        home = tmp_path
        proj = project
        env = {
            "HOME": str(tmp_path),
            "PATH": f"{Path(sys.executable).parent}:/usr/bin:/bin",
            "FAKE_HERDR_STATE": str(state),
            "XDG_CACHE_HOME": str(tmp_path / "cache"),
            "CONTINUITY_DATA_DIR": str(tmp_path / "data"),
            "CONTINUITY_SESSION_ID": "agent-session",
            "HERDR_SOCKET_PATH": "/nowhere/herdr.sock",
        }

        def answer(self, run=None, message=None, stdout=None, code=0, stderr=""):
            if stdout is None:
                stdout = json.dumps({"run": run} if run is not None else {"ok": False, "message": message}) + "\n"
            (tmp_path / "continuity-answer.json").write_text(
                json.dumps({"stdout": stdout, "code": code, "stderr": stderr})
            )

        def show(self, *args):
            done = subprocess.run(
                [sys.executable, str(HELPER), *args], env=self.env, capture_output=True, text=True, timeout=60
            )
            assert done.returncode == 0, done.stderr
            return json.loads(done.stdout)

        @property
        def herdr(self):
            return json.loads(state.read_text())

        def set_snapshot(self, **changes):
            saved = self.herdr
            saved["snapshot"] = {**saved["snapshot"], **changes}
            state.write_text(json.dumps(saved))

        @property
        def continuity_calls(self):
            log = tmp_path / "continuity-calls.jsonl"
            return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    return Machine()


def test_follows_terminal_herdrs_focused_pane(machine):
    machine.answer(run=a_run())
    shown = machine.show()
    assert shown["state"] == "ok"
    assert shown["focus"] == {
        "session": "default",
        "workspace": "work",
        "tab": "⏳ fix login",
        "agent": "claude",
        "cwd": str(machine.proj / "src"),
        "herdr": "0.9.1",
    }
    head = subprocess.run(["git", "-C", str(machine.proj), "rev-parse", "HEAD"], capture_output=True, text=True)
    assert shown["checkout"] == {
        "root": str(machine.proj),
        "name": "proj",
        "worktree": None,
        "branch": "main",
        "head": head.stdout.strip(),
        "version": "1.4.0",
        "versionFrom": "package.json",
    }
    assert shown["continuity"] == {"version": "9.9.9"}
    assert machine.herdr["calls"] == [["--session", "default", "api", "snapshot"]]
    assert machine.continuity_calls == [{"args": ["status", "--json"], "cwd": str(machine.proj), "session": None}]


def test_the_run_is_trimmed_to_what_the_panel_draws(machine):
    machine.answer(run=a_run())
    run = machine.show()["run"]
    assert "report" not in run
    assert run["proof"] == {"passed": True, "failure": None, "checks": 2}
    assert run["logs"] == [f"2026-12-19T01:{i:02d}:00.000Z line {i}" for i in range(8, 20)]
    assert run["tasks"][0] == {
        "id": "t1",
        "title": "Cache the session lookup",
        "status": "working",
        "reason": None,
        "commit": None,
        "dependsOn": [],
        "attempts": 2,
        "started": 2000,
        "failure": None,
    }
    assert run["queue"] == [{"id": "f1", "text": "Then the signup page"}]
    assert run["questions"] == [
        {"id": "q1", "taskId": "t1", "text": "Keep the old cookie?", "recommendation": "Yes", "answer": None}
    ]


def test_follows_a_named_session_and_refuses_odd_names(machine):
    machine.answer(run=a_run())
    machine.show("--session", "work")
    assert machine.herdr["calls"][-1] == ["--session", "work", "api", "snapshot"]
    done = subprocess.run([sys.executable, str(HELPER), "--session", "a;b"], env=machine.env, capture_output=True)
    assert done.returncode == 2


def test_says_what_it_found_when_there_is_no_run(machine):
    machine.answer(message="No local project. Run continuity start with a goal.")
    assert machine.show()["state"] == "no-project"
    machine.answer(message="No project run. Use continuity start.")
    assert machine.show("--fresh")["state"] == "no-run"
    machine.answer(message="The repository marker does not match a registered local project. Refusing to rebind.")
    shown = machine.show("--fresh")
    assert shown["state"] == "error"
    assert shown["message"].startswith("The repository marker")
    machine.answer(stdout="", code=1, stderr="TypeError: boom\n    at x\nnode crashed\n")
    assert machine.show("--fresh")["message"] == "node crashed"


def test_says_what_it_found_without_a_project(machine, tmp_path):
    machine.answer(run=a_run())
    plain = tmp_path / "plain"
    plain.mkdir()
    assert machine.show("--cwd", str(plain))["state"] == "not-git"
    assert machine.show("--cwd", str(tmp_path / "gone"))["state"] == "not-git"
    machine.set_snapshot(focused_pane_id=None)
    shown = machine.show()
    assert (shown["state"], shown["message"]) == ("no-focus", "No pane has focus in terminal Herdr.")
    (machine.home / ".npm-global/bin/continuity").unlink()
    assert machine.show("--cwd", str(machine.proj))["state"] == "no-continuity"
    (machine.home / ".local/bin/herdr").unlink()
    assert machine.show()["message"] == "Terminal Herdr isn't installed here."


def test_reuses_continuitys_answer_until_the_run_store_changes(machine):
    machine.answer(run=a_run())
    machine.show()
    machine.show()
    assert len(machine.continuity_calls) == 1
    store = machine.home / "data/project-runs/runs.sqlite"
    store.parent.mkdir(parents=True)
    store.write_text("changed")
    machine.show()
    assert len(machine.continuity_calls) == 2
    machine.show("--fresh")
    assert len(machine.continuity_calls) == 3


def test_names_a_linked_worktree_after_its_repository(machine, tmp_path):
    machine.answer(run=a_run())
    git(machine.proj, "worktree", "add", "-q", "-b", "feature", str(tmp_path / "proj-feature"))
    checkout = machine.show("--cwd", str(tmp_path / "proj-feature"))["checkout"]
    assert (checkout["name"], checkout["worktree"], checkout["branch"]) == ("proj", "proj-feature", "feature")


@pytest.mark.parametrize(
    ("files", "expected"),
    [
        ({"package.json": {"version": "1.0.0"}}, ("1.0.0", "package.json")),
        (
            {
                "package.json": {"version": "0.1.0", "private": True},
                "packages/cli/package.json": {"version": "2.3.4"},
                "packages/site/package.json": {"version": "9.0.0", "private": True},
            },
            ("2.3.4", "packages/cli/package.json"),
        ),
        (
            {
                "package.json": {"private": True, "workspaces": ["apps/*"]},
                "apps/a/package.json": {"version": "1.0.0"},
                "apps/proj/package.json": {"name": "@x/proj", "version": "3.0.0"},
            },
            ("3.0.0", "apps/proj/package.json"),
        ),
        (
            {"pyproject.toml": '[build-system]\nversion = "no"\n[project]\nname = "p"\nversion = "0.5.1"\n'},
            ("0.5.1", "pyproject.toml"),
        ),
        ({"pyproject.toml": '[tool.poetry]\nversion = "1.2.3"\n'}, ("1.2.3", "pyproject.toml")),
        ({"Cargo.toml": '[package]\nname = "c"\nversion = "0.9.0"\n'}, ("0.9.0", "Cargo.toml")),
        ({"package.json": {"version": "0.1.0", "private": True}}, ("0.1.0", "package.json (private)")),
        ({}, ("v7.0.0", "Git tag")),
    ],
)
def test_finds_the_checkouts_version(machine, tmp_path, files, expected):
    machine.answer(run=a_run())
    repo = tmp_path / "proj"
    shutil.rmtree(repo)
    repo.mkdir()
    for name, content in files.items():
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        (repo / name).write_text(content if isinstance(content, str) else json.dumps(content))
    git(repo, "init", "-q", "-b", "main")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "start")
    git(repo, "tag", "v7.0.0")
    checkout = machine.show("--cwd", str(repo))["checkout"]
    assert (checkout["version"], checkout["versionFrom"]) == expected


@pytest.fixture(scope="module")
def model():
    """What the mod's pure logic answers for the cases in fixtures/continuity-model-cases.mjs."""
    if shutil.which("node") is None:
        pytest.skip("needs node")
    done = subprocess.run(["node", str(MODEL_CASES)], capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def test_the_panel_follows_the_machine_a_terminal_attaches_to(model):
    out = model
    assert out["herdr"] == {"target": "me@box", "session": "work", "options": []}
    assert out["herdrEq"] == {"target": "box", "session": "default", "options": []}
    assert out["herdrLocal"] is None
    assert out["herdrBadSession"]["session"] == "default"
    assert out["sshDashes"] == {"target": "box", "session": "default", "options": ["-i", "key"]}
    assert out["sshOption"] is None
    assert out["sshBadTarget"] is None
    assert out["zsh"] is None
    assert out["followRemote"] == {"kind": "remote", "target": "box", "session": "default", "options": []}
    assert out["followLocal"] == {"kind": "local", "cwd": "/Users/k/dev/app"}
    assert out["followSticky"] == {"kind": "local", "cwd": "/x"}
    assert out["followConfigured"] == {"kind": "remote", "target": "me@box", "session": "default", "options": []}
    assert out["followAlways"] == {"kind": "remote", "target": "me@box", "session": "w", "options": []}
    assert out["followMachine"] == {"kind": "machine", "machine": "mini"}
    assert out["config"] == {
        "remote": None,
        "session": "default",
        "follow": "auto",
        "command": "~/.local/bin/continuity-panel",
    }
    assert out["configBroken"] == out["config"]
    assert out["sshArgs"][-7:] == ["-p", "2222", "--", "me@box", "~/.local/bin/continuity-panel", "--session", "work"]
    assert out["answered"] == {"snap": {"kind": "continuity_panel", "state": "ok"}}
    assert out["unreachable"]["problem"]["title"] == "Can't reach box"
    assert out["unreachable"]["problem"]["hint"] == "ssh -o BatchMode=yes me@box true"
    assert out["missing"]["problem"]["title"] == "The panel's helper isn't on box"
    assert out["looks"] == [
        "Running/working",
        "Needs you/needs",
        "Session limit/needs",
        "Scheduler offline/needs",
        "Verified/done",
    ]
    assert out["groups"] == {
        "flight": ["t1:Working"],
        "blocked": ["t4:Needs you", "t5:Blocked"],
        "next": ["t2:Queued"],
        "done": ["t3:Integrated", "t6:Accepted"],
    }
    assert out["progress"] == {"total": 5, "integrated": 1, "accepted": 1, "flight": 1, "blocked": 1, "queued": 1}
    assert out["log"] == {"at": 1797644298771, "text": "Claiming Fix it at aaaaaaa"}
    assert out["ages"] == ["<1m", "5m", "3h", "2d", ""]
    assert out["tilde"] == ["~", "~/dev", "/opt", "~/dev/app", "~", "/srv/app"]


def test_ssh_keeps_only_options_that_reach_the_same_machine(model):
    assert model["kept"] == {
        "target": "box",
        "session": "default",
        "options": ["-p", "2222", "-o", "User=me", "-A", "-J", "jump"],
    }
    args = model["keptArgs"]
    assert args[:2] == ["-o", "BatchMode=yes"]
    assert "ControlPath=~/.ssh/continuity-panel-%C" in args
    assert args[-12:] == [
        "-p",
        "2222",
        "-o",
        "User=me",
        "-A",
        "-J",
        "jump",
        "--",
        "box",
        "bin/panel",
        "--session",
        "default",
    ]
