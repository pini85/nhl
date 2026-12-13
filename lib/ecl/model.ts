import type { GameLite } from "@/lib/stats/types";
import type { EclData, SgGroup, SgLeague, SgMatchup, SgResult, SgStanding, SgTeam } from "@/lib/ecl/sportsgamer";
import { editDistance, rankTable, type MutualGame, type TableRow } from "@/lib/ecl/standings";

// ECL fixtures are two games against the same opponent. EA marks every private game the same way,
// so a game counts as ECL when sportsgamer reported it by its EA match id, or when it is a private
// game against a group opponent whose fixture still has an open slot. Matching on the opponent and
// not the date keeps rescheduled games working; a third private game against them is a scrim.

const DAY = 86_400_000;
/** How far outside the scheduled dates a game still counts (fixtures are often moved). */
const WINDOW_BEFORE = 7 * DAY;
const WINDOW_AFTER = 21 * DAY;

export type SlotStatus = "entered" | "needs_entry" | "sg_only" | "scheduled" | "overdue";

export type EclSlot = {
  matchup: SgMatchup;
  /** Our saved EA game for this slot, if we have one. */
  game: GameLite | null;
  /** Matched by the EA match id sportsgamer reported, not by opponent. */
  exact: boolean;
  status: SlotStatus;
};

export type EclFixture = {
  opponent: SgTeam;
  slots: EclSlot[];
  /** Earliest scheduled date of the two games. */
  date: string;
};

export type EclGameTag = { opponent: SgTeam; matchupId: number; gameNo: number; of: number; sgUrl: string | null };

export type Record4 = { gp: number; wins: number; otWins: number; otLosses: number; losses: number; points: number; goalsFor: number; goalsAgainst: number };

export type EclView = {
  league: SgLeague;
  us: SgTeam;
  group: SgGroup;
  ourRow: SgStanding | null;
  position: number;
  fixtures: EclFixture[];
  tags: Map<string, EclGameTag>;
  /** Our record counted from the EA games we matched (fills in before sportsgamer is up to date). */
  eaRecord: Record4;
  /** Our EA games that sportsgamer doesn't count yet (no box score entered there). */
  pending: Record4;
  /** Our standing with the pending games added, or null when nothing is pending. */
  live: { points: number; gp: number; goalDiff: number; position: number } | null;
  /** Every team's points with our pending games added (our opponents' side too); null when nothing is pending. */
  livePoints: Map<number, number> | null;
  /** Every team's games played with our pending games added; null when nothing is pending. */
  liveGp: Map<number, number> | null;
  next: EclFixture | null;
  needsEntry: EclSlot[];
};

export const normName = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * EA club ids for sportsgamer teams that haven't linked one there (their `eaID` is 0), keyed by
 * sportsgamer team id. Found from our own games against them.
 */
export const EA_ID_OVERRIDES: Record<number, number> = {
  7130: 25294, // Persian Pensseli, "Persian Pensselit" on EA
};

/** True when an EA club name and a sportsgamer team name are the same team, allowing a letter or two of difference. */
export function sameTeamName(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (Math.min(x.length, y.length) < 6) return false;
  if ((x.startsWith(y) || y.startsWith(x)) && Math.abs(x.length - y.length) <= 2) return true;
  return editDistance(x, y) <= 1;
}

function withOverrides(data: EclData): EclData {
  const fix = (t: SgTeam): SgTeam => (t.eaId || !EA_ID_OVERRIDES[t.id] ? t : { ...t, eaId: EA_ID_OVERRIDES[t.id], eaIdNotOnSg: true });
  return {
    ...data,
    groups: data.groups.map((g) => ({ ...g, teams: g.teams.map((r) => ({ ...r, team: fix(r.team) })) })),
    matchups: data.matchups.map((m) => ({ ...m, home: fix(m.home), away: fix(m.away) })),
  };
}

export function findUs(data: EclData, eaClubId: number, clubName: string): SgTeam | null {
  for (const g of data.groups) {
    const row = g.teams.find((t) => t.team.eaId === eaClubId) ?? g.teams.find((t) => normName(t.team.name) === normName(clubName));
    if (row) return row.team;
  }
  return null;
}

