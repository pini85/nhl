"use server";

import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { ADMIN_PLAYER_ID, CLUB_ID } from "@/lib/config";
import { getExtraStats, getGames, getOurLines } from "@/lib/data/club";
import { getEclMatchIds } from "@/lib/data/ecl";
import { type CleanLineup, type Lineup, type LineupResult, parseLineup, postLineup, resolveDiscordIds, saveHandles, unpinged } from "@/lib/discord/lineup";
import { saveBell } from "@/lib/discord/bell";
import { clockTime } from "@/lib/discord/lineupSlots";
import { lineupStats, type StatLines } from "@/lib/discord/lineupStats";
import { postGameNightPoll, type PollResult } from "@/lib/discord/poll";
import { PLAYER_COOKIE } from "@/lib/me";

/** The admin's "post the game night poll" button. Errors are spelled out: only the admin sees them. */
export async function postPoll(): Promise<PollResult | { status: "forbidden" }> {
  const jar = await cookies();
  if (jar.get(PLAYER_COOKIE)?.value !== ADMIN_PLAYER_ID) return { status: "forbidden" };
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) return { status: "error", detail: "DISCORD_WEBHOOK_URL isn't set in Vercel. Add it, then redeploy." };
  try {
    const result = await postGameNightPoll({ db: getDb(), now: new Date(), webhookUrl });
    if (result.detail) console.error("game night poll:", result.detail);
    return result;
  } catch (e) {
    console.error("game night poll:", e);
    return { status: "error", detail: `Database error: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function isAdmin() {
  return (await cookies()).get(PLAYER_COOKIE)?.value === ADMIN_PLAYER_ID;
}

/** Each player's stats line: ECL games for an ECL lineup, public games otherwise. Blank if the data can't be read. */
async function statsFor(lineup: CleanLineup): Promise<StatLines> {
  try {
    const [lines, games, eclIds, extras] = await Promise.all([getOurLines(), getGames(), getEclMatchIds(), getExtraStats()]);
    return lineupStats({ lines, games, eclIds: new Set(eclIds), ecl: lineup.ecl, clubId: CLUB_ID, extras });
  } catch (e) {
    console.error("lineup stats:", e);
    return {};
  }
}

/** The rink picture for the lineup, so the admin sees it before posting. */
export async function previewLineup(input: Lineup): Promise<{ status: "ok"; image: string } | { status: "error" | "forbidden"; detail?: string }> {
  if (!(await isAdmin())) return { status: "forbidden" };
  const lineup = parseLineup(input);
  if (!lineup) return { status: "error", detail: "Put at least one player in the lineup." };
  try {
    const { lineupImage } = await import("@/lib/discord/lineupImage");
    const img = await lineupImage(lineup, { stats: await statsFor(lineup) });
    return { status: "ok", image: `data:image/png;base64,${img.data.toString("base64")}` };
  } catch (e) {
    console.error("lineup image:", e);
    return { status: "error", detail: `Couldn't draw the picture: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Posts tonight's lineup to Discord and remembers everyone's Discord name for next time. */
export async function postLineupAction(input: Lineup): Promise<LineupResult | { status: "forbidden" }> {
  if (!(await isAdmin())) return { status: "forbidden" };
  const parsed = parseLineup(input);
  if (!parsed) return { status: "error", detail: "Put at least one player in the lineup." };
  const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
  if (!webhookUrl) return { status: "error", detail: "DISCORD_WEBHOOK_URL isn't set in Vercel. Add it, then redeploy." };
  // With a bot in the server, missing user ids are looked up from the Discord names (and saved below).
  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  const lineup =
    token && guildId
      ? await resolveDiscordIds(parsed, { token, guildId }).catch((e) => (console.error("discord ids:", e), parsed))
      : parsed;
  await saveHandles(getDb(), lineup).catch((e) => console.error("discord handles:", e));
  // A picture that can't be drawn doesn't stop the post: the text still goes.
  const stats = await statsFor(lineup);
  const image = await import("@/lib/discord/lineupImage")
    .then((m) => m.lineupImage(lineup, { stats }))
    .catch((e) => (console.error("lineup image:", e), null));
  const result = await postLineup({ webhookUrl, lineup, image, stats });
  if (result.detail) console.error("lineup:", result.detail);
  if (result.status !== "posted") return result;
  const notes: string[] = [];
  // When the countdown runs out, everyone gets told to get to the dressing room.
  const bell = await saveBell(getDb(), lineup).catch((e) => (console.error("lineup bell:", e), undefined));
  if (bell) notes.push(`🔔 Dressing room call goes out at ${clockTime(bell)} CET.`);
  else if (bell === undefined) notes.push("Couldn't set the dressing room call.");
  const missed = unpinged(lineup);
  if (missed.length) notes.push(`Not pinged (no Discord user ID): ${missed.join(", ")}. Add their IDs below and they'll be pinged next time.`);
  return notes.length ? { ...result, detail: notes.join(" ") } : result;
}
