/**
 * «شاشة البداية»: which of the two workspace pages the panel opens on. Kept on this device, like the
 * folded menu: it is a habit of the screen in front of you, not a setting of the business.
 */
export type StartScreen = "today" | "performance";

const KEY = "platform.start";
const OPENED = "platform.opened";
const PERFORMANCE = "/admin/performance";
/** Where signing in lands everyone; it hands a Super Admin on to /admin. */
const SIGNED_IN = "/dashboard";

export function readStartScreen(): StartScreen {
  try {
    return localStorage.getItem(KEY) === "performance" ? "performance" : "today";
  } catch {
    return "today";
  }
}

export function saveStartScreen(screen: StartScreen): void {
  try {
    localStorage.setItem(KEY, screen);
  } catch {
    // unavailable storage: the panel keeps opening on today's work
  }
}

/** Once per visit (a new tab, or signing in), on the panel's bare address only: a reload or a link always opens what it says. */
export function applyStartScreen(pathname: string, go: (href: string) => void): void {
  try {
    if (pathname === SIGNED_IN) {
      sessionStorage.removeItem(OPENED);
      return;
    }
    if (sessionStorage.getItem(OPENED) !== null) return;
    sessionStorage.setItem(OPENED, "1");
  } catch {
    return;
  }
  if (pathname === "/admin" && readStartScreen() === "performance") go(PERFORMANCE);
}
