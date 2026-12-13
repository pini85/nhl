// The ECL game day preview: on a day with an ECL fixture, a scouting post in the afternoon (from 16:00
// Amsterdam) about tonight's opponent: the table and what's at stake, their ECL results, the ECL teams we
// both played, and from EA their form, style, danger men and the public clubs we both played.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { discordPosts, matchClubs } from "@/db/schema";
import { refreshClub } from "@/lib/collector/opponents";
import { CLUB_ID, CLUB_NAME } from "@/lib/config";
import { escapeMd } from "@/lib/discord/recap";
import { liveTable } from "@/lib/discord/eclNight";
import type { EaApi } from "@/lib/ea/api";
import { toInt, toNum, type RosterMember } from "@/lib/ea/normalize";
import type { EaMatch } from "@/lib/ea/schemas";
import { buildEcl, sameTeamName, type EclFixture, type EclSlot, type EclView } from "@/lib/ecl/model";
import { ECL_LEAGUE_ID, fetchEcl, type EclData, type SgMatchup, type SgResult, type SgStanding, type SgTeam } from "@/lib/ecl/sportsgamer";
import type { OpponentProfile, RecentClubGame } from "@/lib/opponents/profile";
import { allGames } from "@/lib/queries/club";
import { opponentLines, opponentSnapshotsOf, type OpponentSnapshot } from "@/lib/queries/opponents";
import { gameKindOf } from "@/lib/stats/gameKinds";
import { clubTotals, commonOpponents, dangerousPlayers, headToHead, ourAverages, playStyle, type StyleAverages } from "@/lib/stats/opponents";
import type { GameLite, PlayerLine } from "@/lib/stats/types";
import { getDivision } from "@/lib/divisions";

const KEY = "ecl-preview:";
const DISCORD_LIMIT = 2000;
const TZ = "Europe/Amsterdam";
/** The preview goes out from this hour (Amsterdam) on game day, until the first game starts. */
export const PREVIEW_HOUR = 16;
/** The closer under the preview, with the hype clip. */
export const HYPE_CAPTION = "🔥🏒 **Let's go Drop Drop Droooooop!** 🏒🔥";

type Attachment = { name: string; data: Buffer; type?: string };

/** The hype clip in assets/discord (kept under Discord's 10 MB upload limit for unboosted servers). */
async function defaultHypeVideo(): Promise<Attachment | null> {
  const data = await readFile(join(process.cwd(), "assets/discord/ecl-hype.mp4")).catch(() => null);
  return data ? { name: "ecl-hype.mp4", data, type: "video/mp4" } : null;
}

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const hourFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const shortDate = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" });

const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const one = (n: number) => n.toFixed(1);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** EA's position names, short, as hockey people say them. */
const POS: Record<string, string> = { center: "C", leftWing: "LW", rightWing: "RW", defenseMen: "D", defense: "D", goalie: "G" };
export const posShort = (p: string | null | undefined) => (p ? (POS[p] ?? null) : null);

/** The position a player played most, from a tally of EA position names. */
function mostPlayed(tally: Map<string, number> | undefined): string | null {
  if (!tally) return null;
  let best: string | null = null;
  for (const [pos, n] of tally) if (posShort(pos) && (best === null || n > tally.get(best)!)) best = pos;
  return posShort(best);
}
const count = (tally: Map<string, number>, key: string) => tally.set(key, (tally.get(key) ?? 0) + 1);

// ---------- which fixture is today ----------

export type TodayFixture = { fixture: EclFixture; slots: EclSlot[] };

/** Our ECL fixtures with an unplayed game scheduled today (Amsterdam), first game first. */
export function fixturesToday(view: EclView, now: Date): TodayFixture[] {
  const today = dayFmt.format(now);
  return view.fixtures
    .map((fixture) => ({
      fixture,
      slots: fixture.slots.filter((s) => dayFmt.format(new Date(s.matchup.date)) === today && !s.game && !played(s.matchup.result)),
    }))
    .filter((f) => f.slots.length)
    .sort((a, b) => a.slots[0].matchup.date.localeCompare(b.slots[0].matchup.date));
}

/** A real result, not sportsgamer's 0-0 placeholder for a game still to enter. */
export const played = (r: SgResult | null): r is SgResult => !!r && (r.hasStats || !!r.eaMatchId || r.goalsHome + r.goalsAway > 0);

// ---------- ECL facts ----------

export type Score = { gf: number; ga: number; ot: boolean };
const won = (s: Score) => s.gf > s.ga;
const scoreText = (s: Score) => `${won(s) ? "✅" : s.ot ? "🟨" : "❌"} ${s.gf}-${s.ga}${s.ot ? " OT" : ""}`;

/** A team's side of a sportsgamer result. */
function sideOf(m: SgMatchup, teamId: number): Score {
  const r = m.result!;
  const home = m.home.id === teamId;
  return { gf: home ? r.goalsHome : r.goalsAway, ga: home ? r.goalsAway : r.goalsHome, ot: r.overtime };
}

/** A team's played ECL games, by opponent, oldest first. */
function eclResults(data: EclData, teamId: number): Map<number, { team: SgTeam; scores: Score[] }> {
  const out = new Map<number, { team: SgTeam; scores: Score[] }>();
  const list = data.matchups
    .filter((m) => (m.home.id === teamId || m.away.id === teamId) && played(m.result))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const m of list) {
    const opp = m.home.id === teamId ? m.away : m.home;
    const e = out.get(opp.id) ?? { team: opp, scores: [] };
    e.scores.push(sideOf(m, teamId));
    out.set(opp.id, e);
  }
  return out;
}

