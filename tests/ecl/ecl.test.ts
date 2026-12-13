import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildEcl, outcomeKey } from "@/lib/ecl/model";
import { fetchEcl, parsePage, parseSchedule, parseStandings, type EclData } from "@/lib/ecl/sportsgamer";
import { game } from "../helpers/builders";

const STANDINGS = readFileSync("tests/fixtures/sportsgamer/standings-2026-12-11.html", "utf8");
const SCHEDULE = readFileSync("tests/fixtures/sportsgamer/schedule-all-2026-12-11.html", "utf8");

const fakeFetch = (async (url: string) =>
  new Response(String(url).includes("/standings") ? STANDINGS : SCHEDULE, { status: 200 })) as unknown as typeof fetch;

async function data(): Promise<EclData> {
  return { ...(await fetchEcl(544, fakeFetch)), fetchedAt: "2026-12-11T12:00:00Z" };
}

const CLUB = 56507;
const NAME = "Drop drop drop";
// Nemezido (EA 275) and Persian Pensseli (no EA id on sportsgamer).
const priv = (id: string, iso: string, extra: Parameters<typeof game>[2] = {}) =>
  game(id, iso, { matchType: "club_private", ...extra });

describe("sportsgamer parsing", () => {
  it("reads the page JSON out of the data-page attribute", () => {
    expect(parsePage(STANDINGS).component).toBe("League/Standings");
  });

  it("reads the group table", () => {
    const { league, groups } = parseStandings(parsePage(STANDINGS));
    expect(league).toMatchObject({ id: 544, phase: "regular", playoffTeams: 8 });
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe("Group B");
    expect(groups[0].teams).toHaveLength(12);
    const us = groups[0].teams.find((t) => t.team.eaId === CLUB)!;
    expect(us.team).toMatchObject({ id: 7120, name: NAME });
  });

  it("reads matchups with results and EA match ids", () => {
    const { matchups, points } = parseSchedule(parsePage(SCHEDULE));
    expect(points).toEqual({ win: 3, otWin: 2, otLoss: 1, loss: 0 });
    const reported = matchups.find((m) => m.result?.eaMatchId);
    expect(reported?.result).toMatchObject({ eaMatchId: "4878922680034", goalsHome: 5, goalsAway: 2, hasStats: true });
    // Our games against Persian Pensseli: a 0-0 placeholder with no box score yet.
    const placeholder = matchups.find((m) => m.id === 200340)!;
    expect(placeholder.result).toMatchObject({ eaMatchId: null, hasStats: false });
    expect(placeholder.home.name).toBe(NAME);
  });

  it("collapses double spaces in team names", async () => {
    const d = await data();
    expect(d.groups[0].teams.some((t) => t.team.name === "CZ JDOUCI NA SMRT SK")).toBe(true);
  });
});

