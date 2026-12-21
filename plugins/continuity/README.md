# Continuity panel

A pane on the right of the tab you're in. It shows the project you're working in
and what its [Continuity](https://github.com/kevinmanase/continuity-releases) run
is doing: the project's version, the release the run is delivering, and the
run's tasks. Switch tabs or workspaces, or `cd` into another project, and it
follows you.

```text
orbit                               v2.4.0
main · 5835c62

◐ Running                    release 2.5.0
Add rate limiting to the public API
without breaking existing clients
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
1 of 4 integrated · 1 in flight
7 of 12 sessions · 2 checks passed

In flight 1
◐ Add a token bucket per API key
  try 2 · 5m

Blocked 1
✗ Load-test the gateway            2 tries
  Checks failed: npm run loadtest exited 1

Up next 1
○ Document the limits              after 2

Done 1
✓ Measure current request rates    5835c62

Activity
11:37 Checking Return 429 with Retry-After

dev › orbit api                     7s ago
```

When the run needs you, its questions come first, each with the
`continuity answer` command to reply. The panel uses the colors of your Herdr
theme.

This is a plugin for terminal Herdr, 0.9.1 or newer.

## Install

Install it on the machine where your panes run, the one running Herdr's server:

```sh
herdr plugin install kevinmanase/herdr-customizations/plugins/continuity --yes
```

Bind a key to open and close it in that machine's `~/.config/herdr/config.toml`:

```toml
[[keys.command]]
key = "prefix+shift+c"
type = "plugin_action"
command = "kevin.continuity.toggle"
description = "Continuity panel"
```

Run `herdr server reload-config`. With Herdr's default prefix, press `ctrl+b`
then `shift+c` to open the panel, and again to close it. From any pane,
`herdr plugin action invoke kevin.continuity.toggle` does the same.

It needs Node.js 18 or newer on that machine. It finds Node and Continuity on
your `PATH` or where they're usually installed, since Herdr may run plugins with
a shorter `PATH` than your shell's. Without Continuity it still shows the
project and its version.

### Over `herdr --remote`

When you attach to another machine with `herdr --remote`, the panel runs on
that machine, beside your panes there. Install the plugin and add the key on
that machine. Herdr runs no custom keys from your own config over a remote
attach, so attach with that machine's keys:

```sh
herdr --remote <machine> --remote-keybindings server
```

That swaps in all of the machine's keybindings for yours. Without the flag,
open the panel with `herdr plugin action invoke kevin.continuity.toggle` in one
of the machine's panes.

Herdr's own colors then come from your local config, but the panel reads the
theme from the machine it runs on. Set the same `[theme]` in both to match.

## What it does

- It moves into the tab you focus without taking your focus. It sits beside
  the tab's top-right pane and takes about a third of the width, 38 to 52
  columns. A zoomed tab stays zoomed, and the panel waits where it is.
- For the pane you're in, it reads:
  - the Git checkout;
  - the version in `package.json`, `pyproject.toml` or `Cargo.toml`, or else
    the latest tag;
  - `continuity status --json`, every 3 seconds while the run is moving and
    every 15 seconds otherwise.
- If you close its tab, it opens again in the tab you're on. If you close its
  pane, press `q` in it or use the key again, it stays closed. After a Herdr
  restart, an open panel comes back.
- Click it to scroll with `j` and `k`, `space` and `b`, or `g` and `G`. Press
  `r` to read the project again.
- It only does anything while it's open. In a Herdr session without the panel,
  it checks once at startup whether it has a panel to bring back.

Herdr doesn't sandbox plugins, so the panel runs as you. It only reads: it runs
`git` and `continuity status` and never changes your projects.
