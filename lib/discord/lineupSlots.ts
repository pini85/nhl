// The lineup's spots, shared by the admin's form (browser) and the Discord post (server). No server imports here.
export const SLOTS = [
  { key: "LW", label: "Left wing", ea: "leftWing" },
  { key: "C", label: "Center", ea: "center" },
  { key: "RW", label: "Right wing", ea: "rightWing" },
  { key: "LD", label: "Left D", ea: "defenseMen" },
  { key: "RD", label: "Right D", ea: "defenseMen" },
  { key: "G", label: "Goalie", ea: "goalie" },
] as const;
export type SlotKey = (typeof SLOTS)[number]["key"];
export const MAX_BENCH = 6;
export const PUCK_DROP_TIMES = ["19:30 CET", "20:00 CET", "20:30 CET", "21:00 CET", "21:30 CET"];

// ---------- game day and puck drop (CET means Amsterdam time, summer time included) ----------

export const LINEUP_TZ = "Europe/Amsterdam";
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: LINEUP_TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const partsFmt = new Intl.DateTimeFormat("en-US", { timeZone: LINEUP_TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: LINEUP_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
// A day key ("2026-12-16") is shown from noon UTC that day, so the time zone can't move it.
const dayNameFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const DAY_MS = 86_400_000;
export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** The Amsterdam calendar day of a moment, as "2026-12-16". */
export const dayKey = (d: Date) => dayFmt.format(d);
/** The Amsterdam wall-clock time of a moment, as "20:30". */
export const clockTime = (d: Date) => timeFmt.format(d);

const keyToUtcNoon = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d, 12);
};

/** "Tonight" / "Tomorrow" / "Wed 16 Dec", counted from `today` (a day key). */
export function dayLabel(key: string, today: string): { short: string; tonight: boolean } {
  const diff = Math.round((keyToUtcNoon(key) - keyToUtcNoon(today)) / DAY_MS);
  if (diff === 0) return { short: "Tonight", tonight: true };
  if (diff === 1) return { short: "Tomorrow", tonight: false };
  return { short: dayNameFmt.format(new Date(keyToUtcNoon(key))).replace(",", ""), tonight: false };
}

/** The next `n` game days, today first, for the day picker. */
export function nextDays(now: Date, n = 7): { key: string; label: string }[] {
  const today = dayKey(now);
  return Array.from({ length: n }, (_, i) => {
    const key = new Date(keyToUtcNoon(today) + i * DAY_MS).toISOString().slice(0, 10);
    return { key, label: dayLabel(key, today).short.replace("Tonight", "Today") };
  });
}

/** Puck drop as a moment: the day plus the "20:30" in the time text, in Amsterdam time. Null when there's no time in it. */
export function kickoffAt(day: string, when: string): Date | null {
  const m = /(\d{1,2})[:.](\d{2})/.exec(when);
  if (!DAY_KEY.test(day) || !m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const [y, mo, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, mo - 1, d, Number(m[1]), Number(m[2]));
  // Amsterdam's offset from UTC at a moment (an hour in winter, two in summer).
  const offset = (t: number) => {
    const p = Object.fromEntries(partsFmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute)) - t;
  };
  const first = wall - offset(wall);
  return new Date(wall - offset(first));
}

/** An upcoming ECL game to pick for the lineup: fills in the day, the time and the opponent. */
export type EclGameChoice = { day: string; time: string; opponent: string; gameNo: number; of: number };

/** A player's Discord name (shown on the picture) and user id (to ping them). */
export type Handle = { handle: string; discordId: string };

// Discord usernames from the server's member list, by gamertag (lowercase). Used until the admin saves one in the card.
export const KNOWN_HANDLES: Record<string, string> = {
  puck_control: "puck_control",
  thepooker: "thepooker",
  kai_fretwell18: "hiyababes",
  mike_v_75: "mike_v_75",
  liengutten: "liengutten",
  "popomasta-smb": "quentinb1221",
  pepezki_: "pepe2pepe",
  david921: "davidhallaert", // goalie, plays as a guest
};

/** Ids for people picked from the Discord list rather than the EA roster (no games for us yet). */
export const DISCORD_ONLY = "discord:";

/**
 * Our Discord guys whose gamertag isn't in the EA roster yet (a new goalie, a guest who hasn't played),
 * so they can still be put in the lineup. They have no usual position.
 */
export function discordOnlyPlayers(roster: { name: string }[]): { eaPlayerId: string; name: string; position: string }[] {
  const have = new Set(roster.map((p) => p.name.toLowerCase()));
  return Object.keys(KNOWN_HANDLES)
    .filter((tag) => !have.has(tag))
    .map((tag) => ({ eaPlayerId: `${DISCORD_ONLY}${tag}`, name: tag, position: "" }));
}

/** Saved Discord names, with the known ones filled in for roster players who have none yet. */
export function withKnownHandles(roster: { eaPlayerId: string; name: string }[], saved: Record<string, Handle>): Record<string, Handle> {
  const out = { ...saved };
  for (const p of roster) {
    const known = KNOWN_HANDLES[p.name.toLowerCase()];
    if (known && !out[p.eaPlayerId]) out[p.eaPlayerId] = { handle: known, discordId: "" };
  }
  return out;
}
