// The ECL matchday post: the morning after a game night with ECL games, a post of its own next to the
// normal recap, about what the night meant in the league: results, points, the table and what's next.
import { inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { discordPosts, matchPlayers } from "@/db/schema";
import { CLUB_ID, CLUB_NAME } from "@/lib/config";
import { escapeMd, nightToPost } from "@/lib/discord/recap";
import { buildEcl, outcomeKey, type EclFixture, type EclView } from "@/lib/ecl/model";
import { ECL_LEAGUE_ID, fetchEcl, type EclData } from "@/lib/ecl/sportsgamer";
import { allGames } from "@/lib/queries/club";
import type { GameNight } from "@/lib/stats/nights";
import type { GameLite, PlayerLine } from "@/lib/stats/types";
import type { EclChartFacts } from "@/lib/discord/eclNightImages";
import { sendWebhook, type ImageFile } from "@/lib/discord/webhook";

const KEY = "ecl-night:";
const DISCORD_LIMIT = 2000;
const TZ = "Europe/Amsterdam";
/** The post goes out only on the morning right after the ECL night, before this hour (Amsterdam). */
const MORNING_END = 12;

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const hourFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" });

/** True only on the morning after the night: the night started yesterday and it's before noon today. */
export function isMorningAfter(night: GameNight, now: Date): boolean {
  const first = night.games.at(-1)!.playedAt;
  const yesterday = new Date(now.getTime() - 24 * 3_600_000);
  return dayFmt.format(first) === dayFmt.format(yesterday) && Number(hourFmt.format(now)) < MORNING_END;
}

const dateFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  weekday: "short",
  month: "short",
  day: "numeric",
});
const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Tonight's ECL games, grouped by fixture, oldest first. */
export type NightFixture = {
  fixture: EclFixture;
  games: { game: GameLite; gameNo: number }[];
};

export function eclGamesOfNight(view: EclView, night: GameNight): NightFixture[] {
  const ids = new Set(night.games.map((g) => g.matchId));
  return view.fixtures
    .map((fixture) => ({
      fixture,
      games: fixture.slots.flatMap((s, i) => (s.game && ids.has(s.game.matchId) ? [{ game: s.game, gameNo: i + 1 }] : [])),
    }))
    .filter((f) => f.games.length)
    .sort((a, b) => a.games[0].game.playedAt.getTime() - b.games[0].game.playedAt.getTime());
}

/** The group table as it stands now, with our games sportsgamer doesn't have yet counted in. */
export function liveTable(view: EclView): { id: number; name: string; points: number; gp: number; me: boolean }[] {
  const byId = new Map(view.group.teams.map((t) => [t.team.id, t]));
  const order = view.livePoints ? [...view.livePoints.keys()] : view.group.teams.map((t) => t.team.id);
  return order.map((id) => ({
    id,
    name: byId.get(id)!.team.name,
    points: view.livePoints?.get(id) ?? byId.get(id)!.points,
    gp: view.liveGp?.get(id) ?? byId.get(id)!.gp,
    me: id === view.us.id,
  }));
}

export type EclNightFacts = {
  label: string;
  fixtures: NightFixture[];
  points: number;
  record: { wins: number; otWins: number; otLosses: number; losses: number };
  position: number;
  teams: number;
  table: ReturnType<typeof liveTable>;
  playoffTeams: number;
  /** Not on sportsgamer yet, so the official table doesn't count them. */
  unreported: number;
  scorers: { name: string; goals: number; assists: number }[];
  goalie: { name: string; saves: number; shots: number } | null;
  next: { name: string; date: string; position: number; points: number } | null;
  url: string;
};