/** Our ECL games by opponent: our EA games first (they're in before sportsgamer is), else sportsgamer's result. */
function ourEclResults(view: EclView): Map<number, { team: SgTeam; scores: Score[] }> {
  const out = new Map<number, { team: SgTeam; scores: Score[] }>();
  for (const f of view.fixtures) {
    const scores = f.slots.flatMap((s): Score[] => {
      if (s.game) return [{ gf: s.game.goalsFor, ga: s.game.goalsAgainst, ot: s.game.overtime }];
      return played(s.matchup.result) ? [sideOf(s.matchup, view.us.id)] : [];
    });
    if (scores.length) out.set(f.opponent.id, { team: f.opponent, scores });
  }
  return out;
}

export type EclPreviewFacts = {
  opponent: SgTeam;
  /** Tonight's games: kick-off time (Amsterdam), game number, and whether we're home. */
  games: { time: string; gameNo: number; of: number; home: boolean }[];
  table: ReturnType<typeof liveTable>;
  playoffTeams: number;
  points: { win: number; otWin: number; otLoss: number; loss: number };
  us: { position: number; points: number; gp: number; row: SgStanding | null };
  them: { position: number; points: number; gp: number; row: SgStanding | null };
  /** Where a regulation sweep would take each side (the other gets nothing). */
  sweep: { us: { points: number; position: number }; them: { points: number; position: number } } | null;
  theirEcl: { team: SgTeam; scores: Score[] }[];
  common: { team: SgTeam; them: Score[]; us: Score[] }[];
  scout: ScoutFacts | null;
  url: string;
  clubUrl: string | null;
};

function positionWith(table: { id: number; points: number }[], id: number, points: Map<number, number>): number {
  const mine = points.get(id)!;
  return 1 + table.filter((r) => r.id !== id && (points.get(r.id) ?? r.points) > mine).length;
}

export function eclPreviewFacts(view: EclView, data: EclData, today: TodayFixture, scout: ScoutFacts | null, siteUrl: string): EclPreviewFacts {
  const { fixture, slots } = today;
  const opp = fixture.opponent;
  const table = liveTable(view);
  const at = (id: number) => table.findIndex((r) => r.id === id);
  const usPos = at(view.us.id);
  const themPos = at(opp.id);
  const pts = view.league.points;

  let sweep: EclPreviewFacts["sweep"] = null;
  if (usPos >= 0 && themPos >= 0) {
    const base = new Map(table.map((r) => [r.id, r.points]));
    const usUp = new Map(base).set(view.us.id, base.get(view.us.id)! + slots.length * pts.win).set(opp.id, base.get(opp.id)! + slots.length * pts.loss);
    const themUp = new Map(base).set(opp.id, base.get(opp.id)! + slots.length * pts.win).set(view.us.id, base.get(view.us.id)! + slots.length * pts.loss);
    sweep = {
      us: { points: usUp.get(view.us.id)!, position: positionWith(table, view.us.id, usUp) },
      them: { points: themUp.get(opp.id)!, position: positionWith(table, opp.id, themUp) },
    };
  }

  const theirs = eclResults(data, opp.id);
  theirs.delete(view.us.id);
  const ours = ourEclResults(view);
  const common = [...theirs.values()].flatMap((t) => {
    const u = ours.get(t.team.id);
    return u ? [{ team: t.team, them: t.scores, us: u.scores }] : [];
  });
  const site = siteUrl.replace(/\/$/, "");
  const eaId = scout?.clubId ?? (opp.eaId || null);
  return {
    opponent: opp,
    games: slots.map((s) => ({
      time: timeFmt.format(new Date(s.matchup.date)),
      gameNo: fixture.slots.indexOf(s) + 1,
      of: fixture.slots.length,
      home: s.matchup.home.id === view.us.id,
    })),
    table,
    playoffTeams: view.league.playoffTeams,
    points: pts,
    us: { position: usPos + 1, points: table[usPos]?.points ?? 0, gp: table[usPos]?.gp ?? 0, row: view.group.teams.find((t) => t.team.id === view.us.id) ?? null },
    them: { position: themPos + 1, points: table[themPos]?.points ?? 0, gp: table[themPos]?.gp ?? 0, row: view.group.teams.find((t) => t.team.id === opp.id) ?? null },
    sweep,
    theirEcl: [...theirs.values()],
    common,
    scout,
    url: `${site}/ecl`,
    clubUrl: eaId ? `${site}/clubs/${eaId}` : null,
  };
}

// ---------- EA scouting facts ----------

