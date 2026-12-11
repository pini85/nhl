import { describe, expect, it } from "vitest";
import { sameTeamName } from "@/lib/ecl/model";
import { editDistance, rankTable, type TableRow } from "@/lib/ecl/standings";

const row = (id: number, points: number, gp: number, wins: number, goalsFor = 0, goalsAgainst = 0): TableRow => ({ id, points, gp, wins, goalsFor, goalsAgainst });
const ids = (rows: TableRow[]) => rows.map((r) => r.id);

describe("rankTable (rules 11.4)", () => {
  it("ranks by points, then points per game, then wins", () => {
    expect(ids(rankTable([row(1, 6, 4, 2), row(2, 6, 2, 2), row(3, 9, 4, 3)], []))).toEqual([3, 2, 1]);
    // Same points and games: more wins (OT wins included) first.
    expect(ids(rankTable([row(1, 6, 4, 2), row(2, 6, 4, 3)], []))).toEqual([2, 1]);
  });

  it("uses head-to-head before goal difference", () => {
    const rows = [row(1, 6, 4, 2, 20, 5), row(2, 6, 4, 2, 10, 10)];
    expect(ids(rankTable(rows, [{ a: 1, b: 2, pointsA: 0, pointsB: 3 }]))).toEqual([2, 1]);
    expect(ids(rankTable(rows, []))).toEqual([1, 2]);
  });

  it("falls back to goals scored", () => {
    expect(ids(rankTable([row(1, 3, 2, 1, 4, 4), row(2, 3, 2, 1, 6, 6)], []))).toEqual([2, 1]);
  });
});

describe("team names", () => {
  it("allows a letter of difference", () => {
    expect(sameTeamName("Persian Pensselit", "Persian Pensseli")).toBe(true);
    expect(sameTeamName("Fanfreluche", "Fanfreluche!")).toBe(true);
    expect(sameTeamName("Nemezido", "Nemezida")).toBe(true);
    expect(sameTeamName("Nemezido", "Neme")).toBe(false);
    expect(sameTeamName("Chelvetica", "Helvetica FC")).toBe(false);
    expect(editDistance("kitten", "sitting")).toBe(3);
  });
});
