import type { GameLite } from "@/lib/stats/types";

// Stats split by what kind of game it was. EA's club stats only count public games (season and
// playoffs); ECL games are private games against an ECL opponent; the other private games are scrims.
export type GameKind = "all" | "public" | "ecl" | "private";

export const GAME_KINDS: { key: GameKind; label: string; note: string }[] = [
  { key: "all", label: "All", note: "Every game played for Drop drop drop: public, ECL and private." },
  { key: "public", label: "Public", note: "Season and playoff games, the ones the in-game club stats count." },
  { key: "ecl", label: "ECL", note: "ECL league games only." },
  { key: "private", label: "Private", note: "Private games that aren't ECL (scrims and friendlies)." },
];

/** Which games a kind counts. `eclIds` are the match ids of our ECL games. */
export function gameKindFilter(kind: GameKind, eclIds: ReadonlySet<string>): (game: GameLite | undefined) => boolean {
  switch (kind) {
    case "all":
      return (g) => !!g;
    case "public":
      return (g) => !!g && g.matchType !== "club_private";
    case "ecl":
      return (g) => !!g && eclIds.has(g.matchId);
    case "private":
      return (g) => !!g && g.matchType === "club_private" && !eclIds.has(g.matchId);
  }
}

/** The kind of one game, for labels. */
export function gameKindOf(game: GameLite, eclIds: ReadonlySet<string>): Exclude<GameKind, "all"> {
  if (eclIds.has(game.matchId)) return "ecl";
  return game.matchType === "club_private" ? "private" : "public";
}

/** Extra stats (older games without a box score) come from EA's club stats, so they are public games. */
export const kindHasExtras = (kind: GameKind) => kind === "all" || kind === "public";
