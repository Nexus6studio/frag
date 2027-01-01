// In-memory frag tally for the current run. Counters stay here until the run
// ends, so a reload mid-run cannot add the same frag twice. A restart clears
// the tally. Weekly rounds keep it until the gauntlet ends.

export type FragSource = "carbine" | "burst" | "scatter" | "other";
export type FragEnemy = "wisp" | "hound" | "rusher";

export interface RunTally {
  carbine: number;
  scatter: number;
  burst: number;
  knockbacks: number;
  wisp: number;
  hound: number;
  rusher: number;
}

const EMPTY: RunTally = {
  carbine: 0,
  scatter: 0,
  burst: 0,
  knockbacks: 0,
  wisp: 0,
  hound: 0,
  rusher: 0,
};

let source: FragSource = "other";
let tally: RunTally = { ...EMPTY };

export function setFragSource(next: FragSource): void {
  source = next;
}

export function fragSource(): FragSource {
  return source;
}

export function resetRunTally(): void {
  source = "other";
  tally = { ...EMPTY };
}

export function snapshotRunTally(): RunTally {
  return { ...tally };
}

export function noteKill(enemy: FragEnemy): void {
  tally[enemy] += 1;
  if (source === "scatter") tally.scatter += 1;
  else if (source === "burst") {
    tally.burst += 1;
    tally.carbine += 1;
  } else if (source === "carbine") tally.carbine += 1;
}

export function noteKnockback(): void {
  tally.knockbacks += 1;
}