describe("buildEcl", () => {
  it("lays out 11 fixtures of two games each", async () => {
    const v = buildEcl(await data(), [], CLUB, NAME)!;
    expect(v.us.id).toBe(7120);
    expect(v.group.name).toBe("Group B");
    expect(v.fixtures).toHaveLength(11);
    expect(v.fixtures.every((f) => f.slots.length === 2)).toBe(true);
    expect(v.fixtures[0].opponent.name).toBe("Persian Pensseli");
    expect(v.next?.opponent.name).toBe("Nemezido");
    // Played against Persian Pensseli, reported as 0-0 without a box score.
    expect(v.fixtures[0].slots.map((s) => s.status)).toEqual(["needs_entry", "needs_entry"]);
  });

  it("matches private games by opponent EA id, two per fixture, wherever the date moved", async () => {
    const games = [
      priv("a", "2026-12-12T19:30:00Z", { opponentClubId: 275, outcome: "W", goalsFor: 4, goalsAgainst: 1 }),
      priv("b", "2026-12-12T20:10:00Z", { opponentClubId: 275, outcome: "L", overtime: true }),
      priv("c", "2026-12-12T20:50:00Z", { opponentClubId: 275 }), // a third game: a scrim
      game("d", "2026-12-12T21:30:00Z", { opponentClubId: 275 }), // not private
    ];
    const v = buildEcl(await data(), games, CLUB, NAME)!;
    expect([...v.tags.keys()].sort()).toEqual(["a", "b"]);
    expect(v.tags.get("b")).toMatchObject({ gameNo: 2, of: 2 });
    expect(v.eaRecord).toMatchObject({ gp: 2, wins: 1, otLosses: 1, points: 4, goalsFor: 5 });
    expect(v.needsEntry.map((s) => s.game?.matchId).filter(Boolean)).toEqual(["a", "b"]);
  });

  it("adds games sportsgamer doesn't count yet to a live standing", async () => {
    const games = [
      priv("a", "2026-12-12T19:30:00Z", { opponentClubId: 275, outcome: "W", goalsFor: 4, goalsAgainst: 1 }),
      priv("b", "2026-12-12T20:10:00Z", { opponentClubId: 275, outcome: "W", overtime: true, goalsFor: 2, goalsAgainst: 1 }),
    ];
    const v = buildEcl(await data(), games, CLUB, NAME)!;
    expect(v.pending).toMatchObject({ gp: 2, wins: 1, otWins: 1, points: 5 });
    // 5 pts and +4: behind BAAAH eHockey and Nemezido (6 pts each), ahead of the 3-point teams.
    expect(v.live).toEqual({ points: 5, gp: 2, goalDiff: 4, position: 3 });
    // Nemezido lost one in overtime: 1 point on top of their 6.
    const nemezido = v.group.teams.find((t) => t.team.eaId === 275)!.team.id;
    expect(v.livePoints?.get(nemezido)).toBe(7);
    // The pending games count as games played for both sides; other teams keep sportsgamer's count.
    const row = (id: number) => v.group.teams.find((t) => t.team.id === id)!;
    expect(v.liveGp?.get(nemezido)).toBe(row(nemezido).gp + 2);
    expect(v.liveGp?.get(v.us.id)).toBe(row(v.us.id).gp + 2);
    const other = v.group.teams.find((t) => t.team.id !== nemezido && t.team.id !== v.us.id)!;
    expect(v.liveGp?.get(other.team.id)).toBe(other.gp);
  });

  it("has no live standing when sportsgamer is up to date", async () => {
    expect(buildEcl(await data(), [], CLUB, NAME)!.live).toBeNull();
  });

  it("knows Persian Pensseli's EA club, which isn't linked on sportsgamer", async () => {
    const games = [priv("p1", "2026-12-10T19:40:00Z", { opponentClubId: 25294, opponentName: "Persian Pensselit" })];
    const v = buildEcl(await data(), games, CLUB, NAME)!;
    expect(v.tags.get("p1")?.opponent).toMatchObject({ name: "Persian Pensseli", eaId: 25294 });
  });

  it("matches by a close name when the opponent has no EA id on sportsgamer", async () => {
    const games = [
      priv("f1", "2026-12-20T19:40:00Z", { opponentClubId: 999, opponentName: "Fanfreluches" }),
      priv("c1", "2026-12-21T19:40:00Z", { opponentClubId: 998, opponentName: "CZ Jdouci na smrt SK" }),
      priv("x1", "2026-12-22T19:40:00Z", { opponentClubId: 997, opponentName: "Fan" }),
    ];
    const v = buildEcl(await data(), games, CLUB, NAME)!;
    expect(v.tags.get("f1")?.opponent.name).toBe("Fanfreluche");
    expect(v.tags.get("c1")?.opponent.name).toBe("CZ JDOUCI NA SMRT SK");
    expect(v.tags.has("x1")).toBe(false);
  });

  it("doesn't match a linked team by name", async () => {
    const games = [priv("n1", "2026-12-13T19:40:00Z", { opponentClubId: 12345, opponentName: "Nemezido" })];
    expect(buildEcl(await data(), games, CLUB, NAME)!.tags.size).toBe(0);
  });

  it("ignores private games against teams outside the group and outside the season", async () => {
    const games = [
      priv("x", "2026-12-12T19:30:00Z", { opponentClubId: 123456 }),
      priv("old", "2026-10-01T19:30:00Z", { opponentClubId: 275 }),
    ];
    expect(buildEcl(await data(), games, CLUB, NAME)!.tags.size).toBe(0);
  });

  it("uses the EA match id sportsgamer reported before guessing", async () => {
    const d = await data();
    const slot = d.matchups.find((m) => m.id === 200348)!; // Nemezido, game 1
    slot.result = { goalsHome: 1, goalsAway: 3, overtime: false, eaMatchId: "ea-2", hasStats: true, url: null };
    const games = [
      priv("ea-1", "2026-12-13T19:30:00Z", { opponentClubId: 275 }),
      priv("ea-2", "2026-12-13T20:10:00Z", { opponentClubId: 275 }),
    ];
    const v = buildEcl(d, games, CLUB, NAME)!;
    expect(v.tags.get("ea-2")).toMatchObject({ gameNo: 1 });
    expect(v.tags.get("ea-1")).toMatchObject({ gameNo: 2 });
    const fx = v.fixtures.find((f) => f.opponent.name === "Nemezido")!;
    expect(fx.slots.map((s) => s.status)).toEqual(["entered", "needs_entry"]);
  });

  it("returns null when we're not in the league", async () => {
    expect(buildEcl(await data(), [], 1, "Someone else")).toBeNull();
  });
});

describe("outcomeKey", () => {
  it("splits overtime results", () => {
    expect(outcomeKey({ outcome: "W", overtime: true })).toBe("otWins");
    expect(outcomeKey({ outcome: "L", overtime: false })).toBe("losses");
  });
});
