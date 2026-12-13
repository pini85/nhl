// Posts last night's recap to Discord once per game night.
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { discordPosts } from "@/db/schema";
import { CLUB_ID } from "@/lib/config";
import { factsForWriter, nightToPost, recapFacts, recapMessage } from "@/lib/discord/recap";
import { groupGameNights, type GameNight } from "@/lib/stats/nights";
import type { GameLite } from "@/lib/stats/types";
import { allGames, extraStats, ourPlayerLines, snapshotHistory, snapshotRawAt } from "@/lib/queries/club";
import { clubFinals } from "@/lib/stats/finals";
import { allClubRows } from "@/lib/queries/opponents";
import type { RecapChartFacts } from "@/lib/discord/recapImages";
import { sendWebhook, type ImageFile } from "@/lib/discord/webhook";

export type PostDeps = {
  db: Db;
  now: Date;
  webhookUrl: string;
  siteUrl: string;
  postHour?: number;
  fetch?: typeof fetch;
  writeIntro?: (facts: string) => Promise<string | null>;
  /** Draws the PNGs to attach after the text; defaults to the night card and the players chart. */
  renderImages?: (facts: RecapChartFacts) => Promise<ImageFile[]>;
};

export type PostResult = { status: "posted" | "nothing" | "error"; nightKey?: string; error?: string };

export async function postNightRecap(deps: PostDeps): Promise<PostResult> {
  const { db, now } = deps;
  const games = await allGames(db);
  const posted = new Set((await db.select({ key: discordPosts.nightKey }).from(discordPosts)).map((r) => r.key));
  const night = nightToPost(games, now, posted, deps.postHour);
  if (!night) return { status: "nothing" };

  // Claim the night first so two runs can't both post it; released again if Discord fails.
  const claimed = await db.insert(discordPosts).values({ nightKey: night.key }).onConflictDoNothing().returning();
  if (!claimed.length) return { status: "nothing" };

  let sent = 0;
  try {
    const recap = await buildRecap(deps, games, night);
    await sendToDiscord(deps, recap.content);
    sent++;
    await sendImages(deps, recap.chart);
    return { status: "posted", nightKey: night.key };
  } catch (e) {
    // Released for another try, unless the text is already in the channel (no repeats).
    if (!sent) await db.delete(discordPosts).where(eq(discordPosts.nightKey, night.key));
    return { status: "error", nightKey: night.key, error: e instanceof Error ? e.message : String(e) };
  }
}

async function buildRecap(
  deps: Pick<PostDeps, "db" | "siteUrl" | "writeIntro">,
  games: GameLite[],
  night: GameNight,
): Promise<{ content: string; chart: RecapChartFacts }> {
  const { db } = deps;
  const start = night.games.at(-1)!.playedAt;
  const [lines, clubs, extras, history, before, after] = await Promise.all([
    ourPlayerLines(db),
    allClubRows(db),
    extraStats(db),
    snapshotHistory(db),
    snapshotRawAt(db, start),
    snapshotRawAt(db),
  ]);
  const totals = (raw: unknown) => (raw ? clubFinals(raw, []) : null);
  const finals = { before: totals(before), after: totals(after) };
  const facts = recapFacts(night, { games, lines, clubs, extras, history, ourClubId: CLUB_ID }, deps.siteUrl, finals);
  if (!facts) throw new Error(`no recap for ${night.key}`);
  const intro = deps.writeIntro ? await deps.writeIntro(factsForWriter(facts)) : null;
  const { recapChartFacts } = await import("@/lib/discord/recapImages");
  return { content: recapMessage(facts, intro), chart: recapChartFacts(night, games, lines, CLUB_ID) };
}

/** The pictures after the words, one per message. A picture that can't be drawn is skipped, not an error. */
async function sendImages(deps: Pick<PostDeps, "webhookUrl" | "fetch" | "renderImages">, chart: RecapChartFacts): Promise<void> {
  const render = deps.renderImages ?? (async (f: RecapChartFacts) => (await import("@/lib/discord/recapImages")).recapImages(f));
  const images = await render(chart).catch((e) => {
    console.log(`recap: images failed (${e instanceof Error ? e.message : e})`);
    return [];
  });
  for (const image of images) await sendWebhook(deps.webhookUrl, "", [image], deps.fetch);
}

// No @everyone or player pings from gamertags.
const sendToDiscord = (deps: Pick<PostDeps, "webhookUrl" | "fetch">, content: string) => sendWebhook(deps.webhookUrl, content, [], deps.fetch);

export const WELCOME = `👋 **Hi, I'm the Drop drop drop recap bot!**
Every morning at **8:00 CET** after a game night, I'll post a recap of last night's games here:
• the night's record and every score
• ⭐ Night MVP, three stars and the night's leaders
• 🏆 club records, milestones and awards
• 🏆 playoff (club finals) results and rounds, on finals nights
• 📈 how the night compares with the rest of the season
• 📊 graphs of every game and who did what
• 🔗 a link to the full night page on the site
No games, no post. Here's a sample using the most recent game night 👇`;

/** Test: the welcome message, then the newest night's recap. Doesn't mark anything as posted. */
export async function postSample(deps: Omit<PostDeps, "now" | "postHour">): Promise<string | null> {
  const games = await allGames(deps.db);
  const night = groupGameNights(games)[0];
  await sendToDiscord(deps, WELCOME);
  if (!night) return null;
  const recap = await buildRecap(deps, games, night);
  await sendToDiscord(deps, recap.content);
  await sendImages(deps, recap.chart);
  return night.key;
}
