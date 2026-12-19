# Continuity panel for the Herdr app

A column on the right of the [Herdr app](https://herdr.dev) that shows the
[Continuity](https://www.npmjs.com/package/@ligence/continuity) project in the
tab you're looking at. It comes inside Pete Petrash's
[Coordinator layout](https://github.com/petekp/coordinator/tree/main/herdr),
which the installer adds at the same time.

From the top:

- **Header:** whether the project's scheduler is online.
- **Project:** the repository's name and version (a chip; hover it for the
  file the version comes from), its branch and commit, and the tab and machine
  it was read from.
- **Goal:** the run's goal or follow-up, its status as a colored word, a
  progress bar (integrated, accepted, in flight, blocked, queued) and the
  sessions used against the run's limit. A verified run shows its checks.
- **Needs you:** open questions, each with its recommendation and the
  `continuity answer` command to copy.
- **In flight, Blocked, Up next, Done:** the run's tasks. A working task shows
  how long its attempt has run; a finished one shows its commit. Click a
  heading to fold it; Done starts folded.
- **Queued follow-ups** and the run's latest **Activity**.
- **Footer:** the Continuity and terminal Herdr versions it read.

Status is always a colored word, never color alone. Amber, Herdr's "needs you"
color, means a person has to act: a question, the session limit, or a
scheduler that has to be reconnected.

## What it follows

The panel follows the terminal that has the keyboard:

- A terminal running `herdr --remote <target>` or `ssh <target>`: the panel
  runs `~/.local/bin/continuity-panel` there over ssh, which reads terminal
  Herdr's focused tab on that machine. Switch tabs in terminal Herdr and the
  panel follows within two seconds.
- Any other terminal: the panel runs the same helper on this computer in that
  terminal's folder, if Continuity is installed here. If it isn't, or the
  folder isn't a project, the panel shows the machine named at install and
  says so.
- While a panel or the sidebar has the keyboard, it keeps what it showed.

`mods/continuity/config.json` holds the machine to fall back to. With
`"follow": "remote"`, the panel always shows that machine; use it when you run
terminal Herdr outside the app.

## Install

On the machine where Continuity runs, put the helper on the PATH ssh uses:

```sh
install -m 755 herdr-app/continuity-panel ~/.local/bin/continuity-panel
```

On the computer with the Herdr app, from a copy of this folder:

```sh
sh herdr-app/install.sh you@server
```

The ssh target is the one `herdr --remote` takes. The installer:

- downloads Coordinator from GitHub at the commit these files were read at;
- adds the Continuity column as the layout's last column and copies the
  Coordinator and Continuity mods, never over files that differ (`--replace`
  updates them after backing them up in `~/.config/herdr-app-backups/`);
- copies the helper to `~/.local/bin` for terminals on this computer;
- binds Cmd-K to Coordinator's agent jumper while that layout shows, unless
  your `keys.json` already uses Cmd-K there. An edited `keys.json` is yours to
  Herdr, so its new default shortcuts stop arriving;
- runs `herdr-app check` on all five mods and switches the window to
  Coordinator. Cmd-Shift-L switches back.

The command palette's "Toggle the Continuity panel" hides and shows the column.

The panel logs in with ssh's `BatchMode`, so the target has to accept your key
without a prompt. It keeps one connection open for ten minutes
(`~/.ssh/continuity-panel-*`) and asks every two seconds while the window is
visible and the column is shown.

## What runs

- `continuity-panel` (Python 3.9 or newer, standard library only) runs
  `herdr api snapshot`, `git rev-parse`, `git symbolic-ref`, `git describe`
  and `continuity status --json`. It reuses Continuity's answer for up to ten
  seconds while `~/.continuity/project-runs/runs.sqlite` is unchanged, caching
  it in `~/.cache/continuity-panel/`. It writes nothing else.
- The mod runs `/bin/sh` once when it starts, to see whether Continuity is
  installed on this computer. Then it runs `ssh` or the helper, and reads its
  own `config.json`.
- Coordinator's mods are described in
  [its recipe](https://github.com/petekp/coordinator/blob/main/herdr/RECIPE.md).
  Its top row checks GitHub once a day for a newer layout.

Nothing else leaves either machine.

## Remove it

Switch to another layout, delete `layouts/coordinator.json`, `coordinator.png`
and the five `mods/` folders from `~/.config/herdr-app`, and restore
`keys.json` from the backup folder.