export type ScoutFacts = {
  clubId: number;
  name: string;
  division: string | null;
  allTime: { wins: number; losses: number; otl: number; winPct: number } | null;
  h2h: { gp: number; wins: number; losses: number; otLosses: number; goalsFor: number; goalsAgainst: number; last: GameLite } | null;
  /** Every game we've played against them, newest first. */
  h2hGames: { playedAt: Date; score: Score; kind: "ecl" | "public" | "private" }[];
  form: { games: number; wins: number; losses: number; otLosses: number; gfPerGame: number; gaPerGame: number; streak: string } | null;
  /** Per-game comparison: shown values, raw values for bars, who's better, and whether less is better (goals against, PIM). */
  tape: { label: string; them: string; us: string; a: number; b: number; better: "them" | "us" | null; lowerIsBetter: boolean }[];
  /** Last 10 results, newest first: theirs (public games) and ours (all games). */
  recent: Score[];
  ourRecent: Score[];
  style: string[];
  goalieShare: number | null;
  usualHour: number | null;
  avgLevel: number | null;
  /** Clubs in their recent public games that we've played too. */
  shared: { name: string; them: Score[]; us: { gp: number; wins: number; losses: number; otLosses: number; goalsFor: number; goalsAgainst: number } }[];
  sharedTotal: { clubs: number; them: { wins: number; losses: number }; us: { wins: number; losses: number } } | null;
  /** Their scorers in their private games against other ECL group teams (EA box scores). */
  /** `position` is short (C, LW, RW, D, G): the one they played most. */
  eclScorers: { name: string; position: string | null; gp: number; goals: number; assists: number }[];
  eclGoalie: { name: string; gp: number; saves: number; shots: number } | null;
  eclBoxGames: number;
  /** Their players with points against us, from our own games. */
  vsUs: { name: string; position: string | null; gp: number; goals: number; assists: number }[];
  leaders: { label: string; name: string; position: string | null; value: string }[];
};

type Bag = Record<string, unknown>;

/** Their scorers and main goalie over their private games against the given clubs. */
export function boxScoreLeaders(games: EaMatch[], clubId: number, against: Set<number>) {
  const key = String(clubId);
  const ecl = games.filter((m) => {
    const opp = Object.keys(m.clubs).find((k) => k !== key);
    return key in m.clubs && opp && against.has(Number(opp));
  });
  const skaters = new Map<string, { name: string; gp: number; goals: number; assists: number }>();
  const positions = new Map<string, Map<string, number>>();
  const goalies = new Map<string, { name: string; gp: number; saves: number; shots: number }>();
  for (const m of ecl) {
    for (const [id, p] of Object.entries(m.players[key] ?? {}) as [string, Bag][]) {
      const name = String(p.playername ?? "");
      if (p.position === "goalie") {
        const g = goalies.get(id) ?? { name, gp: 0, saves: 0, shots: 0 };
        g.gp++;
        g.saves += toInt(p.glsaves);
        g.shots += toInt(p.glshots);
        goalies.set(id, g);
      }
      const s = skaters.get(id) ?? { name, gp: 0, goals: 0, assists: 0 };
      if (!positions.has(id)) positions.set(id, new Map());
      count(positions.get(id)!, String(p.position ?? ""));
      s.gp++;
      s.goals += toInt(p.skgoals);
      s.assists += toInt(p.skassists);
      skaters.set(id, s);
    }
  }
  const scorers = [...skaters.entries()]
    .map(([id, s]) => ({ name: s.name, position: mostPlayed(positions.get(id)), gp: s.gp, goals: s.goals, assists: s.assists }))
    .filter((s) => s.goals + s.assists > 0)
    .sort((a, b) => b.goals + b.assists - (a.goals + a.assists) || b.goals - a.goals)
    .slice(0, 3);
  const goalie = [...goalies.values()].sort((a, b) => b.gp - a.gp || b.shots - a.shots)[0] ?? null;
  return { games: ecl.length, scorers, goalie: goalie && goalie.shots ? goalie : null };
}

function form(recent: RecentClubGame[]): ScoutFacts["form"] {
  const games = recent.slice(0, 10);
  if (!games.length) return null;
  const wins = games.filter((g) => g.outcome === "W").length;
  const otLosses = games.filter((g) => g.outcome === "L" && g.overtime).length;
  // Newest first: count the run the newest game belongs to.
  let run = 0;
  while (run < games.length && games[run].outcome === games[0].outcome) run++;
  return {
    games: games.length,
    wins,
    losses: games.length - wins - otLosses,
    otLosses,
    gfPerGame: games.reduce((s, g) => s + g.goalsFor, 0) / games.length,
    gaPerGame: games.reduce((s, g) => s + g.goalsAgainst, 0) / games.length,
    streak: `${games[0].outcome}${run}`,
  };
}

function tape(t: OpponentProfile["avg"], u: StyleAverages): ScoutFacts["tape"] {
  const row = (label: string, them: number, us: number, show: (n: number) => string, higherIsBetter: boolean) => {
    const a = show(them);
    const b = show(us);
    const better = a === b ? null : (them > us) === higherIsBetter ? "them" : "us";
    return { label, them: a, us: b, a: them, b: us, better, lowerIsBetter: !higherIsBetter } as const;
  };
  return [
    row("Goals for", t.goalsFor, u.goalsFor, one, true),
    row("Goals against", t.goalsAgainst, u.goalsAgainst, one, false),
    row("Shots", t.shots, u.shots, one, true),
    ...(t.shotsAgainst != null ? [row("Shots against", t.shotsAgainst, u.shotsAgainst, one, false)] : []),
    row("Hits", t.hits, u.hits, one, true),
    row("Faceoffs", t.faceoffPct, u.faceoffPct, pct, true),
    row("Passing", t.passPct, u.passPct, pct, true),
    ...(t.ppPct != null ? [row("Power play", t.ppPct, u.ppPct, pct, true)] : []),
    row("PIM", t.pim, u.pim, one, false),
  ];
}