function slotStatus(game: GameLite | null, result: SgResult | null, date: string, now: Date): SlotStatus {
  if (game) return result?.hasStats ? "entered" : "needs_entry";
  // A result without a box score is a placeholder: the game was played, the stats are still to enter.
  if (result) return result.hasStats || result.eaMatchId ? "sg_only" : "needs_entry";
  return new Date(date).getTime() < now.getTime() - DAY ? "overdue" : "scheduled";
}

export function outcomeKey(g: Pick<GameLite, "outcome" | "overtime">): "wins" | "otWins" | "otLosses" | "losses" {
  if (g.outcome === "W") return g.overtime ? "otWins" : "wins";
  return g.overtime ? "otLosses" : "losses";
}

// `now` defaults to when the schedule was fetched, so pages can prerender without reading the clock.
const THEIR_SIDE = { wins: "losses", otWins: "otLosses", otLosses: "otWins", losses: "wins" } as const;

/** Games inside the group that the sportsgamer table already counts, for head-to-head. */
function countedGames(data: EclData, group: SgGroup, pts: Record<"wins" | "otWins" | "otLosses" | "losses", number>): MutualGame[] {
  const ids = new Set(group.teams.map((t) => t.team.id));
  return data.matchups.flatMap((m) => {
    const r = m.result;
    if (!r?.hasStats || !ids.has(m.home.id) || !ids.has(m.away.id) || r.goalsHome === r.goalsAway) return [];
    const k = outcomeKey({ outcome: r.goalsHome > r.goalsAway ? "W" : "L", overtime: r.overtime });
    return [{ a: m.home.id, b: m.away.id, pointsA: pts[k], pointsB: pts[THEIR_SIDE[k]] }];
  });
}

