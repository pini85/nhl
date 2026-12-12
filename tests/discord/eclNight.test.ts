import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { discordPosts, matches, matchPlayers } from "@/db/schema";
import { postEclNight } from "@/lib/discord/eclNight";
import { eclNightImages } from "@/lib/discord/eclNightImages";
import { fetchEcl } from "@/lib/ecl/sportsgamer";
import { ZERO } from "../helpers/builders";
import { createTestDb } from "../helpers/db";

const STANDINGS = readFileSync("tests/fixtures/sportsgamer/standings-2026-12-11.html", "utf8");
const SCHEDULE = readFileSync("tests/fixtures/sportsgamer/schedule-all-2026-12-11.html", "utf8");
const sgFetch = (async (url: string) => new Response(String(url).includes("/standings") ? STANDINGS : SCHEDULE)) as unknown as typeof fetch;
const loadEcl = () => fetchEcl(544, sgFetch);

let db: Db;
const insertGame = (g: { id: string; at: string; gf: number; ga: number; ot: boolean; opp?: number }) =>
  db.insert(matches).values({
    matchId: g.id,
    playedAt: new Date(g.at),
    matchType: "club_private",
    source: "full",
    opponentClubId: g.opp ?? 25294,
    opponentName: g.opp ? "Zero Ping" : "Persian Pensselit",
    goalsFor: g.gf,
    goalsAgainst: g.ga,
    outcome: g.gf > g.ga ? "W" : "L",
    overtime: g.ot,
    dnf: "none",
  });
const line = (
  matchId: string,
  id: string,
  name: string,
  clubId: number,
  goals: number,
  assists: number,
  extra: Partial<typeof ZERO> & { position?: string } = {},
) => ({
  ...ZERO,
  matchId,
  eaPlayerId: id,
  playerName: name,
  clubId,
  goals,
  assists,
  dnf: false,
  shotAttempts: 0,
  faceoffWins: 0,
  faceoffLosses: 0,
  possessionSeconds: 0,
  penaltiesDrawn: 0,
  deflections: 0,
  saucerPasses: 0,
  glSavePct: 0,
  glPokeChecks: 0,
  playerLevel: 1,
  platform: null,
  ...extra,
});

beforeEach(async () => {
  db = await createTestDb();
  // Both ECL games against Persian Pensseli (EA club 25294), then a scrim against Zero Ping.
  await insertGame({ id: "g1", at: "2026-12-10T19:58:00Z", gf: 1, ga: 5, ot: false });
  await insertGame({ id: "g2", at: "2026-12-10T20:31:00Z", gf: 5, ga: 4, ot: true });
  await insertGame({ id: "g3", at: "2026-12-10T21:36:00Z", gf: 2, ga: 8, ot: false, opp: 3715 });
  await db
    .insert(matchPlayers)
    .values([
      line("g1", "1", "puck_control", 56507, 1, 0),
      line("g2", "1", "puck_control", 56507, 2, 2),
      line("g2", "2", "ThePooker", 56507, 1, 3),
      line("g2", "5", "Wall", 56507, 0, 0, { position: "goalie", glSaves: 20, glShots: 24 }),
      line("g2", "3", "terapiakaynti", 25294, 3, 0),
      line("g3", "2", "ThePooker", 56507, 4, 0),
    ]);
});

const ok = () => vi.fn(async () => new Response(null, { status: 204 }));
const deps = (
  fetch: ReturnType<typeof ok>,
  now = "2026-12-11T07:30:00Z",
  writeIntro?: (f: string) => Promise<string | null>,
  renderImages?: typeof eclNightImages,
) => ({
  db,
  now: new Date(now),
  webhookUrl: "https://discord.test/hook",
  siteUrl: "https://site.test",
  fetch: fetch as unknown as typeof globalThis.fetch,
  loadEcl,
  writeIntro,
  renderImages: renderImages ?? (async () => []),
});
const content = (fetch: ReturnType<typeof ok>) => JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).content as string;