export function scoutFacts(input: {
  clubId: number;
  snapshot: Pick<OpponentSnapshot, "name" | "division" | "wins" | "losses" | "otl" | "raw" | "members" | "profile"> | null;
  privateGames: EaMatch[];
  eclClubIds: Set<number>;
  ourGames: GameLite[];
  ourStyle: StyleAverages | null;
  theirLinesVsUs: PlayerLine[];
  /** Their games from older stored snapshots, added to the newest one's (EA only returns the last 5). */
  storedGames?: RecentClubGame[];
  /** Match ids of our ECL games, to label the head-to-head games. */
  eclMatchIds?: ReadonlySet<string>;
}): ScoutFacts {
  const { clubId, snapshot } = input;
  const profile = snapshot?.profile ?? null;
  const vs = headToHead(input.ourGames.filter((g) => g.opponentClubId === clubId))[0] ?? null;
  const totals = snapshot ? clubTotals(snapshot) : null;
  // Their known public games: the newest snapshot plus older ones we kept, once each, newest first.
  const byId = new Map<string, RecentClubGame>();
  for (const g of [...(profile?.recentGames ?? []), ...(input.storedGames ?? [])]) if (!byId.has(g.matchId)) byId.set(g.matchId, g);
  const recent = [...byId.values()].sort((a, b) => b.playedAt.localeCompare(a.playedAt));

  const ourH2H = headToHead(input.ourGames);
  const common = commonOpponents(recent, ourH2H, CLUB_ID);
  const names = new Map(recent.map((g) => [g.opponentClubId, g.opponentName]));
  const shared = common.rows
    .map((r) => {
      const h = ourH2H.find((x) => x.clubId === r.clubId)!;
      return {
        name: names.get(r.clubId) ?? r.name ?? `Club ${r.clubId}`,
        them: recent.filter((g) => g.opponentClubId === r.clubId).map((g) => ({ gf: g.goalsFor, ga: g.goalsAgainst, ot: g.overtime })),
        us: { gp: h.gp, wins: h.wins, losses: h.losses, otLosses: h.otLosses, goalsFor: h.goalsFor, goalsAgainst: h.goalsAgainst },
      };
    })
    .slice(0, 5);

  const box = boxScoreLeaders(input.privateGames, clubId, input.eclClubIds);
  const leaders = careerLeaders(snapshot?.members ?? null);
  // Their positions against us, by name; else the roster's favorite position.
  const posVsUs = new Map<string, Map<string, number>>();
  for (const l of input.theirLinesVsUs) {
    if (l.clubId !== clubId) continue;
    if (!posVsUs.has(l.playerName)) posVsUs.set(l.playerName, new Map());
    count(posVsUs.get(l.playerName)!, l.position);
  }
  const rosterPos = new Map((snapshot?.members ?? []).map((m) => [m.name, posShort(m.position)]));

  return {
    clubId,
    name: snapshot?.name ?? vs?.name ?? `Club ${clubId}`,
    division: snapshot?.division ? `Division ${snapshot.division}${getDivision(snapshot.division) ? ` (${getDivision(snapshot.division)!.conference})` : ""}` : null,
    allTime: totals ? { wins: totals.wins, losses: totals.losses, otl: totals.otl, winPct: totals.winPct } : null,
    h2h: vs
      ? { gp: vs.gp, wins: vs.wins, losses: vs.losses, otLosses: vs.otLosses, goalsFor: vs.goalsFor, goalsAgainst: vs.goalsAgainst, last: vs.games[0] }
      : null,
    h2hGames: (vs?.games ?? []).map((g) => ({
      playedAt: g.playedAt,
      score: { gf: g.goalsFor, ga: g.goalsAgainst, ot: g.overtime },
      kind: gameKindOf(g, input.eclMatchIds ?? new Set()),
    })),
    form: form(recent),
    recent: recent.slice(0, 10).map((g) => ({ gf: g.goalsFor, ga: g.goalsAgainst, ot: g.overtime })),
    ourRecent: [...input.ourGames]
      .sort((a, b) => b.playedAt.getTime() - a.playedAt.getTime())
      .slice(0, 10)
      .map((g) => ({ gf: g.goalsFor, ga: g.goalsAgainst, ot: g.overtime })),
    tape: profile && input.ourStyle ? tape(profile.avg, input.ourStyle) : [],
    style: profile && input.ourStyle ? playStyle(profile, input.ourStyle) : [],
    goalieShare: profile ? profile.humanGoalieShare : null,
    usualHour: profile?.usualHourCet ?? null,
    avgLevel: profile?.avgPlayerLevel ? Math.round(profile.avgPlayerLevel) : null,
    shared,
    sharedTotal: common.clubs
      ? {
          clubs: common.clubs,
          them: { wins: common.theirTotal.wins, losses: common.theirTotal.losses + common.theirTotal.otLosses },
          us: { wins: common.ourTotal.wins, losses: common.ourTotal.losses + common.ourTotal.otLosses },
        }
      : null,
    eclScorers: box.scorers,
    eclGoalie: box.goalie,
    eclBoxGames: box.games,
    vsUs: dangerousPlayers(input.theirLinesVsUs, clubId)
      .slice(0, 3)
      .map((p) => ({ name: p.name, position: mostPlayed(posVsUs.get(p.name)) ?? rosterPos.get(p.name) ?? null, gp: p.gp, goals: p.goals, assists: p.assists })),
    leaders,
  };
}

