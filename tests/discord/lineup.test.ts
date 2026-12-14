import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { cleanDiscordId, lineupMessage, loadHandles, parseLineup, postLineup, resolveDiscordIds, saveHandles, unpinged, upcomingEclGames } from "@/lib/discord/lineup";
import { dayLabel, discordOnlyPlayers, kickoffAt, nextDays, withKnownHandles } from "@/lib/discord/lineupSlots";
import { lineupStats, statFor } from "@/lib/discord/lineupStats";
import type { EclView } from "@/lib/ecl/model";
import { CLUB, game, line } from "../helpers/builders";
import { createTestDb } from "../helpers/db";

const sample = {
  when: "20:00 CET",
  note: "",
  slots: {
    C: { eaPlayerId: "1273735466", name: "puck_control", handle: "@puckcontrol", discordId: "123456789012345678" },
    G: { name: "Guest *Goalie*", handle: "wall" },
  },
  bench: [{ eaPlayerId: "42", name: "IcyMike" }],
};

describe("parseLineup", () => {
  it("tidies handles and drops bad ids", () => {
    const l = parseLineup({ ...sample, slots: { C: { name: "x", handle: "@@bob ", discordId: "nope" } } })!;
    expect(l.slots.C).toMatchObject({ handle: "bob", discordId: "" });
    expect(cleanDiscordId("<@!123456789012345678>")).toBe("123456789012345678");
  });
  it("refuses an empty lineup", () => {
    expect(parseLineup({ slots: {}, bench: [] })).toBeNull();
    expect(parseLineup("nope")).toBeNull();
  });
});

// Monday 14 Dec 2026, 15:00 in Amsterdam.
const NOW = new Date("2026-12-14T14:00:00Z");

describe("lineupMessage", () => {
  it("lists every spot, pings only players with an id, and escapes gamertags", () => {
    const { content, userIds } = lineupMessage(parseLineup(sample)!, { now: NOW });
    expect(content).toContain("🏒 **Tonight's lineup**\n");
    // 20:00 CET on 14 Dec is 19:00 UTC: Discord shows it in each reader's time zone and counts down.
    const t = Date.UTC(2026, 11, 14, 19) / 1000;
    expect(content).toContain(`⏱️ Puck drop <t:${t}:t> · <t:${t}:R>`);
    expect(content).toContain("**puck\\_control** · <@123456789012345678>");
    expect(content).toContain("\\*Goalie\\*** · @wall");
    expect(content).toContain("`LW` _open_");
    expect(content).toContain("Bench:** IcyMike");
    expect(userIds).toEqual(["123456789012345678"]);
  });
});

describe("postLineup", () => {
  it("sends the text and picture, allowing only the lineup's pings", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    const r = await postLineup({ webhookUrl: "https://discord.test/hook", lineup: parseLineup(sample)!, image: { name: "lineup.png", data: Buffer.from("png") }, fetch });
    expect(r.status).toBe("posted");
    const body = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    const payload = JSON.parse(body.get("payload_json") as string);
    expect(payload.allowed_mentions).toEqual({ parse: [], users: ["123456789012345678"] });
    expect(body.get("files[0]")).toBeTruthy();
  });
  it("reports Discord's answer", async () => {
    const fetch = vi.fn(async () => new Response("bad", { status: 400 }));
    expect(await postLineup({ webhookUrl: "https://discord.test/hook", lineup: parseLineup(sample)!, image: null, fetch })).toMatchObject({ status: "error" });
  });
});

describe("handles", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });
  it("remembers roster players' Discord names, not guests'", async () => {
    await saveHandles(db, parseLineup(sample)!);
    expect(await loadHandles(db)).toEqual({ "1273735466": { handle: "puckcontrol", discordId: "123456789012345678" } });
    await saveHandles(db, parseLineup({ slots: { C: { eaPlayerId: "1273735466", name: "puck_control", handle: "pc" } }, bench: [] })!);
    expect((await loadHandles(db))["1273735466"]).toEqual({ handle: "pc", discordId: "" });
  });
});

