// When the lineup's countdown runs out, a message tells everyone in it to get to the dressing room.
// Posting a lineup saves its puck drop here; the collector runs every ~10 minutes in the evening,
// and the run that gets within LOOKAHEAD of puck drop waits for it, then posts (once).
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { lineupBells } from "@/db/schema";
import { type CleanLineup, lineupHeadline } from "@/lib/discord/lineup";
import { dayKey } from "@/lib/discord/lineupSlots";
import { sendWebhook } from "@/lib/discord/webhook";

const MIN = 60_000;
/** How far ahead a run picks up a puck drop and waits for it (runs come about every 10-13 minutes). */
export const LOOKAHEAD = 15 * MIN;
/** A run that's late still rings this long after puck drop; later than that it's pointless. */
export const GRACE = 10 * MIN;

const ready = new WeakMap<Db, Promise<unknown>>();
/** The table appears on first use, like the Discord names, so nobody has to run a migration. */
function ensureBells(db: Db) {
  let p = ready.get(db);
  if (!p) {
    p = db
      .execute(
        sql`CREATE TABLE IF NOT EXISTS "lineup_bells" ("day" text PRIMARY KEY NOT NULL, "kickoff" timestamp with time zone NOT NULL, "opponent" text DEFAULT '' NOT NULL, "user_ids" text DEFAULT '' NOT NULL, "sent_at" timestamp with time zone, "updated_at" timestamp with time zone DEFAULT now() NOT NULL)`,
      )
      .catch((e) => {
        ready.delete(db);
        throw e;
      });
    ready.set(db, p);
  }
  return p;
}

/** Sets (or replaces) the game day's bell from a posted lineup. A lineup without a puck drop time clears it. */
export async function saveBell(db: Db, l: CleanLineup, now = new Date()): Promise<Date | null> {
  await ensureBells(db);
  const h = lineupHeadline(l, now);
  const day = l.date || dayKey(now);
  if (!h.kickoff) {
    await db.delete(lineupBells).where(eq(lineupBells.day, day));
    return null;
  }
  const players = [...Object.values(l.slots), ...l.bench].filter((p): p is NonNullable<typeof p> => !!p);
  const userIds = [...new Set(players.map((p) => p.discordId).filter(Boolean))].join(",");
  // A new puck drop still to come rings again, even if this day's bell already went.
  const values = { day, kickoff: h.kickoff, opponent: h.opponent, userIds, sentAt: h.kickoff > now ? null : now, updatedAt: now };
  await db.insert(lineupBells).values(values).onConflictDoUpdate({ target: lineupBells.day, set: values });
  return h.kickoff;
}

const BELLS = [
  "🚨 **PUCK DROP, YOU LAZY BASTARDS.** Get your sorry asses in the dressing room. Anyone not there in 60 seconds is playing goalie with no pads.",
  "🔔 Countdown's done. Wipe the Cheeto dust off your fingers, tell your mom you'll be busy, and **get in the fucking lobby.**",
  "🧻 I don't care if you're mid-shit. Finish it, skip the hand wash, and **get your ass in the dressing room NOW.**",
  "🍺 Chug it. Whatever's in your hand, chug it. Then drag your hungover carcass into the dressing room. **We're dropping the puck.**",
  "💀 If you're not in the dressing room right now, don't bother showing up. Just log off, uninstall, and think about what you've done.",
  "🥅 Jocks on, brains off. **Dressing room. NOW.** Last one in gets benched, roasted, and tagged in every loss this week.",
  "📢 Your partner can wait. Your boss can wait. Your dignity left years ago. **Get your ass in the dressing room.**",
  "🐢 My grandma gets her gear on faster than you clowns, and she's been dead for six years. **Move.**",
  "😤 Stop scrolling, stop snacking, stop being a disappointment. **Dressing room. Right fucking now.**",
  "🧠 The countdown hit zero, which is also your hockey IQ if you're still not in the lobby. **Get in here.**",
];

/** The message: one of the lines above, the ECL opponent if there is one, and the lineup's pings. */
export function bellMessage(opponent: string, userIds: string[], random = Math.random): string {
  const rows = [BELLS[Math.floor(random() * BELLS.length) % BELLS.length]];
  if (opponent) rows.push(`🆚 **${opponent.replace(/[\\*_~`|<>]/g, (c) => `\\${c}`)}** are already in the lobby stretching their groins and laughing at you. ECL points on the line, don't embarrass us. 🏆`);
  if (userIds.length) rows.push(`👉 ${userIds.map((id) => `<@${id}>`).join(" ")}`);
  return rows.join("\n");
}

export type BellResult = { status: "rang" | "nothing" | "error"; days?: string[]; error?: string };

/** Rings every bell whose puck drop is within LOOKAHEAD (waiting for it) or at most GRACE ago. */
export async function ringBells(deps: {
  db: Db;
  webhookUrl: string;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  fetch?: typeof fetch;
  random?: () => number;
}): Promise<BellResult> {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  await ensureBells(db);
  const t = now().getTime();
  const due = await db
    .select()
    .from(lineupBells)
    .where(and(isNull(lineupBells.sentAt), gte(lineupBells.kickoff, new Date(t - GRACE)), lte(lineupBells.kickoff, new Date(t + LOOKAHEAD))))
    .orderBy(lineupBells.kickoff);
  if (!due.length) return { status: "nothing" };
  const days: string[] = [];
  for (const bell of due) {
    const wait = bell.kickoff.getTime() - now().getTime();
    if (wait > 0) await sleep(wait);
    // Claim it first, so two runs can never both post it.
    const claimed = await db
      .update(lineupBells)
      .set({ sentAt: now() })
      .where(and(eq(lineupBells.day, bell.day), isNull(lineupBells.sentAt), eq(lineupBells.kickoff, bell.kickoff)))
      .returning({ day: lineupBells.day });
    if (!claimed.length) continue; // re-posted with a new time, or another run got it
    const userIds = bell.userIds.split(",").filter(Boolean);
    try {
      await sendWebhook(deps.webhookUrl, bellMessage(bell.opponent, userIds, deps.random), [], deps.fetch, { parse: [], users: userIds });
      days.push(bell.day);
    } catch (e) {
      await db.update(lineupBells).set({ sentAt: null }).where(eq(lineupBells.day, bell.day));
      return { status: "error", days, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return days.length ? { status: "rang", days } : { status: "nothing" };
}