/** Career leaders on their roster: points per game, goals, hits, and the goalie with most games. */
function careerLeaders(members: RosterMember[] | null): ScoutFacts["leaders"] {
  const list = (members ?? []).filter((m) => m.gp > 0);
  const out: ScoutFacts["leaders"] = [];
  const add = (label: string, m: RosterMember, value: string) => out.push({ label, name: m.name, position: posShort(m.position), value });
  const ppg = list.filter((m) => m.gp >= 10).sort((a, b) => b.points / b.gp - a.points / a.gp)[0];
  if (ppg) add("Points per game", ppg, (ppg.points / ppg.gp).toFixed(2));
  const goals = [...list].sort((a, b) => b.goals - a.goals)[0];
  if (goals?.goals) add("Goals", goals, String(goals.goals));
  const hits = [...list].sort((a, b) => toInt(b.raw.skhits) - toInt(a.raw.skhits))[0];
  if (hits && toInt(hits.raw.skhits)) add("Hits", hits, String(toInt(hits.raw.skhits)));
  const goalie = (members ?? []).filter((m) => toInt(m.raw.glgp) > 0).sort((a, b) => toInt(b.raw.glgp) - toInt(a.raw.glgp))[0];
  // A goalie is a goalie here, whatever his favorite position says.
  if (goalie) out.push({ label: "Main goalie", name: goalie.name, position: "G", value: `${toNum(goalie.raw.glsavepct).toFixed(3).replace(/^0/, "")} save %` });
  return out;
}

// ---------- the messages ----------

const scores = (list: Score[]) => list.map(scoreText).join(", ");
const wl = (r: { wins: number; losses: number; otLosses?: number }) => `${r.wins}-${r.losses}${r.otLosses ? `-${r.otLosses}` : ""}`;