describe("withKnownHandles", () => {
  it("knows David's goalie gamertag", () => {
    expect(withKnownHandles([{ eaPlayerId: "9", name: "david921" }], {})).toEqual({ "9": { handle: "davidhallaert", discordId: "" } });
  });
  it("fills in Discord names by gamertag, but a saved one wins", () => {
    const roster = [
      { eaPlayerId: "1", name: "PePezki_" },
      { eaPlayerId: "2", name: "ThePooker" },
      { eaPlayerId: "3", name: "Nobody" },
    ];
    expect(withKnownHandles(roster, { "2": { handle: "pooks", discordId: "" } })).toEqual({
      "1": { handle: "pepe2pepe", discordId: "" },
      "2": { handle: "pooks", discordId: "" },
    });
  });
});

describe("discordOnlyPlayers", () => {
  it("offers our Discord guys who aren't in the EA roster, and they keep their Discord name", () => {
    const roster = [{ eaPlayerId: "1", name: "PePezki_", position: "defenseMen" }];
    const extra = discordOnlyPlayers(roster);
    expect(extra).toContainEqual({ eaPlayerId: "discord:david921", name: "david921", position: "" });
    expect(extra.some((p) => p.name === "pepezki_")).toBe(false);
    expect(withKnownHandles([...roster, ...extra], {})["discord:david921"]).toEqual({ handle: "davidhallaert", discordId: "" });
  });
  it("can go in the lineup and have its Discord name saved", async () => {
    const l = parseLineup({ slots: { G: { eaPlayerId: "discord:david921", name: "david921", handle: "davidhallaert", discordId: "223456789012345678" } }, bench: [] })!;
    expect(l.slots.G?.eaPlayerId).toBe("discord:david921");
    const db = await createTestDb();
    await saveHandles(db, l);
    expect((await loadHandles(db))["discord:david921"]).toEqual({ handle: "davidhallaert", discordId: "223456789012345678" });
  });
});

describe("pings", () => {
  it("names who won't be pinged", () => {
    expect(unpinged(parseLineup(sample)!)).toEqual(["Guest *Goalie*", "IcyMike"]);
  });
  it("looks up missing user ids by Discord name, only on an exact match", async () => {
    const fetch = vi.fn(async (url: string) => {
      const q = new URL(url).searchParams.get("query");
      const members =
        q === "wall"
          ? [
              { nick: null, user: { id: "323456789012345678", username: "wall", global_name: "The Wall" } },
              { nick: null, user: { id: "423456789012345678", username: "wallace", global_name: null } },
            ]
          : [];
      return new Response(JSON.stringify(members), { status: 200 });
    });
    const l = await resolveDiscordIds(parseLineup({ ...sample, bench: [{ name: "IcyMike", handle: "icy" }] })!, { token: "t", guildId: "1", fetch: fetch as unknown as typeof globalThis.fetch });
    expect(l.slots.G?.discordId).toBe("323456789012345678");
    expect(l.slots.C?.discordId).toBe("123456789012345678");
    expect(l.bench[0].discordId).toBe("");
    expect(fetch).toHaveBeenCalledTimes(2); // C already had an id
    expect(lineupMessage(l).userIds).toEqual(["123456789012345678", "323456789012345678"]);
  });
});

