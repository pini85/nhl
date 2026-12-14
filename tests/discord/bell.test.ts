import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { bellMessage, ringBells, saveBell } from "@/lib/discord/bell";
import { parseLineup } from "@/lib/discord/lineup";
import { createTestDb } from "../helpers/db";

// Monday 14 Dec 2026, 19:50 in Amsterdam; the lineup's puck drop is 20:00 CET (19:00 UTC).
const NOW = new Date("2026-12-14T18:50:00Z");
const KICKOFF = new Date("2026-12-14T19:00:00Z");
const lineup = (extra: object = {}) =>
  parseLineup({
    when: "20:00 CET",
    ecl: true,
    opponent: "Ice Wolves",
    slots: { C: { eaPlayerId: "1", name: "puck_control", discordId: "123456789012345678" }, G: { name: "david921" } },
    bench: [],
    ...extra,
  })!;

describe("dressing room bell", () => {
  let db: Db;
  let clock: Date;
  const sleep = vi.fn(async (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  });
  const ok = () => vi.fn(async () => new Response(null, { status: 204 }));
  beforeEach(async () => {
    db = await createTestDb();
    clock = NOW;
    sleep.mockClear();
  });

  it("waits for puck drop, then posts once with the lineup's pings", async () => {
    expect(await saveBell(db, lineup(), NOW)).toEqual(KICKOFF);
    const fetch = ok();
    const r = await ringBells({ db, webhookUrl: "https://discord.test/hook", now: () => clock, sleep, fetch, random: () => 0 });
    expect(r).toEqual({ status: "rang", days: ["2026-12-14"] });
    expect(sleep).toHaveBeenCalledWith(10 * 60_000);
    const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.content).toContain("dressing room");
    expect(body.content).toContain("Ice Wolves");
    expect(body.content).toContain("<@123456789012345678>");
    expect(body.allowed_mentions).toEqual({ parse: [], users: ["123456789012345678"] });
    // A second run finds nothing left to ring.
    expect(await ringBells({ db, webhookUrl: "x", now: () => clock, sleep, fetch })).toEqual({ status: "nothing" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("leaves a puck drop that's still far off for a later run", async () => {
    await saveBell(db, lineup({ date: "2026-12-16" }), NOW);
    const fetch = ok();
    expect(await ringBells({ db, webhookUrl: "x", now: () => clock, sleep, fetch })).toEqual({ status: "nothing" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("re-posting the lineup with a new time moves the call; no time clears it", async () => {
    await saveBell(db, lineup(), NOW);
    await saveBell(db, lineup({ when: "21:30 CET" }), NOW);
    const fetch = ok();
    expect(await ringBells({ db, webhookUrl: "x", now: () => clock, sleep, fetch })).toEqual({ status: "nothing" });
    expect(await saveBell(db, lineup({ when: "" }), NOW)).toBeNull();
    clock = new Date("2026-12-14T20:25:00Z");
    expect(await ringBells({ db, webhookUrl: "x", now: () => clock, sleep, fetch })).toEqual({ status: "nothing" });
  });

  it("tries again next run if Discord fails", async () => {
    await saveBell(db, lineup(), NOW);
    const bad = vi.fn(async () => new Response("nope", { status: 500 }));
    expect(await ringBells({ db, webhookUrl: "x", now: () => clock, sleep, fetch: bad })).toMatchObject({ status: "error" });
    const fetch = ok();
    expect(await ringBells({ db, webhookUrl: "x", now: () => clock, sleep, fetch })).toMatchObject({ status: "rang" });
  });

  it("has no opponent line for a public game", () => {
    expect(bellMessage("", [], () => 0.99)).not.toContain("🆚");
  });
});
