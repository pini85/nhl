// Each lineup player's stats line for the Discord post: ECL games for an ECL game, public games otherwise.
import { gameKindFilter } from "@/lib/stats/gameKinds";
import { playerTotals } from "@/lib/stats/players";
import type { ExtraStats, GameLite, PlayerLine } from "@/lib/stats/types";

export type StatLines = Record<string, { skater?: string; goalie?: string }>;

const pct = (v: number) => v.toFixed(3).replace(/^0/, "");

/** Short stat lines by EA player id: "4G 3A · 6 GP" for skaters, ".912 SV% · 5 GP" for goalies. */
export function lineupStats(input: {
  lines: PlayerLine[];
  games: GameLite[];
  eclIds: ReadonlySet<string>;
  ecl: boolean;
  clubId: number;
  extras?: ExtraStats[];
}): StatLines {
  const kind = input.ecl ? "ecl" : "public";
  // Older games without a box score only exist in EA's public club stats.
  const extras = input.ecl ? [] : (input.extras ?? []);
  const { skaters, goalies } = playerTotals(input.lines, input.games, null, input.clubId, extras, gameKindFilter(kind, input.eclIds));
  const out: StatLines = {};
  for (const s of skaters) if (s.gp > 0) (out[s.eaPlayerId] ??= {}).skater = `${s.goals}G ${s.assists}A · ${s.gp} GP`;
  for (const g of goalies) if (g.gp > 0) (out[g.eaPlayerId] ??= {}).goalie = `${pct(g.savePct)} SV% · ${g.gp} GP`;
  return out;
}

/** The line to show for a player in a spot: goalie numbers in net, skater numbers anywhere else. */
export function statFor(stats: StatLines, eaPlayerId: string | undefined, goalie: boolean): string {
  const s = eaPlayerId ? stats[eaPlayerId] : undefined;
  return (goalie ? s?.goalie : s?.skater) ?? "";
}