export function eclNightFacts(view: EclView, night: GameNight, lines: PlayerLine[], siteUrl: string): EclNightFacts | null {
  const fixtures = eclGamesOfNight(view, night);
  if (!fixtures.length) return null;
  const pts = {
    wins: view.league.points.win,
    otWins: view.league.points.otWin,
    otLosses: view.league.points.otLoss,
    losses: view.league.points.loss,
  };
  const record = { wins: 0, otWins: 0, otLosses: 0, losses: 0 };
  let points = 0;
  const games = fixtures.flatMap((f) => f.games.map((g) => g.game));
  for (const g of games) {
    const k = outcomeKey(g);
    record[k]++;
    points += pts[k];
  }
  const table = liveTable(view);

  // Our skaters' points and the goalie's saves, over tonight's ECL games only.
  const ids = new Set(games.map((g) => g.matchId));
  const ours = lines.filter((l) => ids.has(l.matchId) && l.clubId === CLUB_ID);
  const totals = new Map<
    string,
    {
      name: string;
      goals: number;
      assists: number;
      saves: number;
      shots: number;
    }
  >();
  for (const l of ours) {
    const t = totals.get(l.eaPlayerId) ?? {
      name: l.playerName,
      goals: 0,
      assists: 0,
      saves: 0,
      shots: 0,
    };
    t.goals += l.goals;
    t.assists += l.assists;
    if (l.position === "goalie") {
      t.saves += l.glSaves;
      t.shots += l.glShots;
    }
    totals.set(l.eaPlayerId, t);
  }
  const scorers = [...totals.values()]
    .filter((t) => t.goals + t.assists > 0)
    .sort((a, b) => b.goals + b.assists - (a.goals + a.assists) || b.goals - a.goals)
    .slice(0, 3)
    .map(({ name, goals, assists }) => ({ name, goals, assists }));
  const g = [...totals.values()].filter((t) => t.shots > 0).sort((a, b) => b.shots - a.shots)[0];

  const next = view.next;
  const nextPos = next ? table.findIndex((r) => r.id === next.opponent.id) : -1;
  return {
    label: night.label,
    fixtures,
    points,
    record,
    position: table.findIndex((r) => r.me) + 1,
    teams: table.length,
    table,
    playoffTeams: view.league.playoffTeams,
    unreported: fixtures.reduce((n, f) => n + f.fixture.slots.filter((s) => s.game && ids.has(s.game.matchId) && s.status === "needs_entry").length, 0),
    scorers,
    goalie: g ? { name: g.name, saves: g.saves, shots: g.shots } : null,
    next: next
      ? {
          name: next.opponent.name,
          date: (next.slots.find((s) => s.status === "scheduled" || s.status === "overdue") ?? next.slots[0]).matchup.date,
          position: nextPos + 1,
          points: table[nextPos]?.points ?? 0,
        }
      : null,
    url: `${siteUrl.replace(/\/$/, "")}/ecl`,
  };
}