describe("game day and puck drop", () => {
  it("reads the time as Amsterdam time, winter and summer", () => {
    expect(kickoffAt("2026-12-16", "20:30 CET")?.toISOString()).toBe("2026-12-16T19:30:00.000Z");
    expect(kickoffAt("2027-07-01", "20:00 CET")?.toISOString()).toBe("2027-07-01T18:00:00.000Z");
    expect(kickoffAt("2026-12-16", "late")).toBeNull();
    expect(kickoffAt("", "20:00")).toBeNull();
  });
  it("names the day from Amsterdam's today", () => {
    expect(dayLabel("2026-12-14", "2026-12-14").short).toBe("Tonight");
    expect(dayLabel("2026-12-15", "2026-12-14").short).toBe("Tomorrow");
    expect(dayLabel("2026-12-17", "2026-12-14").short).toBe("Thu 17 Dec");
    // 00:30 in Amsterdam is already the next day.
    expect(nextDays(new Date("2026-12-14T23:30:00Z"), 2)).toEqual([
      { key: "2026-12-15", label: "Today" },
      { key: "2026-12-16", label: "Tomorrow" },
    ]);
  });
  it("posts a lineup for a later ECL game with the full date, the opponent and ECL stats", () => {
    const l = parseLineup({ ...sample, date: "2026-12-17", when: "21:00 CET", ecl: true, opponent: "Ice_Wolves" })!;
    const { content } = lineupMessage(l, { now: NOW, stats: { "1273735466": { skater: "7 PTS · 6 GP" } } });
    const t = Date.UTC(2026, 11, 17, 20) / 1000;
    expect(content).toContain("🏒 **Lineup for Thu 17 Dec** · 🆚 **Ice\\_Wolves** · ECL");
    expect(content).toContain(`<t:${t}:F> · <t:${t}:R>`);
    expect(content).toContain("<@123456789012345678> · _7 PTS · 6 GP_");
    expect(content).toContain("Stats from our ECL games");
  });
  it("leaves the opponent out of a public lineup", () => {
    const l = parseLineup({ ...sample, ecl: false, opponent: "Ice Wolves", date: "2026-12-15" })!;
    const { content } = lineupMessage(l, { now: NOW });
    expect(content).toContain("🏒 **Tomorrow's lineup**\n");
    expect(content).not.toContain("Ice Wolves");
    expect(content).not.toContain("Stats from");
  });
});

describe("lineupStats", () => {
  const games = [
    game("pub", "2026-12-01T20:00:00Z"),
    game("ecl", "2026-12-02T20:00:00Z", { matchType: "club_private" }),
    game("scrim", "2026-12-03T20:00:00Z", { matchType: "club_private" }),
  ];
  const lines = [
    line("pub", "1", "Sniper", { goals: 3, assists: 1 }),
    line("ecl", "1", "Sniper", { goals: 1, assists: 2 }),
    line("scrim", "1", "Sniper", { goals: 5 }),
    line("ecl", "2", "Wall", { position: "goalie", glSaves: 19, glShots: 20, glGa: 1 }),
  ];
  const eclIds = new Set(["ecl"]);
  it("counts only ECL games for an ECL lineup", () => {
    const stats = lineupStats({ lines, games, eclIds, ecl: true, clubId: CLUB });
    expect(statFor(stats, "1", false)).toBe("3 PTS · 1 GP");
    expect(statFor(stats, "2", true)).toBe("95.0% SV · 1 GP");
    expect(statFor(stats, "2", false)).toBe("");
  });
  it("counts only public games otherwise", () => {
    const stats = lineupStats({ lines, games, eclIds, ecl: false, clubId: CLUB });
    expect(statFor(stats, "1", false)).toBe("4 PTS · 1 GP");
    expect(statFor(stats, "2", true)).toBe("");
  });
});

describe("upcomingEclGames", () => {
  it("offers unplayed ECL games, soonest first, a moved one for today", () => {
    const slot = (date: string, status: string) => ({ matchup: { date }, status });
    const view = {
      fixtures: [
        { opponent: { name: "Ice Wolves" }, slots: [slot("2026-12-10T19:30:00+00:00", "entered"), slot("2026-12-17T19:30:00+00:00", "scheduled")] },
        { opponent: { name: "Puck Bunnies" }, slots: [slot("2026-12-08T19:00:00+00:00", "overdue")] },
      ],
    } as unknown as EclView;
    expect(upcomingEclGames(view, NOW)).toEqual([
      { day: "2026-12-14", time: "20:00", opponent: "Puck Bunnies", gameNo: 1, of: 1 },
      { day: "2026-12-17", time: "20:30", opponent: "Ice Wolves", gameNo: 2, of: 2 },
    ]);
  });
});
