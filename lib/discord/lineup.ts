// Tonight's lineup: the admin picks who plays where, and it goes to Discord as a message plus a rink picture.
// Each player can carry a Discord handle (shown on the picture) and a Discord user id (so the post pings them).
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { discordHandles } from "@/db/schema";
import { sendWebhook, type ImageFile } from "@/lib/discord/webhook";
import { type Handle, MAX_BENCH, SLOTS, type SlotKey } from "@/lib/discord/lineupSlots";

export { MAX_BENCH, SLOTS, type Handle, type SlotKey };

const DISCORD_ID = /^\d{17,20}$/;

export const cleanHandle = (s: string | undefined) => (s ?? "").trim().replace(/^@+/, "").replace(/\s+/g, " ").slice(0, 32);
export const cleanDiscordId = (s: string | undefined) => {
  const v = (s ?? "").trim().replace(/^<@!?/, "").replace(/>$/, "");
  return DISCORD_ID.test(v) ? v : "";
};

const player = z.object({
  // An EA player id, or "discord:<gamertag>" for someone from our Discord who has no games for us yet.
  eaPlayerId: z.string().regex(/^(\d{1,20}|discord:[\w.-]{1,40})$/).optional(),
  name: z.string().trim().min(1).max(40),
  handle: z.string().max(40).optional().transform(cleanHandle),
  discordId: z.string().max(40).optional().transform(cleanDiscordId),
});
export type LineupPlayer = z.input<typeof player>;
type CleanPlayer = z.output<typeof player>;

const lineupSchema = z.object({
  when: z.string().trim().max(40).default(""),
  note: z.string().trim().max(300).default(""),
  slots: z.object(Object.fromEntries(SLOTS.map((s) => [s.key, player.optional()])) as Record<SlotKey, z.ZodOptional<typeof player>>),
  bench: z.array(player).max(MAX_BENCH).default([]),
});
export type Lineup = z.input<typeof lineupSchema>;
export type CleanLineup = z.output<typeof lineupSchema>;

/** Checks and tidies a lineup from the form. Null when it isn't a lineup or nobody is in it. */
export function parseLineup(input: unknown): CleanLineup | null {
  const r = lineupSchema.safeParse(input);
  if (!r.success) return null;
  const filled = SLOTS.some((s) => r.data.slots[s.key]) || r.data.bench.length > 0;
  return filled ? r.data : null;
}

const everyoneIn = (l: CleanLineup) => [...SLOTS.map((s) => l.slots[s.key]), ...l.bench].filter((p): p is CleanPlayer => !!p);

