import type { EclSlot, EclView } from "@/lib/ecl/model";
import type { SgMatchup, SgStanding, SgTeam } from "@/lib/ecl/sportsgamer";

export type TeamGame = {
  matchupId: number;
  date: string;
  opponent: SgTeam;
  /** From this team's side; null when no score is known. */
  score: { gf: number; ga: number; outcome: "W" | "L"; overtime: boolean } | null;
  status: "played" | "not_entered" | "scheduled";
  /** Our saved EA game, when this team played us. */
  matchId: string | null;
  sgUrl: string | null;
};

export type EclTeamView = {
  row: SgStanding;
  position: number;
  /** EA club id for the scouting page; 0 when it isn't known. */
  eaId: number;
  /** Newest first. */
  played: TeamGame[];
  /** Soonest first. */
  upcoming: TeamGame[];
};

/** One team of our ECL group: its table row and all its ECL games, seen from its side. */
export function buildEclTeam(view: EclView, matchups: SgMatchup[], teamId: number): EclTeamView | null {
  const index = view.group.teams.findIndex((t) => t.team.id === teamId);
  if (index < 0) return null;
  const row = view.group.teams[index];
  const slots = new Map<number, EclSlot>(view.fixtures.flatMap((f) => f.slots.map((s) => [s.matchup.id, s] as const)));

  const games = matchups
    .filter((m) => m.home.id === teamId || m.away.id === teamId)
    .map((m): TeamGame => {
      const home = m.home.id === teamId;
      const r = m.result;
      const ours = slots.get(m.id)?.game ?? null;
      let score: TeamGame["score"] = null;
      if (ours) {
        const us = teamId === view.us.id;
        score = {
          gf: us ? ours.goalsFor : ours.goalsAgainst,
          ga: us ? ours.goalsAgainst : ours.goalsFor,
          outcome: us === (ours.outcome === "W") ? "W" : "L",
          overtime: ours.overtime,
        };
      } else if (r && (r.hasStats || r.eaMatchId)) {
        const gf = home ? r.goalsHome : r.goalsAway;
        const ga = home ? r.goalsAway : r.goalsHome;
        score = { gf, ga, outcome: gf > ga ? "W" : "L", overtime: r.overtime };
      }
      return {
        matchupId: m.id,
        date: ours ? ours.playedAt.toISOString() : m.date,
        opponent: home ? m.away : m.home,
        score,
        // A result without a box score is a placeholder: played, but the score isn't known yet.
        status: score ? "played" : r ? "not_entered" : "scheduled",
        matchId: ours?.matchId ?? null,
        sgUrl: r?.url ?? null,
      };
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime() || a.matchupId - b.matchupId);

  // Teams that haven't linked their EA club on sportsgamer: take the id from our own game against them.
  const fromGame = view.fixtures.find((f) => f.opponent.id === teamId)?.slots.find((s) => s.game)?.game?.opponentClubId;
  return {
    row,
    position: index + 1,
    eaId: row.team.eaId || fromGame || 0,
    played: games.filter((g) => g.status !== "scheduled").reverse(),
    upcoming: games.filter((g) => g.status === "scheduled"),
  };
}
