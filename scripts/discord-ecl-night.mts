// Runs after each collector run: on the morning right after a night with ECL games (08:00-12:00 Amsterdam), posts the ECL matchday
// (results, points, table, next fixture) to Discord, once per night.
// Needs DISCORD_WEBHOOK_URL and SITE_URL; ANTHROPIC_API_KEY (optional) adds a written intro.
import { getDb } from "@/db/client";
import { postEclNight } from "@/lib/discord/eclNight";
import { ECL_SYSTEM, writeIntro } from "@/lib/discord/writer";

const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
const siteUrl = process.env.SITE_URL;
if (!webhookUrl || !siteUrl) {
  console.log("discord-ecl-night: DISCORD_WEBHOOK_URL or SITE_URL not set, skipping");
  process.exit(0);
}

const r = await postEclNight({
  db: getDb(),
  now: new Date(),
  webhookUrl,
  siteUrl,
  postHour: process.env.DISCORD_POST_HOUR ? Number(process.env.DISCORD_POST_HOUR) : undefined,
  writeIntro: (facts) => writeIntro(facts, ECL_SYSTEM),
});
console.log(`discord-ecl-night: ${JSON.stringify(r)}`);
process.exit(r.status === "error" ? 1 : 0);
