// Reads the ECL league from sportsgamer.gg. Its pages are public and carry their data as
// JSON in the root element's `data-page` attribute (an Inertia app), so no login is needed.

export const SG_BASE = "https://sportsgamer.gg";
export const ECL_LEAGUE_ID = 544;

export type SgTeam = {
  id: number;
  name: string;
  abbreviation: string;
  logo: string | null;
  group: number;
  /** EA club id; 0 when the team hasn't linked one on sportsgamer. */
  eaId: number;
  /** Set when `eaId` comes from the app's own list, not sportsgamer: sportsgamer's EA import won't work for this team. */
  eaIdNotOnSg?: boolean;
};

export type SgStanding = {
  team: SgTeam;
  gp: number;
  wins: number;
  otWins: number;
  otLosses: number;
  losses: number;
  points: number;
  goalsFor: number;
  goalsAgainst: number;
  streak: string;
  /** Box score totals over the games in the table. */
  box?: { shots: number; hits: number; pim: number; ppPct: number | null; pkPct: number | null; faceoffPct: number | null };
};

export type SgGroup = { groupId: number; name: string; teams: SgStanding[] };

export type SgResult = {
  goalsHome: number;
  goalsAway: number;
  overtime: boolean;
  /** EA match id when the game was reported from EA's data; null when entered by hand or not yet. */
  eaMatchId: string | null;
  /** True once the box score is filled in (shots, hits, ...), not only a placeholder score. */
  hasStats: boolean;
  url: string | null;
};

export type SgMatchup = {
  id: number;
  date: string;
  home: SgTeam;
  away: SgTeam;
  result: SgResult | null;
};

export type SgLeague = {
  id: number;
  name: string;
  logo: string | null;
  phase: string;
  seasonEnd: string | null;
  playoffTeams: number;
  rulesUrl: string | null;
  points: { win: number; otWin: number; otLoss: number; loss: number };
};

export type EclData = {
  league: SgLeague;
  groups: SgGroup[];
  matchups: SgMatchup[];
  fetchedAt: string;
};

type Json = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

const ENTITIES: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'", "#039": "'" };

/** The JSON a sportsgamer page renders from. */
export function parsePage(html: string): Json {
  const m = html.match(/data-page="([^"]*)"/);
  if (!m) throw new Error("sportsgamer: page data not found");
  const raw = m[1].replace(/&(quot|amp|lt|gt|apos|#039);/g, (_, e: string) => ENTITIES[e]);
  return JSON.parse(raw) as Json;
}

export function toTeam(t: Json): SgTeam {
  return {
    id: num(t.id),
    name: String(t.name ?? "").replace(/\s+/g, " ").trim(),
    abbreviation: String(t.abbreviation ?? ""),
    logo: str(t.logo),
    group: num(t.group),
    eaId: num(t.eaID),
  };
}

function toLeague(l: Json): SgLeague {
  return {
    id: num(l.id),
    name: String(l.name ?? "ECL"),
    logo: str(l.logo),
    phase: String(l.phase ?? ""),
    seasonEnd: str(l.seasonEnd),
    playoffTeams: num(l.amountOfPlayoffTeams),
    rulesUrl: str(l.rules),
    points: {
      win: num(l.pointsForWin ?? 3),
      otWin: num(l.pointsForOTWin ?? 2),
      otLoss: num(l.pointsForOTLoss ?? 1),
      loss: num(l.pointsForLoss ?? 0),
    },
  };
}

function toBox(r: Json): SgStanding["box"] {
  const optional = (v: unknown) => (v == null ? null : num(v));
  const won = num(r.faceoffWins);
  const faceoffs = won + num(r.faceoffLosses);
  return {
    shots: num(r.shots),
    hits: num(r.hits),
    pim: num(r.penaltyMinutes),
    ppPct: optional(r.ppPercentage),
    pkPct: optional(r.pkPercentage),
    faceoffPct: faceoffs ? (won / faceoffs) * 100 : null,
  };
}

export function parseStandings(page: Json): { league: SgLeague; groups: SgGroup[] } {
  const props = page.props as Json;
  const league = props.league as Json;
  const names = new Map(((props.groupNames as Json[]) ?? []).map((g) => [num(g.groupID), String(g.name)]));
  const groups = ((league.groups as Json[]) ?? []).map((g) => ({
    groupId: num(g.groupId),
    name: names.get(num(g.groupId)) ?? `Group ${num(g.groupId) + 1}`,
    teams: ((g.teams as Json[]) ?? []).map((r) => ({
      team: toTeam(r.team as Json),
      gp: num(r.gamesPlayed),
      wins: num(r.wins),
      otWins: num(r.otWins),
      otLosses: num(r.otLosses),
      losses: num(r.losses),
      points: num(r.points),
      goalsFor: num(r.goalsFor),
      goalsAgainst: num(r.goalsAgainst),
      streak: String(r.currentStreak ?? ""),
      box: toBox(r),
    })),
  }));
  return { league: toLeague(league), groups };
}

export function parseSchedule(page: Json): { matchups: SgMatchup[]; points: SgLeague["points"] | null } {
  const props = page.props as Json;
  const rows = (props.matchups as Json[]) ?? [];
  const matchups = rows.map((r) => {
    const match = r.match as Json | null;
    const result = r.result as Json | null;
    return {
      id: num(r.id),
      date: String(r.date),
      home: toTeam(r.homeTeam as Json),
      away: toTeam(r.awayTeam as Json),
      result:
        match || result
          ? {
              goalsHome: num((result ?? match)!.goalsHome),
              goalsAway: num((result ?? match)!.goalsAway),
              overtime: Boolean((result ?? match)!.overtime),
              eaMatchId: match?.EAmatchID ? String(match.EAmatchID) : null,
              hasStats: (result ?? match)!.shotsHome != null,
              url: str(result?.url) ?? (match ? `${SG_BASE}/matchesnew/${num(match.matchID)}` : null),
            }
          : null,
    };
  });
  // The standings page leaves out the points rules; the schedule page's league has them.
  return { matchups, points: props.league ? toLeague(props.league as Json).points : null };
}

async function getPage(path: string, fetcher: typeof fetch): Promise<Json> {
  const res = await fetcher(`${SG_BASE}${path}`, {
    headers: { accept: "text/html", "user-agent": "Mozilla/5.0 (compatible; club-stats)" },
  });
  if (!res.ok) throw new Error(`sportsgamer ${path}: HTTP ${res.status}`);
  return parsePage(await res.text());
}

/** Standings and the full schedule (played and unplayed) of the ECL league. */
export async function fetchEcl(leagueId = ECL_LEAGUE_ID, fetcher: typeof fetch = fetch): Promise<EclData> {
  const [standings, schedule] = await Promise.all([
    getPage(`/leagues/${leagueId}/standings`, fetcher),
    getPage(`/leagues/${leagueId}/schedule?status=all`, fetcher),
  ]);
  const { league, groups } = parseStandings(standings);
  const { matchups, points } = parseSchedule(schedule);
  return { league: { ...league, points: points ?? league.points }, groups, matchups, fetchedAt: new Date().toISOString() };
}
