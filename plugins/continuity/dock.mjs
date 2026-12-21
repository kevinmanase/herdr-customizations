// Where the Continuity panel sits in terminal Herdr: on the right of the focused tab, wide enough to read
// and narrow enough to leave the work beside it room. Plans from a `session.snapshot`; no I/O, so Node
// can test it.

/** The panel takes about 30% of the pane it docks beside, between 38 and 52 cells. */
const SHARE = 0.3;
const MIN = 38;
const MAX = 52;

/**
 * The split for docking beside a pane `width` cells wide: the panel's width and the ratio `pane.move`
 * takes (the pane's share, as Herdr measures splits from their first child). The pane keeps at least
 * half.
 */
export function fit(width) {
  const w = Number(width) || 0;
  if (w <= 0) return { want: MIN, ratio: 0.5 };
  const want = Math.max(MIN, Math.min(MAX, Math.round(w * SHARE)));
  const ratio = Math.min(0.85, Math.max(0.5, (w - want) / w));
  return { want, ratio: Math.round(ratio * 1000) / 1000 };
}

/** The pane in a tab's layout the panel splits: the one on the right edge, the top one there. */
export function edgePane(layout, skip) {
  let best = null;
  for (const pane of layout?.panes ?? []) {
    const r = pane?.rect;
    if (!pane?.pane_id || pane.pane_id === skip || !r || !(r.width > 0)) continue;
    const right = r.x + r.width;
    if (!best || right > best.right || (right === best.right && r.y < best.y)) best = { id: pane.pane_id, width: r.width, right, y: r.y };
  }
  return best && { id: best.id, width: best.width };
}

/** Where `pane.move` puts the panel to dock it in a tab, or null when the tab has nothing to dock beside. */
export function dockIn(snap, tab, self) {
  const layout = (snap?.layouts ?? []).find((l) => l?.tab_id === tab);
  const edge = edgePane(layout, self);
  if (!edge) return null;
  return { tab_id: tab, target_pane_id: edge.id, split: "right", ratio: fit(edge.width).ratio };
}

/** The panel's own pane in a snapshot: found by its terminal, which survives moves that renumber the pane. */
export function findSelf(snap, me) {
  const panes = snap?.panes ?? [];
  return (me?.terminal && panes.find((p) => p?.terminal_id === me.terminal)) || panes.find((p) => p?.pane_id === me?.pane) || null;
}

/**
 * What the panel does with a snapshot. `me` is its pane and terminal; `seen` maps a tab to the last pane
 * you focused there; `recent` lists the tabs you focused, latest first.
 *
 * - `self`: the panel's pane now, or null when it isn't in the session.
 * - `move`: a `pane.move` destination when the panel should follow you into the focused tab. A zoomed
 *   tab is left alone, since a split would undo the zoom.
 * - `leave`: when the work in the panel's tab closed and left it alone there: a tab to move to, so the
 *   empty tab closes as it would have without the panel. `move` and `leave` never come together.
 * - `project`: the pane whose folder the panel shows: the focused one, or while you're in the panel,
 *   the last one you focused in its tab.
 */
export function plan(snap, me, seen = {}, recent = []) {
  const self = findSelf(snap, me);
  if (!self) return { self: null, move: null, leave: null, project: null };
  const panes = snap.panes ?? [];
  const tabs = new Set((snap.tabs ?? []).map((t) => t?.tab_id));
  const work = (tab) => panes.filter((p) => p?.tab_id === tab && p.pane_id !== self.pane_id);
  const zoomed = (tab) => Boolean((snap.layouts ?? []).find((l) => l?.tab_id === tab)?.zoomed);
  const focused = panes.find((p) => p?.pane_id === snap.focused_pane_id && p.pane_id !== self.pane_id) ?? null;

  let move = null;
  let leave = null;
  if (!work(self.tab_id).length) {
    const sameSpace = (snap.tabs ?? []).filter((t) => t?.workspace_id === self.workspace_id).map((t) => t.tab_id);
    const to = [snap.focused_tab_id, ...recent, ...sameSpace, ...tabs].find(
      (t) => t && t !== self.tab_id && tabs.has(t) && work(t).length && !zoomed(t),
    );
    leave = to ? dockIn(snap, to, self.pane_id) : null;
  } else if (snap.focused_tab_id && snap.focused_tab_id !== self.tab_id && work(snap.focused_tab_id).length && !zoomed(snap.focused_tab_id)) {
    move = dockIn(snap, snap.focused_tab_id, self.pane_id);
  }

  const home = (move ?? leave)?.tab_id ?? self.tab_id;
  const remembered = panes.find((p) => p?.pane_id === seen[home] && p.tab_id === home && p.pane_id !== self.pane_id);
  const fallback = panes.find((p) => p?.pane_id === edgePane((snap.layouts ?? []).find((l) => l?.tab_id === home), self.pane_id)?.id);
  const project = focused ?? remembered ?? fallback ?? work(home)[0] ?? null;
  return { self, move, leave, project };
}

/** Where the toggle opens the panel: beside the right-edge pane of the focused tab, at a 50/50 split first. */
export function openPlan(snap) {
  const tab = snap?.focused_tab_id;
  const layout = (snap?.layouts ?? []).find((l) => l?.tab_id === tab);
  const edge = edgePane(layout, null);
  return edge ? { target: edge.id, ratio: fit(edge.width).ratio } : null;
}

/** The folder, tab and space a pane is in, as the panel's footer names them. */
export function placeOf(snap, pane) {
  if (!pane) return null;
  const tab = (snap?.tabs ?? []).find((t) => t?.tab_id === pane.tab_id);
  const space = (snap?.workspaces ?? []).find((w) => w?.workspace_id === pane.workspace_id);
  return { pane: pane.pane_id, cwd: pane.foreground_cwd || pane.cwd || null, tab: tab?.label ?? null, space: space?.label ?? null };
}