describe("postEclNight", () => {
  it("posts the ECL matchday once, the morning after", async () => {
    const fetch = ok();
    expect(await postEclNight(deps(fetch))).toEqual({ status: "posted", nightKey: "2026-12-10" });
    const text = content(fetch);
    expect(text).toContain("🏆 **ECL matchday · Thu Dec 10**");
    expect(text).toContain("**+2 pts** · 1 OTW · 1L");
    expect(text).toContain("**vs Persian Pensseli**");
    expect(text).toContain("❌ Game 1/2: **1-5** (L)");
    expect(text).toContain("✅ Game 2/2: **5-4 OT** (OT W)");
    expect(text).toContain("⭐⭐⭐ puck\\_control · 3G 2A"); // ECL games only: the scrim's 4 goals don't count
    expect(text).toContain("⭐⭐ ThePooker · 1G 3A");
    expect(text).toContain("🧤 Wall · 20/24 saves");
    expect(text).toContain("**👉 7. Drop drop drop · 2 pts**");
    expect(text).toContain("┄┄ playoff line ┄┄");
    expect(text).toContain("Nemezido (2nd, 6 pts) · Sun Dec 13");
    expect(text).toContain("not on sportsgamer yet");
    expect(text).not.toContain("terapiakaynti");
    expect(text).not.toContain("Zero Ping");
    expect(text).toContain("<https://site.test/ecl>");
    expect(text.length).toBeLessThanOrEqual(2000);

    expect(await postEclNight(deps(fetch))).toEqual({ status: "nothing" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("waits for the morning", async () => {
    const fetch = ok();
    expect(await postEclNight(deps(fetch, "2026-12-11T01:00:00Z"))).toEqual({ status: "nothing" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("only posts on the morning right after, not later that day or the day after", async () => {
    const fetch = ok();
    expect(await postEclNight(deps(fetch, "2026-12-11T11:30:00Z"))).toEqual({ status: "nothing" }); // 12:30 Amsterdam
    expect(await postEclNight(deps(fetch, "2026-12-11T17:05:00Z"))).toEqual({ status: "nothing" }); // evening
    expect(await postEclNight(deps(fetch, "2026-12-12T07:30:00Z"))).toEqual({ status: "nothing" }); // the next morning
    expect(fetch).not.toHaveBeenCalled();
    expect(await db.select().from(discordPosts)).toEqual([]);
  });

  it("stays quiet after a night without ECL games", async () => {
    await db.delete(matches);
    await insertGame({ id: "s1", at: "2026-12-10T20:00:00Z", gf: 3, ga: 2, ot: false, opp: 3715 });
    const fetch = ok();
    expect(await postEclNight(deps(fetch))).toEqual({ status: "nothing" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("puts the written intro on top and hands the writer the ECL facts", async () => {
    const fetch = ok();
    const writer = vi.fn<(facts: string) => Promise<string | null>>(async () => "Two points banked!");
    await postEclNight(deps(fetch, undefined, writer));
    expect(writer.mock.calls[0][0]).toContain("Points earned tonight: 2");
    expect(content(fetch).split("\n\n")[1]).toBe("Two points banked!");
  });

  it("tries again next run when Discord fails, without blocking the normal recap", async () => {
    const fail = vi.fn(async () => new Response("nope", { status: 500 }));
    expect((await postEclNight(deps(fail))).status).toBe("error");
    expect(await db.select().from(discordPosts)).toEqual([]);
    expect((await postEclNight(deps(ok()))).status).toBe("posted");
    expect((await db.select().from(discordPosts)).map((r) => r.nightKey)).toEqual(["ecl-night:2026-12-10"]);
  });
});

describe("ECL matchday images", () => {
  it("posts the table and the points race after the text, one per message", async () => {
    const fetch = ok();
    expect((await postEclNight(deps(fetch, undefined, undefined, eclNightImages))).status).toBe("posted");
    const bodies = fetch.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].body);
    expect(typeof bodies[0]).toBe("string");
    const names: string[] = [];
    for (const form of bodies.slice(1) as FormData[]) {
      const file = form.get("files[0]") as File;
      names.push(file.name);
      expect(Buffer.from(await file.arrayBuffer()).subarray(1, 4).toString()).toBe("PNG");
    }
    expect(names[0]).toBe("ecl-table.png");
  }, 30_000);
});
