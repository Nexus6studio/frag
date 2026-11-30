// Which arena the page boots. The atrium is the default. `?level=yard` selects
// the Coolant Yard. Anything else, including a missing param, stays the atrium.

export type LevelId = "atrium" | "yard";

export function levelId(search: string): LevelId {
  const value = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).get("level");
  return value === "yard" ? "yard" : "atrium";
}