/** Plain-text facts for the AI writer. */
export function eclFactsForWriter(f: EclNightFacts): string {
  return [
    `ECL (league) matchday: ${f.label}. Points system: regulation win 3, OT win 2, OT loss 1, loss 0.`,
    ...f.fixtures.map(
      (x) =>
        `vs ${x.fixture.opponent.name}: ${x.games.map(({ game: g, gameNo }) => `game ${gameNo} of ${x.fixture.slots.length} ${g.outcome} ${g.goalsFor}-${g.goalsAgainst}${g.overtime ? " OT" : ""}`).join("; ")}`,
    ),
    `Points earned tonight: ${f.points}`,
    `Now ${ordinal(f.position)} of ${f.teams} in the group with ${f.table[f.position - 1]?.points ?? 0} points; top ${f.playoffTeams} make the playoffs`,
    f.scorers.length ? `Top scorers in these games: ${f.scorers.map((s) => `${s.name} ${s.goals}G ${s.assists}A`).join(", ")}` : null,
    f.goalie ? `Goalie: ${f.goalie.name} ${f.goalie.saves}/${f.goalie.shots} saves` : null,
    f.next ? `Next ECL opponent: ${f.next.name}, ${ordinal(f.next.position)} with ${f.next.points} points` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function gameLine(g: GameLite, gameNo: number, of: number): string {
  const icon = g.outcome === "W" ? "✅" : g.overtime ? "🟨" : "❌";
  const what = { wins: "W", otWins: "OT W", otLosses: "OT L", losses: "L" }[outcomeKey(g)];
  return `${icon} Game ${gameNo}/${of}: **${g.goalsFor}-${g.goalsAgainst}${g.overtime ? " OT" : ""}** (${what})`;
}

/** The rows around us, with the playoff line drawn where it falls inside them. */
function tableLines(f: EclNightFacts): string[] {
  const i = f.position - 1;
  const from = Math.max(0, Math.min(i - 2, f.table.length - 5));
  const rows = f.table.slice(from, from + 5);
  const out: string[] = [];
  rows.forEach((r, j) => {
    const pos = from + j + 1;
    const team = `${escapeMd(r.name)} · ${r.points} pts`;
    out.push(r.me ? `**👉 ${pos}. ${team}**` : `\`${String(pos).padStart(2)}.\` ${team}`);
    if (pos === f.playoffTeams && pos < f.table.length && j < rows.length - 1) out.push(`┄┄ playoff line ┄┄`);
  });
  return out;
}

function playoffLine(f: EclNightFacts): string | null {
  const n = f.playoffTeams;
  if (!n || n >= f.teams) return null;
  const mine = f.table[f.position - 1].points;
  if (f.position <= n) {
    const gap = mine - f.table[n].points;
    return `🎟️ In a playoff spot, ${plural(gap, "point")} clear of ${ordinal(n + 1)}`;
  }
  const gap = f.table[n - 1].points - mine;
  return `🎯 ${gap ? `${plural(gap, "point")} behind` : "Level on points with"} ${ordinal(n)}, the last playoff spot`;
}

export function eclNightMessage(f: EclNightFacts, intro: string | null = null): string {
  const r = f.record;
  const head = [
    `🏆 **ECL matchday · ${f.label}**`,
    `**+${f.points} pts** · ${[r.wins && `${r.wins}W`, r.otWins && `${r.otWins} OTW`, r.otLosses && `${r.otLosses} OTL`, r.losses && `${r.losses}L`].filter(Boolean).join(" · ")}`,
  ];
  const results = f.fixtures.flatMap(({ fixture, games }) => [
    `**vs ${escapeMd(fixture.opponent.name)}**`,
    ...games.map(({ game, gameNo }) => gameLine(game, gameNo, fixture.slots.length)),
  ]);
  const table = [`**📊 ${f.teams ? `${ordinal(f.position)} of ${f.teams}` : "Table"}**`, ...tableLines(f), playoffLine(f)].filter((l): l is string => !!l);
  if (f.unreported) table.push(`_Counts our ${plural(f.unreported, "game")} not on sportsgamer yet; the official table catches up once they're reported._`);
  const players = [
    f.scorers.length ? `**⭐ ECL stars**` : null,
    ...f.scorers.map((s, i) => `${"⭐".repeat(3 - i)} ${escapeMd(s.name)} · ${s.goals}G ${s.assists}A`),
    f.goalie ? `🧤 ${escapeMd(f.goalie.name)} · ${f.goalie.saves}/${f.goalie.shots} saves` : null,
  ].filter((l): l is string => !!l);
  const next = f.next
    ? [
        `**⏭️ Next up**`,
        `${escapeMd(f.next.name)} (${ordinal(f.next.position)}, ${f.next.points} pts) · ${dateFmt.format(new Date(f.next.date)).replace(",", "")}`,
      ]
    : [];
  const build = (withIntro: boolean) =>
    [head, withIntro && intro ? [escapeMd(intro)] : [], results, table, players, next, [`👉 Table & fixtures: <${f.url}>`]]
      .filter((s) => s.length)
      .map((s) => s.join("\n"))
      .join("\n\n");
  const text = build(true);
  if (text.length <= DISCORD_LIMIT) return text;
  const plain = build(false);
  return plain.length <= DISCORD_LIMIT ? plain : `${plain.slice(0, DISCORD_LIMIT - 1)}…`;
}

export type EclNightDeps = {
  db: Db;
  now: Date;
  webhookUrl: string;
  siteUrl: string;
  postHour?: number;
  fetch?: typeof fetch;
  loadEcl?: () => Promise<EclData>;
  writeIntro?: (facts: string) => Promise<string | null>;
  /** Draws the PNGs to attach after the text; defaults to the table movement and the points race. */
  renderImages?: (facts: EclChartFacts) => Promise<ImageFile[]>;
};

export type EclNightResult = {
  status: "posted" | "nothing" | "error";
  nightKey?: string;
  error?: string;
};

export async function postEclNight(deps: EclNightDeps): Promise<EclNightResult> {
  const { db, now } = deps;
  const games = await allGames(db);
  const posted = new Set(
    (await db.select({ key: discordPosts.nightKey }).from(discordPosts)).flatMap((r) => (r.key.startsWith(KEY) ? [r.key.slice(KEY.length)] : [])),
  );
  const night = nightToPost(games, now, posted, deps.postHour);
  // Only the morning right after the night: a missed morning is skipped, not posted later in the day.
  if (!night || !isMorningAfter(night, now)) return { status: "nothing" };

  const data = await (deps.loadEcl ?? (() => fetchEcl(ECL_LEAGUE_ID, deps.fetch)))();
  const view = buildEcl({ ...data, fetchedAt: now.toISOString() }, games, CLUB_ID, CLUB_NAME, now);
  if (!view || !eclGamesOfNight(view, night).length) return { status: "nothing" };

  // Claim first so two runs can't both post; released again if Discord fails.
  const key = KEY + night.key;
  const claimed = await db.insert(discordPosts).values({ nightKey: key }).onConflictDoNothing().returning();
  if (!claimed.length) return { status: "nothing" };

  let sent = 0;
  try {
    const ids = night.games.map((g) => g.matchId);
    const lines = (await db.select().from(matchPlayers).where(inArray(matchPlayers.matchId, ids))) as unknown as PlayerLine[];
    const facts = eclNightFacts(view, night, lines, deps.siteUrl)!;
    const intro = deps.writeIntro ? await deps.writeIntro(eclFactsForWriter(facts)) : null;
    await sendWebhook(deps.webhookUrl, eclNightMessage(facts, intro), [], deps.fetch);
    sent++;
    // The pictures after the words, one per message. A picture that can't be drawn is skipped, not an error.
    const images = await (async () => {
      const mod = await import("@/lib/discord/eclNightImages");
      const chart = mod.eclChartFacts(view, data, night);
      return chart ? (deps.renderImages ?? mod.eclNightImages)(chart) : [];
    })().catch((e) => {
      console.log(`ecl-night: images failed (${e instanceof Error ? e.message : e})`);
      return [];
    });
    for (const image of images) await sendWebhook(deps.webhookUrl, "", [image], deps.fetch);
    return { status: "posted", nightKey: night.key };
  } catch (e) {
    // Released for another try, unless the text is already in the channel (no repeats).
    if (!sent) await db.delete(discordPosts).where(inArray(discordPosts.nightKey, [key]));
    return {
      status: "error",
      nightKey: night.key,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
