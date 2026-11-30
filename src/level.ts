// Which arena the page boots. The atrium is the default. `?level=yard` selects
// the Coolant Yard. Anything else, including a missing param, stays the atrium.

export type LevelId = "atrium" | "yard";

export function levelId(search: string): LevelId {
  try {
    const value = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).get("level");
    return value === "yard" ? "yard" : "atrium";
  } catch {
    return "atrium";
  }
}

export interface LevelLocation {
  search: string;
  pathname: string;
  assign(url: string): void;
}

/**
 * The address the level control navigates to. Yard sets `level=yard`.
 * Atrium removes the param so a later load with no param stays the default.
 * Other params are kept. Nothing is stored: a URL param is the whole choice,
 * so an explicit `?level=` wins over the menu default.
 */
export function levelUrl(search: string, pathname: string, next: LevelId): string {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  } catch {
    params = new URLSearchParams();
  }
  if (next === "yard") params.set("level", "yard");
  else params.delete("level");
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}`;
}

/** Navigate only when the loaded level differs. The current URL already won. */
export function applyLevelChoice(next: LevelId, location: LevelLocation): void {
  if (levelId(location.search) === next) return;
  location.assign(levelUrl(location.search, location.pathname, next));
}