/** Plain-text facts for the AI writer. */
export function previewFactsForWriter(f: EclPreviewFacts): string {
  const s = f.scout;
  return [
    `ECL game day: tonight ${plural(f.games.length, "game")} vs ${f.opponent.name} at ${f.games.map((g) => g.time).join(" and ")} (Amsterdam). Points: regulation win 3, OT win 2, OT loss 1.`,
    `Table: we're ${ordinal(f.us.position)} with ${f.us.points} pts from ${plural(f.us.gp, "game")}, they're ${ordinal(f.them.position)} with ${f.them.points} pts from ${plural(f.them.gp, "game")}${new Set(f.table.map((r) => r.gp)).size > 1 ? " (teams have played different numbers of games)" : ""}; top ${f.playoffTeams} make the playoffs`,
    f.sweep ? `A regulation sweep takes us to ${f.sweep.us.points} pts (${ordinal(f.sweep.us.position)}); if they sweep they go to ${f.sweep.them.points} pts` : null,
    f.theirEcl.length ? `Their ECL results: ${f.theirEcl.map((t) => `vs ${t.team.name} ${t.scores.map((x) => `${x.gf}-${x.ga}${x.ot ? " OT" : ""}`).join(", ")}`).join("; ")}` : "They haven't played an ECL game yet",
    ...f.common.map((c) => `Both played ${c.team.name} in ECL: they ${c.them.map((x) => `${x.gf}-${x.ga}`).join(", ")}, we ${c.us.map((x) => `${x.gf}-${x.ga}`).join(", ")}`),
    s?.h2h ? `Our history vs them: ${s.h2h.gp} games, ${wl(s.h2h)}, goals ${s.h2h.goalsFor}-${s.h2h.goalsAgainst}` : "We've never played them",
    s?.form ? `Their last ${s.form.games} public games: ${wl(s.form)}, ${one(s.form.gfPerGame)} goals for and ${one(s.form.gaPerGame)} against per game` : null,
    s?.style.length ? `Their style: ${s.style.join(", ")}` : null,
    s?.eclScorers.length ? `Their top scorers in ECL games: ${s.eclScorers.map((p) => `${p.name}${p.position ? ` (${p.position})` : ""} ${p.goals}G ${p.assists}A`).join(", ")}` : null,
    s?.sharedTotal ? `Against ${s.sharedTotal.clubs} public clubs we've both played: they're ${wl(s.sharedTotal.them)}, we're ${wl(s.sharedTotal.us)}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** "6 pts from 2 games (2W 0L, goals 8-3)": the record only when sportsgamer's row counts the same games. */
function standingText(points: number, gp: number, row: SgStanding | null): string {
  const rec = row && row.gp === gp && gp ? ` (${row.wins + row.otWins}W ${row.losses + row.otLosses}L, goals ${row.goalsFor}-${row.goalsAgainst})` : "";
  return `${points} pts from ${plural(gp, "game")}${rec}`;
}

/** Us and them in the table, higher first. */
function tableLines(f: EclPreviewFacts): string[] {
  const rows = [
    { pos: f.us.position, me: true, text: `**${escapeMd(f.table[f.us.position - 1]?.name ?? CLUB_NAME)}** · ${standingText(f.us.points, f.us.gp, f.us.row)}` },
    { pos: f.them.position, me: false, text: `${escapeMd(f.opponent.name)} · ${standingText(f.them.points, f.them.gp, f.them.row)}` },
  ].filter((r) => r.pos > 0);
  // Blue for us, orange for them, like the table image.
  return rows.sort((a, b) => a.pos - b.pos).map((r) => `${r.me ? "🔹" : "🔸"} **${ordinal(r.pos)}** · ${r.text}`);
}

function tapeBlock(rows: ScoutFacts["tape"], name: string): string {
  const w = Math.max(...rows.map((r) => r.label.length + (r.lowerIsBetter ? 1 : 0)));
  const tw = Math.max(5, name.length, ...rows.map((r) => r.them.length));
  const head = `${"".padEnd(w)}  ${name.padStart(tw)}  ${"Us".padStart(5)}`;
  const body = rows.map((r) => `${(r.lowerIsBetter ? `${r.label}↓` : r.label).padEnd(w)}  ${r.them.padStart(tw)}${r.better === "them" ? "◀" : " "} ${r.us.padStart(5)}${r.better === "us" ? "◀" : ""}`);
  return ["```", head, ...body, "```"].join("\n");
}

const pos = (p: string | null) => (p ? ` (${p})` : "");

/** The preview as one or more Discord messages, each within Discord's limit. */
export function eclPreviewMessages(f: EclPreviewFacts, intro: string | null = null, opts: { tapeImage?: boolean } = {}): string[] {
  const opp = escapeMd(f.opponent.name);
  const when = f.games.map((g) => `Game ${g.gameNo} at **${g.time}** (${g.home ? "home" : "away"})`).join(" · ");
  const head = [`🚨 **ECL GAME DAY: ${escapeMd(CLUB_NAME)} vs ${opp}**`, `🕢 ${when} · Amsterdam time`];
  if (intro) head.push("", escapeMd(intro));

  const n = f.games.length;
  const table = [`**📊 The table**`, ...tableLines(f)];
  if (f.us.gp !== f.them.gp) {
    const [more, fewer] = f.them.gp > f.us.gp ? [opp, "us"] : ["we", "them"];
    table.push(`-# ${more === "we" ? "We've" : `${more} have`} played ${plural(Math.abs(f.them.gp - f.us.gp), "game")} more than ${fewer}, so the points don't compare one to one.`);
  }
  if (f.playoffTeams && f.playoffTeams < f.table.length) table.push(`🎟️ Top ${f.playoffTeams} make the playoffs`);
  if (f.sweep) {
    const all = n === 1 ? "the game" : n === 2 ? "both games" : `all ${n} games`;
    table.push(`🔥 We win ${all} in regulation: **${f.sweep.us.points} pts**, ${ordinal(f.sweep.us.position)} in the table`);
    table.push(`🧊 They win ${all} in regulation: they go to ${f.sweep.them.points} pts, ${ordinal(f.sweep.them.position)}`);
  }

  const theirEcl = [`**🏒 Their ECL results**`];
  if (f.theirEcl.length) theirEcl.push(...f.theirEcl.map((t) => `vs ${escapeMd(t.team.name)}: ${scores(t.scores)}`));
  else theirEcl.push(`No ECL games yet: we're their first test.`);

  const common = f.common.length
    ? [
        `**🤝 ECL teams we've both played**`,
        ...f.common.map((c) => `**${escapeMd(c.team.name)}**\n   they: ${scores(c.them)}\n   we: ${scores(c.us)}`),
      ]
    : [];

  const sections: string[][] = [head, table, theirEcl, common];
  const s = f.scout;
  if (s) {
    const intel = [`🔍 **Scouting report: ${opp}**`];
    const about = [
      s.division,
      s.allTime ? `all-time record ${s.allTime.wins}-${s.allTime.losses}-${s.allTime.otl} (${pct(s.allTime.winPct)} wins)` : null,
      s.avgLevel ? `average player level ${s.avgLevel}` : null,
    ].filter(Boolean);
    if (about.length) intel.push(`🪪 ${about.join(" · ")}`);
    if (s.h2h) {
      const l = s.h2h.last;
      intel.push(
        `⚔️ **Against us:** ${plural(s.h2h.gp, "game")}, we're ${wl(s.h2h)} (goals ${s.h2h.goalsFor}-${s.h2h.goalsAgainst}). Last time: ${scoreText({ gf: l.goalsFor, ga: l.goalsAgainst, ot: l.overtime })} on ${shortDate.format(l.playedAt)}`,
      );
      const KIND = { ecl: "ECL", public: "public", private: "scrim" } as const;
      const shown = s.h2hGames.slice(0, 8);
      intel.push(
        ...shown.map((g) => `   ${shortDate.format(g.playedAt)} · ${scoreText(g.score)} · ${KIND[g.kind]}`),
        ...(s.h2hGames.length > shown.length ? [`   +${s.h2hGames.length - shown.length} older`] : []),
      );
    } else intel.push(`⚔️ **Against us:** never played them before.`);
    if (s.form) {
      const run = Number(s.form.streak.slice(1));
      const streak = run > 1 ? `, ${s.form.streak[0] === "W" ? "won" : "lost"} their last ${run}` : "";
      intel.push(
        `📈 **Recent form:** ${wl(s.form)} in their last ${s.form.games} public games${streak}. They score ${one(s.form.gfPerGame)} and concede ${one(s.form.gaPerGame)} a game`,
      );
    }
    const habits = [
      s.style.length ? s.style.join(", ") : null,
      s.goalieShare != null
        ? s.goalieShare >= 0.995
          ? "always a human goalie"
          : s.goalieShare >= 0.5
            ? `human goalie in ${pct(s.goalieShare)} of games`
            : `mostly AI in net (${pct(1 - s.goalieShare)} of games)`
        : null,
      s.usualHour != null ? `usually online around ${String(s.usualHour).padStart(2, "0")}:00` : null,
    ].filter(Boolean);
    if (habits.length) intel.push(`🎨 **How they play:** ${habits.join(" · ")}`);
    sections.push(intel);

    // The matchup image draws the same comparison as bars; the text table is the fallback.
    if (s.tape.length && !opts.tapeImage) sections.push([`**📏 Tale of the tape** (per game, ◀ = better, ↓ = lower is better)`, tapeBlock(s.tape, (f.opponent.abbreviation || f.opponent.name).slice(0, 8))]);

    if (s.shared.length && s.sharedTotal) {
      const rate = (r: { wins: number; losses: number }) => r.wins / Math.max(1, r.wins + r.losses);
      const edge = rate(s.sharedTotal.us) - rate(s.sharedTotal.them);
      sections.push([
        `**🧭 Public clubs we've both played** (${s.sharedTotal.clubs})`,
        `-# Their games and ours against the same clubs, a rough way to compare.`,
        ...s.shared.map(
          (c) => `**${escapeMd(c.name)}** · they: ${scores(c.them)} · we: ${wl(c.us)} (goal diff ${signed(c.us.goalsFor - c.us.goalsAgainst)})`,
        ),
        `In total they're ${wl(s.sharedTotal.them)} and we're ${wl(s.sharedTotal.us)} against these clubs. ${Math.abs(edge) < 0.1 ? "Dead even 🤝" : edge > 0 ? "Edge: us 💪" : "Edge: them 😬"}`,
      ]);
    }

    const danger = [`**⚠️ Danger men**`];
    if (s.eclScorers.length || s.eclGoalie) {
      danger.push(`In their ECL games (${plural(s.eclBoxGames, "box score")}):`);
      danger.push(...s.eclScorers.map((p) => `• **${escapeMd(p.name)}**${pos(p.position)}: ${p.goals}G ${p.assists}A in ${plural(p.gp, "game")}`));
      if (s.eclGoalie) danger.push(`• 🧤 **${escapeMd(s.eclGoalie.name)}** (G): ${(s.eclGoalie.saves / s.eclGoalie.shots).toFixed(3).replace(/^0/, "")} save %`);
    }
    if (s.vsUs.length) {
      danger.push(`Scored against us before:`);
      danger.push(...s.vsUs.map((p) => `• **${escapeMd(p.name)}**${pos(p.position)}: ${p.goals}G ${p.assists}A in ${plural(p.gp, "game")}`));
    }
    if (s.leaders.length) {
      danger.push(`Club career leaders:`);
      danger.push(...s.leaders.map((l) => `• ${l.label}: **${escapeMd(l.name)}**${pos(l.position)}, ${l.value}`));
    }
    if (danger.length > 1) sections.push(danger);
  }
  sections.push([`👉 ${f.clubUrl ? `Full scouting: <${f.clubUrl}> · ` : ""}Table: <${f.url}>`]);

  // Pack sections into messages under the limit; a section never splits unless it's too long on its own.
  const out: string[] = [];
  let cur = "";
  for (const sec of sections.filter((x) => x.length)) {
    let text = sec.join("\n");
    if (text.length > DISCORD_LIMIT) text = `${text.slice(0, DISCORD_LIMIT - 1)}…`;
    if (cur && cur.length + 2 + text.length > DISCORD_LIMIT) {
      out.push(cur);
      cur = text;
    } else cur = cur ? `${cur}\n\n${text}` : text;
  }
  if (cur) out.push(cur);
  return out;
}

