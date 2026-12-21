#!/bin/sh
# Installs Pete Petrash's Coordinator layout for the Herdr app, with a Continuity column on its
# right, on the computer the app runs on. Run it there:
#
#   sh install.sh <ssh-target>             first install
#   sh install.sh <ssh-target> --replace   update; keeps a backup of every file it replaces
#
# <ssh-target> is the machine whose terminal Herdr the panel follows, as `herdr --remote` takes it.
# Nothing is overwritten without --replace. HERDR_APP_HOME picks another app folder.
set -eu

COORDINATOR=f9dd58f1f362fdbf5c2520eb0b8c8cddfab4595b # petekp/coordinator, the commit these files were read at
HERE=$(CDPATH='' cd "$(dirname "$0")" && pwd -P)
APP=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
MODS="coordinator-agents coordinator-pane coordinator-spaces coordinator-topbar continuity"

say() { printf '%s\n' "$*"; }
die() { say "$*" >&2; exit 1; }

target=""
replace=false
for arg in "$@"; do
  case $arg in
    --replace) replace=true ;;
    -*) die "Unknown option $arg" ;;
    *) [ -z "$target" ] || die "One ssh target, please."; target=$arg ;;
  esac
done
[ -n "$target" ] || die "Usage: sh install.sh <ssh-target> [--replace]"
case $target in
  -* | *[!A-Za-z0-9._@%:+/-]*) die "That doesn't look like an ssh target: $target" ;;
esac
[ -d "$APP/layouts" ] || die "No Herdr app folder at $APP. Open the Herdr app once, then run this again."

if command -v osascript >/dev/null 2>&1; then json() { osascript -l JavaScript "$HERE/install-json.js" "$@"; }
elif command -v node >/dev/null 2>&1; then json() { node "$HERE/install-json.js" "$@"; }
else die "Needs osascript (macOS) or node to edit JSON."
fi

app=""
for candidate in "$(command -v herdr-app 2>/dev/null || true)" "$HOME/.local/bin/herdr-app" \
  "$HOME/Applications/Herdr.app/Contents/MacOS/Herdr" /Applications/Herdr.app/Contents/MacOS/Herdr; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then app=$candidate; break; fi
done

work=$(mktemp -d)
trap 'rm -rf "$work" "$APP/.continuity-install"' EXIT

say "Downloading Coordinator at ${COORDINATOR%"${COORDINATOR#???????}"} from GitHub"
curl -fsSL "https://codeload.github.com/petekp/coordinator/tar.gz/$COORDINATOR" | tar -xzf - -C "$work"
upstream="$work/coordinator-$COORDINATOR/herdr"
[ -f "$upstream/layouts/coordinator.json" ] || die "The download has no herdr/layouts/coordinator.json."

# Everything that would land, staged first, so a clash changes nothing.
staged="$work/staged"
mkdir -p "$staged/layouts" "$staged/mods"
json layout "$upstream/layouts/coordinator.json" "$HERE/continuity-column.json" "$staged/layouts/coordinator.json" >/dev/null
cp "$upstream/layouts/coordinator.png" "$staged/layouts/"
for mod in $MODS; do
  if [ "$mod" = continuity ]; then cp -R "$HERE/mods/continuity" "$staged/mods/"
  else cp -R "$upstream/mods/$mod" "$staged/mods/"
  fi
done
printf '{\n  "remote": "%s",\n  "follow": "auto"\n}\n' "$target" >"$staged/mods/continuity/config.json"

clashes=""
for path in layouts/coordinator.json layouts/coordinator.png $(for mod in $MODS; do printf 'mods/%s ' "$mod"; done); do
  [ -e "$APP/$path" ] || continue
  diff -r -q "$staged/$path" "$APP/$path" >/dev/null 2>&1 && continue
  clashes="$clashes $path"
done
if [ -n "$clashes" ] && [ "$replace" = false ]; then
  say "These already exist in $APP and differ:"
  for path in $clashes; do say "  $path"; done
  die "Nothing was changed. Run again with --replace to update them; the old ones are backed up first."
fi

backup="$HOME/.config/herdr-app-backups/continuity-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$backup/layouts" "$backup/mods"
for path in layouts/coordinator.json layouts/coordinator.png keys.json $(for mod in $MODS; do printf 'mods/%s ' "$mod"; done); do
  if [ -e "$APP/$path" ]; then cp -R "$APP/$path" "$backup/$path"; fi
done

cp "$staged/layouts/coordinator.png" "$APP/layouts/coordinator.png"
# Herdr reloads a mod when its files change, so each folder is copied beside mods/ and swapped in whole.
incoming="$APP/.continuity-install"
rm -rf "$incoming"
mkdir -p "$APP/mods"
cp -R "$staged/mods" "$incoming"
for mod in $MODS; do
  rm -rf "$APP/mods/$mod"
  mv "$incoming/$mod" "$APP/mods/$mod"
done
rm -rf "$incoming"
cp "$staged/layouts/coordinator.json" "$APP/layouts/coordinator.json"
say "Installed layouts/coordinator.json and mods/{coordinator-agents,coordinator-pane,coordinator-spaces,coordinator-topbar,continuity}"

# For tabs on this computer, the panel runs the same helper here.
mkdir -p "$HOME/.local/bin"
cp "$HERE/continuity-panel" "$HOME/.local/bin/continuity-panel"
chmod 755 "$HOME/.local/bin/continuity-panel"
say "Installed ~/.local/bin/continuity-panel"

if [ ! -f "$APP/keys.json" ]; then
  say "No keys.json in $APP yet, so Cmd-K isn't bound. Run this again after the app has started once."
else
  case $(json key "$APP/keys.json" layout:coordinator cmd-k mod.open:coordinator-agents) in
    added) say "Bound Cmd-K to the agent jumper while Coordinator shows. Herdr now treats keys.json as yours: new default shortcuts stop arriving." ;;
    present) say "Cmd-K already opens the agent jumper in Coordinator." ;;
    taken*) say "Left Cmd-K alone: your keys.json already binds it in layout:coordinator." ;;
    *) say "Couldn't add Cmd-K (above). To add it by hand, put \"cmd-k\": \"mod.open:coordinator-agents\" in a \"layout:coordinator\" section of keys.json." ;;
  esac
fi

if [ -z "$app" ]; then
  say "Couldn't find herdr-app, so the mods weren't checked. Check them with: herdr-app check $APP/mods/<name>"
else
  for mod in $MODS; do
    out=$("$app" check "$APP/mods/$mod" 2>&1) || die "$out
herdr-app check failed for mods/$mod. Your old files are in $backup."
  done
  say "herdr-app check passed for all five mods."
  if "$app" do layout.switch --name coordinator >/dev/null 2>&1; then say "Switched the window to Coordinator. Cmd-Shift-L switches back."
  else say "Open the Herdr app and switch with Cmd-Shift-L, or: herdr-app do layout.switch --name coordinator"
  fi
fi
say "Backup: $backup"
say "The panel reaches $target over ssh without a prompt. To try that: ssh -o BatchMode=yes $target '~/.local/bin/continuity-panel'"
