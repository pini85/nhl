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
