// Resume a paused run before a wait that needs the sim to keep stepping.
// A lost pointer lock pauses play, and a paused page never reaches death,
// movement, or a harness dt.

export async function readPlayState(page) {
  return page.evaluate(() => ({
    phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
    focus: document.hasFocus(),
    locked: document.pointerLockElement != null,
    visibility: document.visibilityState,
  }));
}

export function formatPlayState(state) {
  return JSON.stringify(state);
}

/** If play is paused, click Resume, then wait until the shell is playing. */
export async function ensurePlaying(page) {
  const before = await readPlayState(page);
  if (before.phase === "paused") {
    console.log(`ensurePlaying resume ${formatPlayState(before)}`);
    await page.locator("#pause-resume").click();
  }
  try {
    await page.waitForFunction(
      () => document.querySelector("#app-shell")?.getAttribute("data-phase") === "playing",
      null,
      { timeout: 8_000 },
    );
  } catch (error) {
    const state = await readPlayState(page).catch(() => before);
    console.log(`ensurePlaying timeout ${formatPlayState(state)}`);
    // The wait can expire while the shell is already playing, if the page
    // does not answer the poll in time. Playing is the condition this wait wants.
    if (state.phase === "playing") return state;
    throw error;
  }
  return readPlayState(page);
}