// ---------- posting ----------

export type EclPreviewDeps = {
  db: Db;
  now: Date;
  webhookUrl: string;
  siteUrl: string;
  previewHour?: number;
  /** For a fresh scout of the opponent; without it the last saved snapshot is used. */
  ea?: EaApi;
  fetch?: typeof fetch;
  loadEcl?: () => Promise<EclData>;
  writeIntro?: (facts: string) => Promise<string | null>;
  /** Draws the PNGs to attach; defaults to the matchup and table images. */
  renderImages?: (facts: EclPreviewFacts) => Promise<{ name: string; data: Buffer }[]>;
  /** The clip posted last with the hype line; defaults to assets/discord/ecl-hype.mp4. */
  hypeVideo?: () => Promise<Attachment | null>;
};

/**
 * One webhook message; with files, sent as multipart. Images go as plain attachments, one per message:
 * Discord shows a lone attachment bigger than an embed image or a side-by-side pair.
 */
async function sendMessage(deps: EclPreviewDeps, content: string, files: Attachment[] = []) {
  const payload = {
    content,
    allowed_mentions: { parse: [] },
    ...(files.length ? { attachments: files.map((f, i) => ({ id: i, filename: f.name })) } : {}),
  };
  let init: RequestInit;
  if (files.length) {
    const form = new FormData();
    form.append("payload_json", JSON.stringify(payload));
    files.forEach((f, i) => form.append(`files[${i}]`, new Blob([new Uint8Array(f.data)], { type: f.type ?? "image/png" }), f.name));
    init = { method: "POST", body: form };
  } else init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) };
  const res = await (deps.fetch ?? fetch)(deps.webhookUrl, init);
  if (!res.ok) throw new Error(`Discord answered ${res.status}: ${await res.text().catch(() => "")}`);
}

