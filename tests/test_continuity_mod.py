"""The Continuity mod's pure logic (herdr-app/continuity/mods/continuity/model.js), run with Node."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

CASES = Path(__file__).parent / "fixtures" / "continuity-mod-cases.mjs"


@pytest.fixture(scope="module")
def out():
    node = shutil.which("node")
    if not node:
        pytest.skip("needs node")
    result = subprocess.run([node, str(CASES)], capture_output=True, text=True, check=True)
    return json.loads(result.stdout)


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
    # Attempts come as a list (Continuity 0.5) or a count (0.3).
    assert out["working"] == {"count": 2, "started": 9, "failure": None}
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
    run, none, garbage = out["status"]
    assert run == {"run": {"id": "r", "status": "running"}}
    assert none == {"none": "No local project. Run continuity start with a goal."}
    assert garbage is None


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


def test_a_pane_running_terminal_herdr_is_followed_into_it(out):
    assert out["herdrClients"] == [
        {"remote": None, "session": "default"},
        {"remote": "box", "session": "work"},
        {"remote": "me@10.0.0.7:2222", "session": "default"},
        {"remote": None, "session": "cty-1"},
        {"remote": "box", "session": "default"},
        None,
        None,
        None,
        None,
        None,
    ]
    assert out["focus"] == [
        {"cwd": "/b/sub", "tab": "fix login", "space": "dev"},
        {"cwd": None, "tab": None, "space": None},
        None,
    ]


def test_a_remote_target_finds_its_machine_however_it_is_spelled(out):
    assert out["ssh"] == ["me@203.0.113.7:22", "me@box.example:22", None]
    # By target, by name, then by where ssh goes; never a short-lived machine.
    assert out["machines"] == ["box", "box", "box", None, None]
    assert out["sshTargets"] == ["box", "me@10.0.0.9"]


def test_the_herdr_launcher_runs_herdr_without_the_panes_variables(out, tmp_path):
    if any(Path(p, "herdr").exists() for p in ("/usr/bin", "/bin", "/usr/local/bin", "/opt/homebrew/bin")):
        pytest.skip("a herdr installed system-wide would answer instead of the stand-in")
    bin_dir = tmp_path / ".local" / "bin"
    bin_dir.mkdir(parents=True)
    fake = bin_dir / "herdr"
    fake.write_text('#!/bin/sh\necho "args: $*"\nenv | grep "^HERDR_" || echo "no HERDR_ variables"\n')
    fake.chmod(0o755)
    env = {"HOME": str(tmp_path), "PATH": "/usr/bin:/bin", "HERDR_ENV": "1", "HERDR_SOCKET_PATH": "/x/herdr.sock"}
    launcher = out["herdrLauncher"]
    ran = subprocess.run(
        ["sh", *launcher, "--session", "default", "api", "snapshot"], env=env, capture_output=True, text=True
    )
    assert ran.stdout.splitlines() == ["args: --session default api snapshot", "no HERDR_ variables"]
    fake.unlink()
    missing = subprocess.run(["sh", *launcher, "api", "snapshot"], env=env, capture_output=True, text=True)
    assert (missing.returncode, missing.stderr.strip()) == (127, "herdr: not found")
