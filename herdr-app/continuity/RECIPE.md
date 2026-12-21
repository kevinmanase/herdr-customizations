# Continuity

A panel on the right of the window for [Continuity](https://github.com/kevinmanase/continuity-releases) runs. It follows the pane you're in, on this computer or any machine you've added, and into terminal Herdr when a pane runs it: then it follows the tab you're on there. It shows that repository's name and version, its branch and commit, and what its Continuity run is doing: the goal, what needs you, the tasks in flight, blocked, up next and done, and the latest activity. Click a command to copy it.

![Continuity](preview.png)

## What you see

The panel is 340px wide by default, full height, on the layout's `chrome` background. It uses the app's UI font at 13px, and the terminal font (`settings().font_family`) for versions, commits and commands.

- **Header**, 16px side padding, 11px above and 10px below:
  - The repository's name at 14px semibold.
  - On the right, the version chip: 18px tall, 6px padding, 5px corners. It's `accent` text in the terminal font at 11px on `accent` at 12% (`1f`). Numbers read `v0.5.1`; a tag shows as it is. Hovering it shows the file the version came from.
  - A second line in the terminal font at 11.5px `dim`: `branch · commit · worktree <name>`, then the machine's name at 10px when it isn't this computer. Hovering it shows the folder, and the terminal Herdr tab when it follows one.
- **Body**: scrolls, with 8px side padding.
- **Run card**: 12px padding, 10px corners, `background` fill, 1px `border`.
  - First row: the run's status mark, its status word at 12px medium in its tone, and on the right `5 of 8 sessions` (or `18 sessions` without a limit) at 11.5px `dim`.
  - The goal at 13px, line height 1.4, cut at 220 characters. A longer goal shows in full on hover.
  - A 5px progress bar with 2px gaps and 3px corners, one segment per kind:
    - integrated: `done`;
    - accepted: `done` at 55%;
    - in flight: `working`;
    - blocked or asked: `ansi1`;
    - queued: `border`.
  - Below the bar, 11.5px `dim`: `1 of 7 integrated · 2 in flight · 3 checks passed`. "checks passed" is in `done`, "checks failed" in `ansi1`, "checks stale" in `dim`.
  - Continuity's `nextAction` sentence at 12px `muted`. When it names a command, the command follows as a copy row.
- **Needs you**, only when a question is open: a heading in `blocked`, then a card per question. Each card has 10px padding, 9px corners, `blocked` at 7% fill and a `blocked` border at 18%. It shows:
  - the task's title (11px `dim`);
  - the question (12.5px);
  - "Recommended: …" (11.5px `muted`);
  - a copy row with `continuity answer <id> ""`.
- **In flight, Blocked, Up next, Done**: headings like the app's agent list. Each heading is 26px tall with 8px padding and 7px corners, a label at 11.5px medium, the count in `dim`, and a 13px chevron on the right. Rows have 6px vertical and 8px side padding, 7px corners and a `hover` fill:
  - a 14px status mark;
  - the title at 13px (`muted` once done);
  - on the right at 11.5px `dim`: `try 2 · 7m` in flight, `after 2` up next, `3 tries` when blocked, or the 7-character commit in the terminal font when done.
  - A blocked task adds its reason on a second line, 21px in, at 11.5px `muted`. Hovering a task shows why it exists.
- **Follow-ups**: the run's queued follow-ups, each with an idle ring beside its first line.
- **Activity**: the last 8 log lines, newest first. Each has the time as `HH:MM` (terminal font, 11px `dim`, 34px wide, level with the first line) and the line at 12px `muted`. Run ids are dropped and commits shortened to 7 characters.
- **Footer**, 28px tall with 16px side padding and a 1px `border` line above, terminal font at 11px `dim`: `continuity 0.5.1`, and `read 2m ago` on the right when the last read is over 30 seconds old.
- **Copy rows**: 28px tall, 9px padding, 7px corners, `raised` fill with a 1px `border`. The command is in the terminal font at 11.5px, with "Copy" at 11px `dim` on the right ("Copied" in `done` for 1.5 seconds after a click). A row that opens a page or a settings section looks the same, with its label in the UI font at 12px and "Open" on the right.
- **Empty states** replace the body with a 13px medium title and a 12px `muted` sentence, plus a copy row when there's something to run:
  - "Nothing to follow", or with terminal Herdr, "Focus a tab in terminal Herdr";
  - "Terminal Herdr on <target>" when the machine it runs on isn't added yet, with a row that opens Settings › Machines;
  - "Reading terminal Herdr…", "Terminal Herdr isn't on <machine>" and "Couldn't ask terminal Herdr on <machine>";
  - "Not a repository";
  - "No Continuity run here", with Continuity's own sentence minus the command, and `continuity start "<goal>"`;
  - "Continuity isn't on <machine>", with a row that opens Continuity's latest release;
  - "Can't reach <machine>".

## How it behaves

- **Status marks**, drawn as the app's agent list draws them:
  - Working: `mods/workspace-chrome/spinner.svg` at 12px, spinning every 900ms. This covers planning, running and stopping runs, and claiming, working and checking tasks.
  - Done: a 7px `done` dot. This covers verified and delivered runs, and accepted and integrated tasks.
  - Idle: a 7px ring in `idle`. This covers waiting, paused, stopped and "verification incomplete" runs, and queued tasks.
  - Failed: a 7px `ansi1` dot, for blocked tasks.
  - Needs you: the app's pill, 18px tall with 5px corners, `blocked` text at 10.5px semibold on `blocked` at 15%. It reads "Needs you", or "!" on a task row.
- **Needs you**, in Herdr's `blocked` color, only when a person has to act:
  - an open question;
  - the session limit reached (status `waiting` with `used >= budget`);
  - the scheduler offline while a run is planning, running, waiting or stopping.
- **Following focus**: it shows the folder of the focused pane, and switching panes, tabs or spaces switches the panel. A pane on another machine is read on that machine.
- **Following terminal Herdr**: when the focused pane's program is terminal Herdr (`herdr`, `herdr --session <s>`, `herdr session attach <s>` or `herdr --remote <target> [--session <s>]`), the panel shows the folder of terminal Herdr's focused pane instead, read on the machine terminal Herdr runs on. Switching tabs in terminal Herdr switches the panel within 2 seconds. A `--remote` target is matched to an added machine by its ssh target, then its name, then by where `ssh -G` says both go.
- **Clicks**: a heading folds or unfolds its section. Done starts folded, and folds are remembered. A copy row copies its command.
- **Refresh**: Continuity is asked every 3 seconds while a run can change on its own, and every 15 seconds otherwise. Terminal Herdr is asked every 2 seconds while a pane shows it, and every 15 seconds after a failure. The branch, commit and version are read again every minute. Nothing is asked while the window isn't visible or the panel is hidden.

## Built from

- One mod, `mods/continuity/`:
  - `mod.json`: `place: "right"`, `size: 340`, an overlay of 380×620, and a palette entry "Continuity" that runs `mod.open {name: "continuity"}`.
  - `main.js`: the view.
  - `model.js`: pure functions for statuses, groups, progress, versions and commands, kept free of imports so Node can test them.
- `props().bare: true` drops the `chrome` background, for a layout that puts it in a stack such as the default layout's `panel-body`.
- **Where it reads, as the shipped Changes mod does:**
  - The active space from `spaces()`.
  - The focused pane from `focused()` and `panes()`.
  - The folder: the pane's `cwd`, else `focused().cwd`, else the space's `folder`.
  - The machine: the space's `machine`. For a focused layout terminal block, it's the `<machine>/` prefix of its address.
  - Terminal Herdr: `foreground.argv` of the focused terminal in `terminals()` (`focused().shown`, else `focused().terminal`).
  - The added machines for a `--remote` target: `hc(["machine", "ls", "--json"])`, at most every 15 seconds, and `ssh -G <target>` on this computer when the names differ. `ssh -G` prints ssh's settings and connects nowhere.
- **What it runs**, with `exec(..., { cwd, on: machine })`:
  - `git rev-parse --path-format=absolute --show-toplevel --git-common-dir HEAD --abbrev-ref HEAD`. If there's no commit yet, it runs again without `HEAD`.
  - `git ls-files -z` for `package.json`, `*/package.json`, `*/*/package.json`, `pyproject.toml` and `Cargo.toml`, and `readTextFile(path, { on })` on what it lists, at most 24 files.
  - `git describe --tags --abbrev=0`, only when no manifest has a version.
  - With terminal Herdr in the pane: `sh -c '<find herdr>' herdr --session <s> api snapshot` on its machine, without the `HERDR_*` variables a terminal Herdr pane passes down. The script tries `herdr` on the PATH, then `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. It reads `focused_pane_id`, that pane's `foreground_cwd` (else `cwd`), and its tab's `label`.
  - `sh -c '<find continuity>' continuity status --json` in the repository's root, and `continuity --version` once a minute per machine. The script tries `continuity` on the PATH, then `~/.npm-global/bin`, `~/.local/bin`, `~/.volta/bin`, `/opt/homebrew/bin` and `/usr/local/bin`.
- **Data**: `continuity status --json` prints `{ run }` or `{ ok: false, message }`. The run has:
  - `status`, `service`, `goal`, `budget`, `used`;
  - `tasks[]` with `id`, `title`, `status`, `why`, `reason`, `commit`, `dependsOn` and `attempts[]` (`started`, `failure`);
  - `questions[]` with `id`, `taskId`, `text`, `recommendation`, `answer`;
  - `queue[]`, `logs[]`, `proof` (`passed`, `checks[]`), `checks` and `nextAction`.
- **Other `herdr` functions**: `theme()`, `settings()`, `layout()`, `window()`, `props()`, `checking()`. It also uses `cx.timer.every(1000)` to see when to ask again, `cx.write_to_clipboard`, `cx.open_url`, and `run("app.settings", { section: "machines" })`.
- **Shipped art**: `mods/workspace-chrome/spinner.svg`, and `chevron-down.svg` and `chevron-right.svg` from the same folder.

## Watch out

- On a shipped layout (`main`, `terminals`, `win98`), Herdr doesn't dock a `place: "right"` mod. There, open it from the palette ("Continuity"), or clone the layout first.
- Herdr docks a placed mod once, the first time it sees the folder, into the personal layouts there are then. For a personal layout added later, put `{ "type": "block", "content": { "mod": "continuity" }, "size": { "px": 340 } }` at the right end of its root row with `layout.set`.
- Terminal Herdr on a server is followed only once the server is one of the app's machines: install herdr-core there (`curl -fsSL https://releases.herdr.dev/core/install.sh | sh`), then add it in Settings › Machines. Until then the panel says so.
- The panel recognizes terminal Herdr by the pane's foreground program. `ssh server` followed by `herdr` shows `ssh`, so use `herdr --remote server` in the pane.
- Terminal Herdr has one focus per session. With another client attached, such as a phone, the panel follows whichever focused a pane last.
- A remote machine's non-interactive PATH often misses npm's global folder, which is why the status command goes through the small `sh` script.
- `continuity status` works out where the checkout stands, so it isn't free (a few hundred milliseconds). Ask only for the shown folder, and only every 3 or 15 seconds.
- Answers that arrive after you've moved to another folder are dropped. Each folder gets a fresh context, so a slow machine can't overwrite a newer one.
- Statuses change between Continuity versions:
  - 0.5 reports attempts as a list, 0.3 as a count; both are handled.
  - An unknown status shows as its own word with an idle mark.
  - 0.5 replaces a log line with `[redacted]` when it might hold private text, and the panel skips those lines.
- `continuity answer <id> ""` is copied with empty quotes: you write the answer.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/continuity` passes.
- On a personal layout, the panel docks on the right at 340px. On a shipped layout, the palette's "Continuity" opens it.
- Focusing a terminal in a repository with a Continuity run shows its name, version chip, branch and commit, and the run card with the goal and progress bar. A terminal in a folder without a run shows "No Continuity run here" and `continuity start "<goal>"`.
- Focusing a pane in a space on another machine shows that machine's repository, with the machine's name beside the commit.
- In a pane running `herdr --remote <server>`, with the server added as a machine, switching terminal Herdr tabs switches the panel within 2 seconds, with the machine's name beside the commit. With the server not added, the panel shows "Terminal Herdr on <server>", and its row opens Settings › Machines.
- An open question shows under "Needs you", with the "Needs you" pill in the run card. Clicking its copy row puts `continuity answer <id> ""` on the clipboard.
- Clicking "Done" unfolds the finished tasks with their commits, and the choice survives a restart.
- While a task is working, its spinner turns and its time updates within a minute.