export type EclPreviewResult = { status: "posted" | "nothing" | "error"; key?: string; error?: string };

/** The opponent's EA club id: sportsgamer's, else a club we've played with that name, else EA's search. */
async function resolveEaId(team: SgTeam, games: GameLite[], ea: EaApi | undefined): Promise<number | null> {
  if (team.eaId) return team.eaId;
  const known = games.find((g) => sameTeamName(g.opponentName, team.name));
  if (known) return known.opponentClubId;
  if (!ea) return null;
  const r = await ea.searchClubs(team.name);
  return r.ok ? (r.data.find((c) => sameTeamName(c.name, team.name))?.clubId ?? null) : null;
}

export async function postEclPreview(deps: EclPreviewDeps): Promise<EclPreviewResult> {
  const { db, now } = deps;
  if (Number(hourFmt.format(now)) < (deps.previewHour ?? PREVIEW_HOUR)) return { status: "nothing" };

  const data = await (deps.loadEcl ?? (() => fetchEcl(ECL_LEAGUE_ID, deps.fetch)))();
  const games = await allGames(db);
  const view = buildEcl({ ...data, fetchedAt: now.toISOString() }, games, CLUB_ID, CLUB_NAME, now);
  if (!view) return { status: "nothing" };
  // Before the first puck drop only: once the games start, the preview is old news.
  const today = fixturesToday(view, now).find((t) => new Date(t.slots[0].matchup.date).getTime() > now.getTime());
  if (!today) return { status: "nothing" };

  const key = `${KEY}${dayFmt.format(now)}:${today.fixture.opponent.id}`;
  const claimed = await db.insert(discordPosts).values({ nightKey: key }).onConflictDoNothing().returning();
  if (!claimed.length) return { status: "nothing" };

  let sent = 0;
  try {
    let scout: ScoutFacts | null = null;
    // Scouting is a bonus: if EA or the database has nothing, the ECL part still goes out.
    try {
      const eaId = await resolveEaId(today.fixture.opponent, games, deps.ea);
      if (eaId) {
        if (deps.ea) await refreshClub({ db, ea: deps.ea, now: () => now }, eaId, null, []);
        const priv = deps.ea ? await deps.ea.clubMatches(eaId, "club_private") : null;
        const groupEa = new Set(view.group.teams.map((t) => t.team.eaId).filter((id) => id && id !== CLUB_ID && id !== eaId));
        // Opponents they played that aren't linked on sportsgamer still count when our games know their EA id.
        for (const t of view.group.teams) {
          if (t.team.eaId || t.team.id === view.us.id) continue;
          const g = games.find((x) => sameTeamName(x.opponentName, t.team.name));
          if (g) groupEa.add(g.opponentClubId);
        }
        const clubRows = await db.select().from(matchClubs);
        const [snapshots, theirLines] = await Promise.all([opponentSnapshotsOf(db, eaId), opponentLines(db, eaId)]);
        scout = scoutFacts({
          clubId: eaId,
          snapshot: snapshots[0] ?? null,
          storedGames: snapshots.slice(1).flatMap((x) => x.profile?.recentGames ?? []),
          eclMatchIds: new Set(view.tags.keys()),
          privateGames: priv?.ok ? priv.data : [],
          eclClubIds: groupEa,
          ourGames: games,
          ourStyle: clubRows.length ? ourAverages(clubRows, CLUB_ID) : null,
          theirLinesVsUs: theirLines,
        });
      }
    } catch (e) {
      console.log(`ecl-preview: scouting failed (${e instanceof Error ? e.message : e}), posting the ECL part only`);
    }

    const facts = eclPreviewFacts(view, data, today, scout, deps.siteUrl);
    const intro = deps.writeIntro ? await deps.writeIntro(previewFactsForWriter(facts)) : null;
    const images = await (deps.renderImages ?? (async (x: EclPreviewFacts) => (await import("@/lib/discord/previewImages")).previewImages(x)))(facts).catch(
      () => [],
    );
    const messages = eclPreviewMessages(facts, intro, { tapeImage: images.some((i) => i.name === "matchup.png") });
    for (const content of messages) {
      await sendMessage(deps, content);
      sent++;
    }
    // The pictures after the words: the matchup card, then the table.
    for (const image of images) {
      await sendMessage(deps, "", [image]);
      sent++;
    }
    // Last, the hype clip. A bonus: if it's missing or Discord refuses it, the preview still counts as posted.
    try {
      const video = await (deps.hypeVideo ?? defaultHypeVideo)();
      await sendMessage(deps, HYPE_CAPTION, video ? [video] : []);
    } catch (e) {
      console.log(`ecl-preview: hype video failed (${e instanceof Error ? e.message : e})`);
    }
    return { status: "posted", key };
  } catch (e) {
    // Released for another try, unless part of it is already in the channel (no half-repeats).
    if (!sent) await db.delete(discordPosts).where(eq(discordPosts.nightKey, key));
    return { status: "error", key, error: e instanceof Error ? e.message : String(e) };
  }
}
