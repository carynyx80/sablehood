// Intro bookkeeping in sessionStorage: first visit in a session plays the full intro; later visits get a
// 400 ms fade; "Replay intro" asks the landing page to play it again.
export const INTRO_SEEN_KEY = "intro:seen";
export const INTRO_REPLAY_KEY = "intro:replay";
export const INTRO_REPLAY_EVENT = "intro:replay";

function ss(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function introSeen(): boolean {
  return ss()?.getItem(INTRO_SEEN_KEY) === "1";
}
export function markIntroSeen(): void {
  ss()?.setItem(INTRO_SEEN_KEY, "1");
}
export function takeReplayRequest(): boolean {
  const s = ss();
  if (s?.getItem(INTRO_REPLAY_KEY) !== "1") return false;
  s.removeItem(INTRO_REPLAY_KEY);
  return true;
}
/** Returns true when the caller must navigate to "/" for the replay to happen. */
export function requestIntroReplay(pathname: string): boolean {
  if (pathname === "/") {
    window.dispatchEvent(new Event(INTRO_REPLAY_EVENT));
    return false;
  }
  ss()?.setItem(INTRO_REPLAY_KEY, "1");
  return true;
}
