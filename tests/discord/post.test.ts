import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { discordPosts } from "@/db/schema";
import { collect } from "@/lib/collector/collect";
import { postNightRecap, postSample } from "@/lib/discord/post";
import { createTestDb } from "../helpers/db";
import { createFixtureEa } from "../helpers/fixture-ea";

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  await collect({ db, ea: createFixtureEa("tests/fixtures/ea/2026-10-23"), now: () => new Date("2026-10-23T12:00:00Z") }, "seed");
});

const now = new Date("2026-10-23T08:30:00Z");
const ok = () => vi.fn(async () => new Response(null, { status: 204 }));
const noImages = async () => [];

describe("postNightRecap", () => {
  it("posts last night once, with the link and no pings", async () => {
    const fetch = ok();
    const deps = { db, now, webhookUrl: "https://discord.test/hook", siteUrl: "https://site.test", fetch, writeIntro: async () => "Big night.", renderImages: noImages };
    expect(await postNightRecap(deps)).toEqual({ status: "posted", nightKey: "2026-10-22" });
    const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.content).toContain("https://site.test/nights/2026-10-22");
    expect(body.content).toContain("Big night.");
    expect(body.allowed_mentions).toEqual({ parse: [] });

    expect(await postNightRecap(deps)).toEqual({ status: "nothing" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("tries again next run when Discord fails", async () => {
    const fail = vi.fn(async () => new Response("nope", { status: 500 }));
    const deps = { db, now, webhookUrl: "https://discord.test/hook", siteUrl: "https://site.test", renderImages: noImages };
    expect((await postNightRecap({ ...deps, fetch: fail })).status).toBe("error");
    expect(await db.select().from(discordPosts)).toEqual([]);
    expect((await postNightRecap({ ...deps, fetch: ok() })).status).toBe("posted");
  });
});

describe("postSample", () => {
  it("sends the welcome, then the newest night, without marking it posted", async () => {
    const fetch = ok();
    expect(await postNightRecapSample(fetch)).toBe("2026-10-22");
    const bodies = fetch.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string).content as string);
    expect(bodies[0]).toContain("8:00 CET");
    expect(bodies[1]).toContain("/nights/2026-10-22");
    expect(await db.select().from(discordPosts)).toEqual([]);
  });
});

function postNightRecapSample(fetch: ReturnType<typeof ok>) {
  return postSample({ db, webhookUrl: "https://discord.test/hook", siteUrl: "https://site.test", fetch, renderImages: noImages });
}

describe("recap images", () => {
  it("posts the night card and the players chart after the text, one per message", async () => {
    const fetch = ok();
    const r = await postNightRecap({ db, now, webhookUrl: "https://discord.test/hook", siteUrl: "https://site.test", fetch });
    expect(r.status).toBe("posted");
    const bodies = fetch.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].body);
    expect(typeof bodies[0]).toBe("string");
    const names: string[] = [];
    for (const form of bodies.slice(1) as FormData[]) {
      const file = form.get("files[0]") as File;
      names.push(file.name);
      expect(Buffer.from(await file.arrayBuffer()).subarray(1, 4).toString()).toBe("PNG");
      expect(JSON.parse(form.get("payload_json") as string).allowed_mentions).toEqual({ parse: [] });
    }
    expect(names).toEqual(["night.png", "players.png"]);
  }, 30_000);

  it("still posts the text, and keeps it posted, when the images fail", async () => {
    const fetch = ok();
    const renderImages = async () => {
      throw new Error("no fonts");
    };
    const deps = { db, now, webhookUrl: "https://discord.test/hook", siteUrl: "https://site.test", fetch, renderImages };
    expect((await postNightRecap(deps)).status).toBe("posted");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await postNightRecap(deps)).toEqual({ status: "nothing" });
  });
});
