import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildEcl } from "@/lib/ecl/model";
import { fetchEcl } from "@/lib/ecl/sportsgamer";
import { buildEclTeam } from "@/lib/ecl/team";
import { CLUB, game } from "../helpers/builders";

const read = (name: string) => readFileSync(`tests/fixtures/sportsgamer/${name}-2026-12-11.html`, "utf8");
const fakeFetch = (async (url: string) =>
  new Response(read(String(url).includes("/standings") ? "standings" : "schedule-all"), { status: 200 })) as unknown as typeof fetch;

const US = 7120;
const NEMEZIDO = 7153;

async function team(id: number, games: Parameters<typeof buildEcl>[1] = []) {
  const data = { ...(await fetchEcl(544, fakeFetch)), fetchedAt: "2026-12-11T12:00:00Z" };
  return buildEclTeam(buildEcl(data, games, CLUB, "Drop drop drop")!, data.matchups, id);
}

describe("buildEclTeam", () => {
  // The schedule fixture is trimmed to our own 22 games.
  it("gives our team its row and every fixture", async () => {
    const t = (await team(US))!;
    expect(t.row.team.id).toBe(US);
    expect(t.played.length + t.upcoming.length).toBe(22);
    expect([...t.played, ...t.upcoming].every((g) => g.opponent.id !== US)).toBe(true);
  });

  it("reads other teams' results from sportsgamer, and keeps placeholders without a score", async () => {
    const data = { ...(await fetchEcl(544, fakeFetch)), fetchedAt: "2026-12-11T12:00:00Z" };
    const view = buildEcl(data, [], CLUB, "Drop drop drop")!;
    const by = (id: number) => data.groups[0].teams.find((t) => t.team.id === id)!.team;
    const m = {
      id: 1,
      date: "2026-12-09T19:00:00Z",
      home: by(7155),
      away: by(NEMEZIDO),
      result: { goalsHome: 2, goalsAway: 3, overtime: true, eaMatchId: null, hasStats: true, url: null },
    };
    const placeholder = { ...m, id: 2, result: { ...m.result, goalsHome: 0, goalsAway: 0, hasStats: false } };
    const home = buildEclTeam(view, [m, placeholder], 7155)!;
    expect(home.played.find((g) => g.matchupId === 1)?.score).toEqual({ gf: 2, ga: 3, outcome: "L", overtime: true });
    expect(home.played.find((g) => g.matchupId === 2)).toMatchObject({ score: null, status: "not_entered" });
    const away = buildEclTeam(view, [m], NEMEZIDO)!;
    expect(away.played[0].score).toEqual({ gf: 3, ga: 2, outcome: "W", overtime: true });
  });

  it("shows a game against us from each side", async () => {
    const g = game("m1", "2026-12-10T20:00:00Z", { matchType: "club_private", opponentClubId: 275, goalsFor: 2, goalsAgainst: 5, outcome: "L", overtime: false });
    const find = async (id: number) => (await team(id, [g]))!.played.find((x) => x.matchId === "m1")?.score;
    expect(await find(NEMEZIDO)).toEqual({ gf: 5, ga: 2, outcome: "W", overtime: false });
    expect(await find(US)).toEqual({ gf: 2, ga: 5, outcome: "L", overtime: false });
  });

  it("reads box score totals", async () => {
    const t = (await team(7155))!;
    expect(t.row.box).toMatchObject({ shots: 44, hits: 17, pim: 4, ppPct: 75, pkPct: 100 });
    expect(t.row.box!.faceoffPct).toBeCloseTo(55.93, 1);
  });

  it("is null for a team outside the group", async () => {
    expect(await team(1)).toBeNull();
  });
});
