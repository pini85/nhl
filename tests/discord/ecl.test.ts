import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { discordPosts, matches, matchPlayers } from "@/db/schema";
import { postEclReminders, reportUrl } from "@/lib/discord/ecl";
import { fetchEcl } from "@/lib/ecl/sportsgamer";
import { ZERO } from "../helpers/builders";
import { createTestDb } from "../helpers/db";

const STANDINGS = readFileSync("tests/fixtures/sportsgamer/standings-2026-12-11.html", "utf8");
const SCHEDULE = readFileSync("tests/fixtures/sportsgamer/schedule-all-2026-12-11.html", "utf8");
const sgFetch = (async (url: string) => new Response(String(url).includes("/standings") ? STANDINGS : SCHEDULE)) as unknown as typeof fetch;
const loadEcl = () => fetchEcl(544, sgFetch);

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  // The two ECL games against Persian Pensseli ("Persian Pensselit", EA club 25294) and a scrim after.
  const games = [
    { id: "g1", at: "2026-12-10T19:58:00Z", gf: 1, ga: 5, ot: false },
    { id: "g2", at: "2026-12-10T20:31:00Z", gf: 5, ga: 4, ot: true },
    { id: "g3", at: "2026-12-10T21:36:00Z", gf: 2, ga: 8, ot: false, opp: 3715 },
  ];
  for (const g of games) {
    await db.insert(matches).values({
      matchId: g.id, playedAt: new Date(g.at), matchType: "club_private", source: "full", opponentClubId: g.opp ?? 25294, opponentName: g.opp ? "Zero Ping" : "Persian Pensselit",
      goalsFor: g.gf, goalsAgainst: g.ga, outcome: g.gf > g.ga ? "W" : "L", overtime: g.ot, dnf: "none",
    });
  }
  const line = (matchId: string, id: string, name: string, clubId: number, goals: number, assists: number) => ({
    ...ZERO, matchId, eaPlayerId: id, playerName: name, clubId, goals, assists, dnf: false, shotAttempts: 0, faceoffWins: 0, faceoffLosses: 0,
    possessionSeconds: 0, penaltiesDrawn: 0, deflections: 0, saucerPasses: 0, glSavePct: 0, glPokeChecks: 0, playerLevel: 1, platform: null,
  });
  await db.insert(matchPlayers).values([
    line("g2", "1", "puck_control", 56507, 2, 2),
    line("g2", "2", "ThePooker", 56507, 1, 3),
    line("g2", "3", "terapiakaynti", 25294, 3, 0),
    line("g2", "4", "Husus", 25294, 0, 1),
  ]);
});

const ok = () => vi.fn(async () => new Response(null, { status: 204 }));
const deps = (fetch: ReturnType<typeof ok>, now = "2026-12-10T23:00:00Z") => ({
  db, now: new Date(now), webhookUrl: "https://discord.test/hook", siteUrl: "https://site.test", fetch: fetch as unknown as typeof globalThis.fetch, loadEcl,
});
const content = (fetch: ReturnType<typeof ok>, i = 0) => JSON.parse((fetch.mock.calls[i] as unknown as [string, RequestInit])[1].body as string).content as string;

describe("postEclReminders", () => {
  it("posts once per game, says who reports, and warns about the unlinked EA club", async () => {
    const fetch = ok();
    expect(await postEclReminders(deps(fetch))).toEqual({ status: "posted", matchIds: ["g1", "g2"] });
    const text = content(fetch);
    expect(text).toContain("**1-5** vs Persian Pensseli (game 1 of 2): Persian Pensseli won, so they report it");
    expect(text).toContain("**5-4 OT** vs Persian Pensseli (game 2 of 2): we won, so **we report it**");
    expect(text).toContain("⭐ Stars from our box score: puck\\_control, ThePooker, terapiakaynti (Persian Pensseli)");
    expect(text).toContain(reportUrl(7120));
    expect(text).toContain("link EA club 25294");
    expect(text).not.toContain("Zero Ping");

    expect(await postEclReminders(deps(fetch))).toEqual({ status: "nothing" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("waits until the games are over", async () => {
    const fetch = ok();
    expect(await postEclReminders(deps(fetch, "2026-12-10T21:50:00Z"))).toEqual({ status: "nothing" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("skips old games", async () => {
    expect(await postEclReminders(deps(ok(), "2026-12-20T12:00:00Z"))).toEqual({ status: "nothing" });
  });

  it("tries again next run when Discord fails", async () => {
    const fail = vi.fn(async () => new Response("nope", { status: 500 }));
    expect((await postEclReminders(deps(fail))).status).toBe("error");
    expect(await db.select().from(discordPosts)).toEqual([]);
    expect((await postEclReminders(deps(ok()))).status).toBe("posted");
  });
});
