import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { discordPosts, matchClubs, matches, matchPlayers, opponentSnapshots } from "@/db/schema";
import { toClubSummary, type EaApi } from "@/lib/ea/api";
import { toRosterMember } from "@/lib/ea/normalize";
import type { EaMatch } from "@/lib/ea/schemas";
import { boxScoreLeaders, HYPE_CAPTION, postEclPreview } from "@/lib/discord/eclPreview";
import { fetchEcl } from "@/lib/ecl/sportsgamer";
import { ZERO } from "../helpers/builders";
import { createTestDb } from "../helpers/db";

const STANDINGS = readFileSync("tests/fixtures/sportsgamer/standings-2026-12-11.html", "utf8");
const SCHEDULE = readFileSync("tests/fixtures/sportsgamer/schedule-all-2026-12-11.html", "utf8");
const sgFetch = (async (url: string) => new Response(String(url).includes("/standings") ? STANDINGS : SCHEDULE)) as unknown as typeof fetch;
// The saved schedule only has our fixtures; add Nemezido's two wins over Persian Pensseli, a team we played too.
const loadEcl = async () => {
  const d = await fetchEcl(544, sgFetch);
  const team = (name: string) => d.groups[0].teams.find((t) => t.team.name === name)!.team;
  const res = (h: number, a: number, ot = false) => ({ goalsHome: h, goalsAway: a, overtime: ot, eaMatchId: null, hasStats: true, url: null });
  d.matchups.push(
    { id: 1, date: "2026-12-09T19:00:00+00:00", home: team("Nemezido"), away: team("Persian Pensseli"), result: res(6, 2) },
    { id: 2, date: "2026-12-09T19:30:00+00:00", home: team("Persian Pensseli"), away: team("Nemezido"), result: res(2, 3, true) },
  );
  return d;
};

const NEMEZIDO = 275; // EA id; next ECL opponent, Sun Dec 13 20:30 & 21:00 Amsterdam
const BAAAH = 674; // another group team (EA id)
const ZERO_PING = 3715; // a public club we've both played
const US = 56507;

/** One EA game of `club` against `opp`, with players. */
function eaGame(id: string, at: string, club: number, opp: number, gf: number, ga: number, players: Record<string, Record<string, unknown>> = {}): EaMatch {
  return {
    matchId: id,
    timestamp: Date.parse(at) / 1000,
    clubs: {
      [club]: { score: gf, opponentScore: ga, opponentClubId: opp, result: gf > ga ? 1 : 2, shots: 30, passa: 100, passc: 80, ppg: 1, ppo: 3, details: { name: "Nemezido" } },
      [opp]: { score: ga, opponentScore: gf, opponentClubId: club, result: gf > ga ? 2 : 1, shots: 20, details: { name: opp === ZERO_PING ? "Zero Ping" : "BAAAH eHockey" } },
    },
    players: { [club]: players },
    aggregate: { [club]: { skhits: 40, skpim: 4, skfow: 30, skfol: 20 } },
  } as unknown as EaMatch;
}

const sniper = { playername: "Sniper99", position: "center", skgoals: 3, skassists: 1, playerLevel: 50 };
const wall = { playername: "BrickWall", position: "goalie", skgoals: 0, skassists: 0, glsaves: 28, glshots: 30, playerLevel: 40 };