const mention = (p: CleanPlayer) => (p.discordId ? ` · <@${p.discordId}>` : p.handle ? ` · @${plain(p.handle)}` : "");
// Gamertags go in as plain text: no markdown tricks or pings from a name.
const plain = (s: string) => s.replace(/[\\*_~`|<>]/g, (c) => `\\${c}`);

export function lineupMessage(l: CleanLineup): { content: string; userIds: string[] } {
  const rows: string[] = [`🏒 **Tonight's lineup**${l.when ? ` · ${plain(l.when)}` : ""}`, ""];
  for (const s of SLOTS) {
    const p = l.slots[s.key];
    rows.push(`\`${s.key.padEnd(2)}\` ${p ? `**${plain(p.name)}**${mention(p)}` : "_open_"}`);
  }
  if (l.bench.length) rows.push("", `🪑 **Bench:** ${l.bench.map((p) => `${plain(p.name)}${mention(p)}`).join(", ")}`);
  if (l.note) rows.push("", plain(l.note));
  const userIds = [...new Set(everyoneIn(l).map((p) => p.discordId).filter(Boolean))];
  return { content: rows.join("\n").slice(0, 2000), userIds };
}

let ready: Promise<unknown> | null = null;
/** The table appears on first use, so the lineup works before anyone runs migrations. */
function ensureHandles(db: Db) {
  ready ??= db
    .execute(
      sql`CREATE TABLE IF NOT EXISTS "discord_handles" ("ea_player_id" text PRIMARY KEY NOT NULL, "handle" text NOT NULL, "discord_id" text, "updated_at" timestamp with time zone DEFAULT now() NOT NULL)`,
    )
    .catch((e) => {
      ready = null;
      throw e;
    });
  return ready;
}

export async function loadHandles(db: Db): Promise<Record<string, Handle>> {
  await ensureHandles(db);
  const rows = await db.select().from(discordHandles);
  return Object.fromEntries(rows.map((r) => [r.eaPlayerId, { handle: r.handle, discordId: r.discordId ?? "" }]));
}

/** Remembers each roster player's Discord name for next time. */
export async function saveHandles(db: Db, l: CleanLineup): Promise<void> {
  await ensureHandles(db);
  for (const p of everyoneIn(l).filter((p) => p.eaPlayerId)) {
    if (!p.handle && !p.discordId) continue;
    const values = { eaPlayerId: p.eaPlayerId!, handle: p.handle, discordId: p.discordId || null, updatedAt: new Date() };
    await db.insert(discordHandles).values(values).onConflictDoUpdate({ target: discordHandles.eaPlayerId, set: values });
  }
}

export type LineupResult = { status: "posted" | "error"; detail?: string };

/** Players who'll show an @name but won't get a ping: Discord only pings by user id. */
export function unpinged(l: CleanLineup): string[] {
  return everyoneIn(l)
    .filter((p) => !p.discordId)
    .map((p) => p.name);
}

/**
 * Fills in missing user ids from the Discord names, with a bot that's in our server
 * (DISCORD_BOT_TOKEN + DISCORD_GUILD_ID). A webhook can't turn "@name" into a ping by itself.
 * Matches the username, display name or server nickname exactly (case aside); anything unsure stays as it was.
 */
export async function resolveDiscordIds(
  l: CleanLineup,
  deps: { token: string; guildId: string; fetch?: typeof fetch },
): Promise<CleanLineup> {
  const fetcher = deps.fetch ?? fetch;
  const found = new Map<string, string>();
  const lookup = async (handle: string) => {
    const key = handle.toLowerCase();
    if (found.has(key)) return found.get(key)!;
    const url = `https://discord.com/api/v10/guilds/${deps.guildId}/members/search?query=${encodeURIComponent(handle)}&limit=10`;
    const res = await fetcher(url, { headers: { authorization: `Bot ${deps.token}` } });
    if (!res.ok) throw new Error(`Discord member search answered ${res.status}: ${await res.text().catch(() => "")}`);
    const members = (await res.json()) as { nick?: string | null; user: { id: string; username: string; global_name?: string | null } }[];
    const names = (m: (typeof members)[number]) => [m.user.username, m.user.global_name, m.nick].filter(Boolean).map((n) => n!.toLowerCase());
    const hits = members.filter((m) => names(m).includes(key));
    const id = hits.length === 1 ? cleanDiscordId(hits[0].user.id) : "";
    found.set(key, id);
    return id;
  };
  const fill = async (p: CleanPlayer | undefined) => (p && p.handle && !p.discordId ? { ...p, discordId: await lookup(p.handle) } : p);
  const slots = { ...l.slots };
  for (const s of SLOTS) slots[s.key] = await fill(l.slots[s.key]);
  const bench: CleanPlayer[] = [];
  for (const p of l.bench) bench.push((await fill(p))!);
  return { ...l, slots, bench };
}

/** One message: the lineup text, with the rink picture attached. Pings only the players in it. */
export async function postLineup(deps: { webhookUrl: string; lineup: CleanLineup; image: ImageFile | null; fetch?: typeof fetch }): Promise<LineupResult> {
  const { content, userIds } = lineupMessage(deps.lineup);
  try {
    await sendWebhook(deps.webhookUrl, content, deps.image ? [deps.image] : [], deps.fetch, { parse: [], users: userIds });
    return { status: "posted" };
  } catch (e) {
    return { status: "error", detail: e instanceof Error ? e.message : String(e) };
  }
}
