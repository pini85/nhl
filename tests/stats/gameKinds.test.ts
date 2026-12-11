import { describe, expect, it } from "vitest";
import { GAME_KINDS, gameKindFilter, gameKindOf, kindHasExtras } from "@/lib/stats/gameKinds";
import { playerTotals } from "@/lib/stats/players";
import { CLUB, game, line } from "../helpers/builders";

// One of each: a season game, a playoff game, an ECL game and a scrim (both private).
const games = [
  game("season", "2026-12-01T20:00:00Z"),
  game("playoff", "2026-12-02T20:00:00Z", { matchType: "gameType10", outcome: "W", goalsFor: 3 }),
  game("ecl", "2026-12-03T20:00:00Z", { matchType: "club_private", outcome: "W", overtime: true, goalsFor: 4, goalsAgainst: 3 }),
  game("scrim", "2026-12-04T20:00:00Z", { matchType: "club_private" }),
];
const eclIds = new Set(["ecl"]);
const lines = [
  line("season", "p1", "puck_control", { goals: 1, assists: 0, plusMinus: -1 }),
  line("playoff", "p1", "puck_control", { goals: 2, assists: 1, plusMinus: 2 }),
  line("ecl", "p1", "puck_control", { goals: 0, assists: 3, plusMinus: 1 }),
  line("scrim", "p1", "puck_control", { goals: 5, assists: 0, plusMinus: 0 }),
  line("ecl", "g1", "Wall", { position: "goalie", glSaves: 30, glShots: 33, glGa: 3 }),
  line("scrim", "g1", "Wall", { position: "goalie", glSaves: 10, glShots: 20, glGa: 10 }),
];
const ids = (kind: Parameters<typeof gameKindFilter>[0]) => games.filter(gameKindFilter(kind, eclIds)).map((g) => g.matchId);

describe("gameKindFilter", () => {
  it("splits games into public, ECL and private, and all of them", () => {
    expect(ids("all")).toEqual(["season", "playoff", "ecl", "scrim"]);
    expect(ids("public")).toEqual(["season", "playoff"]);
    expect(ids("ecl")).toEqual(["ecl"]);
    expect(ids("private")).toEqual(["scrim"]);
  });

  it("labels each game", () => {
    expect(games.map((g) => gameKindOf(g, eclIds))).toEqual(["public", "public", "ecl", "private"]);
  });

  it("counts ECL games as private when the ECL table can't be reached", () => {
    expect(games.filter(gameKindFilter("private", new Set())).map((g) => g.matchId)).toEqual(["ecl", "scrim"]);
  });

  it("only public stats take the older games without a box score", () => {
    expect(GAME_KINDS.filter((k) => kindHasExtras(k.key)).map((k) => k.key)).toEqual(["all", "public"]);
  });
});

describe("playerTotals by game kind", () => {
  const totals = (kind: Parameters<typeof gameKindFilter>[0]) => playerTotals(lines, games, null, CLUB, [], gameKindFilter(kind, eclIds));

  it("adds up G, A, +/- per kind", () => {
    const pick = (kind: Parameters<typeof gameKindFilter>[0]) => {
      const s = totals(kind).skaters[0];
      return { gp: s.gp, goals: s.goals, assists: s.assists, points: s.points, plusMinus: s.plusMinus };
    };
    expect(pick("all")).toEqual({ gp: 4, goals: 8, assists: 4, points: 12, plusMinus: 2 });
    expect(pick("public")).toEqual({ gp: 2, goals: 3, assists: 1, points: 4, plusMinus: 1 });
    expect(pick("ecl")).toEqual({ gp: 1, goals: 0, assists: 3, points: 3, plusMinus: 1 });
    expect(pick("private")).toEqual({ gp: 1, goals: 5, assists: 0, points: 5, plusMinus: 0 });
  });

  it("splits goalie stats too", () => {
    expect(totals("ecl").goalies[0]).toMatchObject({ gp: 1, saves: 30, shotsAgainst: 33, wins: 1 });
    expect(totals("private").goalies[0]).toMatchObject({ gp: 1, saves: 10, shotsAgainst: 20, losses: 1 });
    expect(totals("public").goalies).toEqual([]);
  });
});