function fakeEa(): EaApi {
  // Their last 10 public games: the newest against Zero Ping (a club we played too), the rest against strangers.
  const scores = [[3, 2], [1, 4], [5, 1], [2, 3], [4, 0], [3, 1], [2, 5], [6, 3], [4, 2]];
  const pub = [
    eaGame("p1", "2026-12-12T20:00:00Z", NEMEZIDO, ZERO_PING, 6, 1, { a: sniper, g: wall }),
    ...scores.map(([gf, ga], i) => eaGame(`p${i + 2}`, `2026-12-0${9 - i}T20:00:00Z`, NEMEZIDO, 9000 + i, gf, ga, { a: sniper, g: wall })),
  ];
  const priv = [eaGame("e1", "2026-12-09T20:00:00Z", NEMEZIDO, BAAAH, 4, 2, { a: sniper, g: wall })];
  const season = { wins: 120, losses: 60, otl: 10, currentDivision: 2, goals: 700, goalsAgainst: 500, totalGames: 190 };
  return {
    clubMatches: async (_id, type) => ({ ok: true, data: type === "club_private" ? priv : type === "gameType5" ? pub : [] }),
    seasonalStats: async () => ({ ok: false, error: { kind: "http", message: "n/a" } }) as never,
    members: async () => ({
      ok: true,
      data: [
        toRosterMember({ name: "Sniper99", favoritePosition: "center", skgp: 200, skgoals: 300, skassists: 150, skpoints: 450, skplusmin: 40, skhits: 90 }),
        toRosterMember({ name: "BrickWall", favoritePosition: "goalie", skgp: 0, glgp: 150, glsavepct: 0.781 }),
      ],
    }),
    searchClubs: async () => ({ ok: true, data: [] }),
    clubInfo: async (id) => ({ ok: true, data: toClubSummary(id, season, { name: "Nemezido" }) }),
  };
}

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  // Our ECL games against Persian Pensseli, a public loss to Zero Ping, and an old scrim against Nemezido.
  const g = (id: string, at: string, opp: number, name: string, gf: number, ga: number, type = "club_private", ot = false) =>
    db.insert(matches).values({
      matchId: id,
      playedAt: new Date(at),
      matchType: type,
      source: "full",
      opponentClubId: opp,
      opponentName: name,
      goalsFor: gf,
      goalsAgainst: ga,
      outcome: gf > ga ? "W" : "L",
      overtime: ot,
      dnf: "none",
    });
  await g("g1", "2026-12-10T19:58:00Z", 25294, "Persian Pensselit", 1, 5);
  await g("g2", "2026-12-10T20:31:00Z", 25294, "Persian Pensselit", 5, 4, "club_private", true);
  await g("z1", "2026-12-01T20:00:00Z", ZERO_PING, "Zero Ping", 2, 3, "gameType5");
  await g("n1", "2026-11-20T20:00:00Z", NEMEZIDO, "Nemezido", 3, 4, "gameType5");
  const club = (matchId: string, clubId: number, name: string, score: number) => ({
    matchId, clubId, name, crestAssetId: null, division: 2, score, shots: 25, hits: 30, pim: 6, passAttempts: 100, passCompletions: 75, ppg: 1, ppo: 4, faceoffWins: 20, faceoffLosses: 25, toaSeconds: 400, memberString: null,
  });
  await db.insert(matchClubs).values([club("z1", US, "Drop drop drop", 2), club("z1", ZERO_PING, "Zero Ping", 3)]);
  await db.insert(matchPlayers).values({
    ...ZERO, matchId: "n1", eaPlayerId: "s", playerName: "Sniper99", clubId: NEMEZIDO, goals: 2, assists: 1, dnf: false,
    shotAttempts: 0, faceoffWins: 0, faceoffLosses: 0, possessionSeconds: 0, penaltiesDrawn: 0, deflections: 0, saucerPasses: 0, glSavePct: 0, glPokeChecks: 0, playerLevel: 1, platform: null,
  });
});

const ok = () => vi.fn(async () => new Response(null, { status: 204 }));
const deps = (fetch: ReturnType<typeof ok>, now: string, extra: Partial<Parameters<typeof postEclPreview>[0]> = {}) => ({
  db,
  now: new Date(now),
  webhookUrl: "https://discord.test/hook",
  siteUrl: "https://site.test",
  fetch: fetch as unknown as typeof globalThis.fetch,
  loadEcl,
  ea: fakeEa(),
  renderImages: async () => [],
  hypeVideo: async () => null,
  ...extra,
});
const posted = (fetch: ReturnType<typeof ok>) =>
  fetch.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string).content as string);

