// "Report it on sportsgamer" reminders for ECL games. The winning team reports each game there
// (rules 12.1), right after playing (12.2), and a game nobody reports gives no points to either team.
import { inArray, like } from "drizzle-orm";
import type { Db } from "@/db/client";
import { discordPosts, matchPlayers } from "@/db/schema";
import { CLUB_ID, CLUB_NAME } from "@/lib/config";
import { escapeMd } from "@/lib/discord/recap";
import { buildEcl, type EclSlot, type EclView } from "@/lib/ecl/model";
import { ECL_LEAGUE_ID, SG_BASE, fetchEcl, type EclData, type SgTeam } from "@/lib/ecl/sportsgamer";
import { allGames } from "@/lib/queries/club";
import { threeStars } from "@/lib/stats/nights";
import type { GameLite, PlayerLine } from "@/lib/stats/types";

const MINUTE = 60_000;
/** Wait this long after our last game, so one message covers the whole fixture. */
const QUIET_MS = 40 * MINUTE;
/** Don't remind about old games (first deploy, or the collector was down). */
const MAX_AGE_MS = 3 * 24 * 60 * MINUTE;
const KEY = "ecl-report:";

export const reportUrl = (sgTeamId: number) => `${SG_BASE}/leagues/${ECL_LEAGUE_ID}/matches/create?team=${sgTeamId}&refresh=1`;

export type ReminderGame = { slot: EclSlot & { game: GameLite }; opponent: SgTeam; gameNo: number; of: number; stars: { name: string; ours: boolean }[] };

/** Our ECL games that sportsgamer doesn't have the stats for yet and that we haven't reminded about. */
export function gamesToRemind(view: EclView, games: GameLite[], sent: Set<string>, now: Date): Omit<ReminderGame, "stars">[] {
  const last = Math.max(...games.map((g) => g.playedAt.getTime()));
  if (now.getTime() - last < QUIET_MS) return []; // still playing
  return view.fixtures.flatMap((f) =>
    f.slots.flatMap((s, i) => {
      const g = s.game;
      if (!g || s.status !== "needs_entry" || sent.has(KEY + g.matchId)) return [];
      if (now.getTime() - g.playedAt.getTime() > MAX_AGE_MS) return [];
      return [{ slot: s as EclSlot & { game: GameLite }, opponent: f.opponent, gameNo: i + 1, of: f.slots.length }];
    }),
  );
}

export function reminderMessage(items: ReminderGame[], us: SgTeam, siteUrl: string): string {
  const out = ["🏒 **ECL: put these on sportsgamer**"];
  for (const { slot, opponent, gameNo, of, stars } of items) {
    const g = slot.game;
    const won = g.outcome === "W";
    const icon = won ? "✅" : g.overtime ? "🟨" : "❌";
    const score = `**${g.goalsFor}-${g.goalsAgainst}${g.overtime ? " OT" : ""}**`;
    const who = won ? "we won, so **we report it**" : `${escapeMd(opponent.name)} won, so they report it`;
    out.push(`${icon} ${score} vs ${escapeMd(opponent.name)} (game ${gameNo} of ${of}): ${who}`);
    if (won && stars.length) out.push(`   ⭐ Stars from our box score: ${stars.map((s) => escapeMd(s.name) + (s.ours ? "" : ` (${escapeMd(opponent.name)})`)).join(", ")}`);
  }
  if (items.some((i) => i.slot.game.outcome === "W")) {
    out.push(`👉 Report: <${reportUrl(us.id)}> (Team tools → Add match (EA API). A game can take up to an hour to show up there.)`);
  }
  const unlinked = new Map<number, { team: SgTeam; eaId: number }>();
  for (const i of items) {
    if (i.opponent.eaId === 0 || i.opponent.eaIdNotOnSg) unlinked.set(i.opponent.id, { team: i.opponent, eaId: i.slot.game.opponentClubId });
  }
  for (const { team, eaId } of unlinked.values()) {
    out.push(
      `⚠️ ${escapeMd(team.name)} has no EA club linked on sportsgamer, so the EA import won't offer these games ("Matchup doesn't exist" / "Wrong home/away"). ` +
        `Ask them to link EA club ${eaId}, or ask sportsgamer support to, before reporting.`,
    );
  }
  out.push(`Unreported games give no points to either team. Live table: <${siteUrl}/ecl>`);
  return out.join("\n");
}

export type EclReminderDeps = {
  db: Db;
  now: Date;
  webhookUrl: string;
  siteUrl: string;
  fetch?: typeof fetch;
  loadEcl?: () => Promise<EclData>;
};

export type EclReminderResult = { status: "posted" | "nothing" | "error"; matchIds?: string[]; error?: string };

export async function postEclReminders(deps: EclReminderDeps): Promise<EclReminderResult> {
  const { db, now } = deps;
  const games = await allGames(db);
  if (!games.length) return { status: "nothing" };
  const data = await (deps.loadEcl ?? (() => fetchEcl(ECL_LEAGUE_ID, deps.fetch)))();
  const view = buildEcl({ ...data, fetchedAt: now.toISOString() }, games, CLUB_ID, CLUB_NAME, now);
  if (!view) return { status: "nothing" };

  const sent = new Set(
    (await db.select({ key: discordPosts.nightKey }).from(discordPosts).where(like(discordPosts.nightKey, `${KEY}%`))).map((r) => r.key),
  );
  const todo = gamesToRemind(view, games, sent, now);
  if (!todo.length) return { status: "nothing" };

  // Claim first so two runs can't both post; released again if Discord fails.
  const keys = todo.map((t) => KEY + t.slot.game.matchId);
  const claimed = await db.insert(discordPosts).values(keys.map((nightKey) => ({ nightKey }))).onConflictDoNothing().returning();
  const mine = new Set(claimed.map((c) => c.nightKey));
  const items = todo.filter((t) => mine.has(KEY + t.slot.game.matchId));
  if (!items.length) return { status: "nothing" };

  const lines = (await db
    .select()
    .from(matchPlayers)
    .where(inArray(matchPlayers.matchId, items.map((i) => i.slot.game.matchId)))) as unknown as PlayerLine[];
  const withStars: ReminderGame[] = items.map((i) => ({
    ...i,
    stars: threeStars(lines.filter((l) => l.matchId === i.slot.game.matchId)).map((l) => ({ name: l.playerName, ours: l.clubId === CLUB_ID })),
  }));

  try {
    const res = await (deps.fetch ?? fetch)(deps.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: reminderMessage(withStars, view.us, deps.siteUrl), allowed_mentions: { parse: [] } }),
    });
    if (!res.ok) throw new Error(`Discord answered ${res.status}: ${await res.text().catch(() => "")}`);
    return { status: "posted", matchIds: items.map((i) => i.slot.game.matchId) };
  } catch (e) {
    await db.delete(discordPosts).where(inArray(discordPosts.nightKey, [...mine]));
    return { status: "error", error: e instanceof Error ? e.message : String(e) };
  }
}
