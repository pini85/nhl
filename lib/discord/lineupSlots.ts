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