describe("postEclPreview", () => {
  it("posts a scouting preview at 16:00 on ECL game day, once", async () => {
    const fetch = ok();
    const r = await postEclPreview(deps(fetch, "2026-12-13T15:05:00Z")); // 16:05 Amsterdam
    expect(r.status).toBe("posted");
    const msgs = posted(fetch);
    for (const m of msgs) expect(m.length).toBeLessThanOrEqual(2000);
    const text = msgs.join("\n\n");
    expect(text).toContain("🚨 **ECL GAME DAY: Drop drop drop vs Nemezido**");
    expect(text).toContain("Game 1 at **20:30** (away) · Game 2 at **21:00** (home)");
    expect(text).toMatch(/🔸 \*\*2nd\*\* · Nemezido · 6 pts from \d+ games?/);
    expect(text).toMatch(/🔹 \*\*\d+\w\w\*\* · \*\*Drop drop drop\*\* · \d+ pts from \d+ games?/);
    expect(text).toContain("We win both games in regulation");
    expect(text).toContain("vs Persian Pensseli: ✅ 6-2, ✅ 3-2 OT");
    expect(text).toContain("**Persian Pensseli**\n   they: ✅ 6-2, ✅ 3-2 OT\n   we: ❌ 1-5, ✅ 5-4 OT");
    // Scouting from EA
    expect(text).toContain("⚔️ **Against us:** 1 game, we're 0-1");
    expect(text).toContain("   Nov 20 · ❌ 3-4 · public");
    expect(text).toContain("Tale of the tape");
    expect(text).toContain("**Zero Ping** · they: ✅ 6-1 · we: 0-1 (goal diff -1)");
    expect(text).toContain("In their ECL games (1 box score):\n• **Sniper99** (C): 3G 1A in 1 game");
    expect(text).toContain("• 🧤 **BrickWall** (G): .933 save %");
    expect(text).toContain("Scored against us before:\n• **Sniper99** (C): 2G 1A in 1 game");
    expect(text).toContain("• Main goalie: **BrickWall** (G), .781 save %");
    expect(text).toContain("<https://site.test/clubs/275>");

    expect((await postEclPreview(deps(fetch, "2026-12-13T16:05:00Z"))).status).toBe("nothing");
    expect(fetch).toHaveBeenCalledTimes(msgs.length);
  });

  it("stays quiet before 16:00, on days without ECL, and once the games started", async () => {
    const fetch = ok();
    expect((await postEclPreview(deps(fetch, "2026-12-13T13:30:00Z"))).status).toBe("nothing"); // 14:30
    expect((await postEclPreview(deps(fetch, "2026-12-14T15:05:00Z"))).status).toBe("nothing"); // no ECL that day
    expect((await postEclPreview(deps(fetch, "2026-12-13T19:45:00Z"))).status).toBe("nothing"); // game 1 under way
    expect(fetch).not.toHaveBeenCalled();
  });

  it("still posts the ECL part when EA scouting fails", async () => {
    const fetch = ok();
    const broken = { ...fakeEa(), clubInfo: async () => { throw new Error("EA down"); } } as EaApi;
    expect((await postEclPreview(deps(fetch, "2026-12-13T15:05:00Z", { ea: broken }))).status).toBe("posted");
    expect(posted(fetch).join("\n")).toContain("ECL GAME DAY");
  });

  it("lets the next run try again when Discord fails", async () => {
    const fail = vi.fn(async () => new Response("nope", { status: 500 }));
    expect((await postEclPreview(deps(fail, "2026-12-13T15:05:00Z"))).status).toBe("error");
    expect(await db.select().from(discordPosts)).toEqual([]);
    expect((await postEclPreview(deps(ok(), "2026-12-13T16:05:00Z"))).status).toBe("posted");
  });
});

describe("hype video", () => {
  it("closes the preview with the clip and the hype line", async () => {
    const fetch = ok();
    const r = await postEclPreview(deps(fetch, "2026-12-13T15:05:00Z", { hypeVideo: undefined })); // the real clip
    expect(r.status).toBe("posted");
    const last = (fetch.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as FormData;
    expect(JSON.parse(last.get("payload_json") as string)).toMatchObject({ content: HYPE_CAPTION, attachments: [{ id: 0, filename: "ecl-hype.mp4" }] });
    const file = last.get("files[0]") as File;
    expect(file.type).toBe("video/mp4");
    expect(file.size).toBeLessThan(10 * 1024 * 1024); // Discord's upload limit on an unboosted server
  });

  it("still counts as posted when Discord refuses the clip", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => new Response(null, { status: init.body instanceof FormData ? 413 : 204 }));
    const video = async () => ({ name: "ecl-hype.mp4", data: Buffer.from("x"), type: "video/mp4" });
    const r = await postEclPreview(deps(fetch as unknown as ReturnType<typeof ok>, "2026-12-13T15:05:00Z", { hypeVideo: video }));
    expect(r.status).toBe("posted");
  });
});