export function buildEcl(raw: EclData, games: GameLite[], eaClubId: number, clubName: string, now = new Date(raw.fetchedAt)): EclView | null {
  const data = withOverrides(raw);
  const us = findUs(data, eaClubId, clubName);
  if (!us) return null;
  const group = data.groups.find((g) => g.teams.some((t) => t.team.id === us.id))!;
  const ourRow = group.teams.find((t) => t.team.id === us.id) ?? null;

  const ours = data.matchups
    .filter((m) => m.home.id === us.id || m.away.id === us.id)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  // One fixture per opponent, in schedule order.
  const byOpp = new Map<number, { opponent: SgTeam; matchups: SgMatchup[] }>();
  for (const m of ours) {
    const opp = m.home.id === us.id ? m.away : m.home;
    const f = byOpp.get(opp.id) ?? { opponent: opp, matchups: [] };
    f.matchups.push(m);
    byOpp.set(opp.id, f);
  }

  const assigned = new Map<number, { game: GameLite; exact: boolean }>(); // matchup id -> game
  const used = new Set<string>();
  const gameById = new Map(games.map((g) => [g.matchId, g]));

  // 1. Games sportsgamer reported straight from EA.
  for (const m of ours) {
    const g = m.result?.eaMatchId ? gameById.get(m.result.eaMatchId) : undefined;
    if (g && !used.has(g.matchId)) {
      assigned.set(m.id, { game: g, exact: true });
      used.add(g.matchId);
    }
  }

  // 2. Private games against a group opponent fill that fixture's open slots, oldest first.
  const dates = data.matchups.map((m) => new Date(m.date).getTime());
  const from = Math.min(...dates) - WINDOW_BEFORE;
  const to = Math.max(...dates, data.league.seasonEnd ? new Date(data.league.seasonEnd).getTime() : 0) + WINDOW_AFTER;
  const oppByEa = new Map<number, number>();
  for (const { opponent } of byOpp.values()) if (opponent.eaId) oppByEa.set(opponent.eaId, opponent.id);
  // Name matching only for teams without an EA club id, so it can't take a game from a linked team.
  const unlinked = [...byOpp.values()].map((f) => f.opponent).filter((o) => !o.eaId);
  const byName = (name: string | null) => unlinked.find((o) => sameTeamName(o.name, name))?.id;
  const candidates = games
    .filter((g) => g.matchType === "club_private" && !used.has(g.matchId))
    .filter((g) => g.playedAt.getTime() >= from && g.playedAt.getTime() <= to)
    .sort((a, b) => a.playedAt.getTime() - b.playedAt.getTime());
  for (const g of candidates) {
    const oppId = oppByEa.get(g.opponentClubId) ?? byName(g.opponentName);
    if (oppId === undefined) continue;
    // A slot sportsgamer already tied to another EA game isn't open.
    const open = byOpp.get(oppId)!.matchups.find((m) => !assigned.has(m.id) && !m.result?.eaMatchId);
    if (!open) continue;
    assigned.set(open.id, { game: g, exact: false });
    used.add(g.matchId);
  }

  const fixtures: EclFixture[] = [...byOpp.values()].map(({ opponent, matchups }) => ({
    opponent,
    date: matchups[0].date,
    slots: matchups.map((m) => {
      const a = assigned.get(m.id);
      return { matchup: m, game: a?.game ?? null, exact: a?.exact ?? false, status: slotStatus(a?.game ?? null, m.result, m.date, now) };
    }),
  }));
  fixtures.sort((a, b) => a.date.localeCompare(b.date));

  const tags = new Map<string, EclGameTag>();
  for (const f of fixtures) {
    f.slots.forEach((s, i) => {
      if (s.game) tags.set(s.game.matchId, { opponent: f.opponent, matchupId: s.matchup.id, gameNo: i + 1, of: f.slots.length, sgUrl: s.matchup.result?.url ?? null });
    });
  }

  const empty = (): Record4 => ({ gp: 0, wins: 0, otWins: 0, otLosses: 0, losses: 0, points: 0, goalsFor: 0, goalsAgainst: 0 });
  const eaRecord = empty();
  const pending = empty();
  const pendingGames: MutualGame[] = [];
  const pts = { wins: data.league.points.win, otWins: data.league.points.otWin, otLosses: data.league.points.otLoss, losses: data.league.points.loss };
  const rows = new Map<number, TableRow>(
    group.teams.map((t) => [t.team.id, { id: t.team.id, points: t.points, gp: t.gp, wins: t.wins + t.otWins, goalsFor: t.goalsFor, goalsAgainst: t.goalsAgainst }]),
  );
  for (const f of fixtures) {
    for (const s of f.slots) {
      if (!s.game) continue;
      const k = outcomeKey(s.game);
      eaRecord.gp++;
      eaRecord[k]++;
      eaRecord.points += pts[k];
      eaRecord.goalsFor += s.game.goalsFor;
      eaRecord.goalsAgainst += s.game.goalsAgainst;
      if (s.matchup.result?.hasStats) continue; // sportsgamer counts it already
      pending.gp++;
      pending[k]++;
      pending.points += pts[k];
      pending.goalsFor += s.game.goalsFor;
      pending.goalsAgainst += s.game.goalsAgainst;
      const theirs = THEIR_SIDE[k];
      for (const [id, key, gf, ga] of [
        [us.id, k, s.game.goalsFor, s.game.goalsAgainst],
        [f.opponent.id, theirs, s.game.goalsAgainst, s.game.goalsFor],
      ] as const) {
        const r = rows.get(id);
        if (!r) continue;
        r.points += pts[key];
        r.gp++;
        if (key === "wins" || key === "otWins") r.wins++;
        r.goalsFor += gf;
        r.goalsAgainst += ga;
      }
      pendingGames.push({ a: us.id, b: f.opponent.id, pointsA: pts[k], pointsB: pts[theirs] });
    }
  }

  let live: EclView["live"] = null;
  let livePoints: EclView["livePoints"] = null;
  let liveGp: EclView["liveGp"] = null;
  if (pending.gp > 0 && ourRow) {
    const ranked = rankTable([...rows.values()], [...countedGames(data, group, pts), ...pendingGames]);
    const me = rows.get(us.id)!;
    live = { points: me.points, gp: me.gp, goalDiff: me.goalsFor - me.goalsAgainst, position: ranked.findIndex((r) => r.id === us.id) + 1 };
    livePoints = new Map(ranked.map((r) => [r.id, r.points]));
    liveGp = new Map([...rows.values()].map((r) => [r.id, r.gp]));
  }

  const next = fixtures.find((f) => f.slots.some((s) => s.status === "scheduled" || s.status === "overdue")) ?? null;
  const needsEntry = fixtures.flatMap((f) => f.slots.filter((s) => s.status === "needs_entry"));

  return {
    league: data.league,
    us,
    group,
    ourRow,
    position: group.teams.findIndex((t) => t.team.id === us.id) + 1,
    fixtures,
    tags,
    eaRecord,
    pending,
    live,
    livePoints,
    liveGp,
    next,
    needsEntry,
  };
}

/** The opponent in a slot, from our side. */
export const isHome = (m: SgMatchup, us: SgTeam) => m.home.id === us.id;
