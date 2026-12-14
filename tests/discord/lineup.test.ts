import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { cleanDiscordId, lineupMessage, loadHandles, parseLineup, postLineup, resolveDiscordIds, saveHandles, unpinged } from "@/lib/discord/lineup";
import { discordOnlyPlayers, withKnownHandles } from "@/lib/discord/lineupSlots";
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

describe("lineupMessage", () => {
  it("lists every spot, pings only players with an id, and escapes gamertags", () => {
    const { content, userIds } = lineupMessage(parseLineup(sample)!);
    expect(content).toContain("Tonight's lineup** · 20:00 CET");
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