describe("their stored games", () => {
  it("adds games from older snapshots, so more clubs we both played show up", async () => {
    // An older snapshot (EA has since dropped this game from its last 5): they beat Persian Pensselit, a club we played.
    await db.insert(opponentSnapshots).values({
      clubId: NEMEZIDO,
      takenAt: new Date("2026-12-05T12:00:00Z"),
      name: "Nemezido",
      raw: {},
      profile: {
        matches: 1,
        avg: { shots: 0, hits: 0, pim: 0, faceoffPct: 0, passPct: 0, goalsFor: 0, goalsAgainst: 0 },
        recentGames: [
          { matchId: "old1", playedAt: "2026-12-04T20:00:00Z", opponentClubId: 25294, opponentName: "Persian Pensselit", goalsFor: 7, goalsAgainst: 0, outcome: "W", overtime: false, dnf: "none" },
        ],
        humanGoalieShare: 1,
        lineup: [],
        platforms: {},
        avgPlayerLevel: 0,
        usualHourCet: null,
      },
    });
    const fetch = ok();
    await postEclPreview(deps(fetch, "2026-12-13T15:05:00Z"));
    const text = posted(fetch).join("\n");
    expect(text).toContain("**Persian Pensselit** · they: ✅ 7-0 · we: 1-1 (goal diff -3)");
    expect(text).toContain("**🧭 Public clubs we've both played** (2)");
  });
});

describe("preview images", () => {
  it("posts the matchup and table images after the text, one per message", async () => {
    const fetch = ok();
    const { previewImages } = await import("@/lib/discord/previewImages");
    const r = await postEclPreview(deps(fetch, "2026-12-13T15:05:00Z", { renderImages: previewImages }));
    expect(r.status).toBe("posted");
    const bodies = fetch.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].body);
    const text = bodies.filter((b) => typeof b === "string").map((b) => JSON.parse(b as string).content as string);
    const forms = bodies.filter((b): b is FormData => b instanceof FormData);
    expect(text.join("\n")).toContain("ECL GAME DAY");
    expect(text.join("\n")).not.toContain("Tale of the tape"); // drawn in the image instead
    expect(bodies.indexOf(forms[0])).toBe(text.length - 1); // images come after all the text but the hype line
    expect(text.at(-1)).toBe(HYPE_CAPTION);
    expect(bodies.at(-1)).toBe(bodies.find((b) => typeof b === "string" && b.includes("Droooooop")));
    const names: string[] = [];
    for (const form of forms) {
      const file = form.get("files[0]") as File;
      names.push(file.name);
      const bytes = Buffer.from(await file.arrayBuffer());
      expect(bytes.subarray(1, 4).toString()).toBe("PNG");
      if (process.env.PREVIEW_OUT) (await import("node:fs")).writeFileSync(`${process.env.PREVIEW_OUT}/${file.name}`, bytes);
    }
    expect(names).toEqual(["matchup.png", "table.png"]);
    if (process.env.PREVIEW_OUT) (await import("node:fs")).writeFileSync(`${process.env.PREVIEW_OUT}/msgs.json`, JSON.stringify(text));
  }, 30_000);
});

describe("boxScoreLeaders", () => {
  it("only counts games against the given clubs", () => {
    const games = [eaGame("a", "2026-12-01T20:00:00Z", NEMEZIDO, BAAAH, 4, 2, { a: sniper }), eaGame("b", "2026-12-02T20:00:00Z", NEMEZIDO, ZERO_PING, 9, 0, { a: sniper })];
    const r = boxScoreLeaders(games, NEMEZIDO, new Set([BAAAH]));
    expect(r.games).toBe(1);
    expect(r.scorers).toEqual([{ name: "Sniper99", position: "C", gp: 1, goals: 3, assists: 1 }]);
  });
});
