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
  "🚨 **PUCK DROP, YOU WORTHLESS SACKS OF SHIT.** Dressing room. Now. Anyone not there in 60 seconds plays goalie naked with a pool noodle.",
  "🔔 Countdown's dead, just like your career. Wipe the Cheeto dust off your sausage fingers and **get your fat ass in the fucking lobby.**",
  "🧻 I don't give a shit if you're mid-dump. Pinch it off, skip the hand wash, and **drag your ass into the dressing room NOW.**",
  "🍺 Chug whatever's in your hand, puke if you have to, then haul your hungover carcass into the dressing room. **We drop the puck NOW.**",
  "💀 Not in the dressing room yet? Then uninstall the game, sell your controller and go explain to your family why you're like this.",
  "🥅 Jocks on, brains off, mouths shut. **Dressing room. NOW.** Last one in gets benched, roasted, and blamed for every goal against this year.",
  "📢 Your partner can wait. Your boss can wait. Your dignity fucked off years ago. **Get your sorry ass in the dressing room.**",
  "🐢 My dead grandma gets her gear on faster than you useless clowns, and she's been in the ground six years. **MOVE.**",
  "😤 Stop scrolling, stop snacking, stop being a walking disappointment. **Dressing room. Right fucking now.**",
  "🧠 The countdown hit zero, which is also your hockey IQ, your plus/minus and your sex appeal. **Get in the fucking lobby.**",
  "🚑 If you're not in the dressing room in one minute, I'm assuming you're dead. And honestly? Fine. We'll find a better player in the guest pool.",
  "🔥 Puck's dropping, you soft-handed, pylon-skating, pass-to-the-other-team bastards. **Dressing room. NOW.** Don't make me come get you.",
];

/** The message: one of the lines above, the ECL opponent if there is one, and the lineup's pings. */
export function bellMessage(opponent: string, userIds: string[], random = Math.random): string {
  const rows = [BELLS[Math.floor(random() * BELLS.length) % BELLS.length]];
  if (opponent) rows.push(`🆚 **${opponent.replace(/[\\*_~`|<>]/g, (c) => `\\${c}`)}** are already in the lobby, stretching their groins and laughing at your shitty stats. ECL points on the line. Lose this and you're all walking home. 🏆`);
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
