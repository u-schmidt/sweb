/** navHistory — Sweb's app-wide back/forward history, like a browser's.
 *
 *  A station is a view plus the entry selected there (or the text open in the
 *  editor). `back` and `forward` hold the stations around the current one,
 *  nearest last; the current station itself is not stored but taken from the
 *  app when needed, so it always carries the latest selection: going back to
 *  the characters page lands on the character picked there last, not the
 *  first one (picking another entry in a list is no station of its own).
 *  Every jump (sidebar, link, opening a text) adds a station and drops the
 *  forward part, like following a link after going back in a browser. */

export interface NavEntry {
  view: string;
  entityId: string | null;
}

export interface NavHistory {
  back: NavEntry[];
  forward: NavEntry[];
}

export const EMPTY_HISTORY: NavHistory = { back: [], forward: [] };
export const MAX_STATIONS = 50;

export function sameEntry(a: NavEntry, b: NavEntry): boolean {
  return a.view === b.view && a.entityId === b.entityId;
}

// Leaving `current` for `target`: `current` becomes the nearest back station.
export function pushStation(history: NavHistory, current: NavEntry, target: NavEntry): NavHistory {
  if (sameEntry(current, target)) return history;
  const last = history.back[history.back.length - 1];
  const back = last && sameEntry(last, current) ? history.back : [...history.back, current];
  return { back: back.slice(-MAX_STATIONS), forward: [] };
}

// `steps` stations back (1 = the nearest); null when there aren't that many.
export function stepBack(history: NavHistory, current: NavEntry, steps = 1): { history: NavHistory; target: NavEntry } | null {
  const { back, forward } = history;
  if (steps < 1 || steps > back.length) return null;
  const target = back[back.length - steps];
  const passed = back.slice(back.length - steps + 1).reverse();
  return {
    target,
    history: { back: back.slice(0, back.length - steps), forward: [...forward, current, ...passed].slice(-MAX_STATIONS) },
  };
}

// The same, forward.
export function stepForward(history: NavHistory, current: NavEntry, steps = 1): { history: NavHistory; target: NavEntry } | null {
  const turned = stepBack({ back: history.forward, forward: history.back }, current, steps);
  return turned && { target: turned.target, history: { back: turned.history.forward, forward: turned.history.back } };
}
