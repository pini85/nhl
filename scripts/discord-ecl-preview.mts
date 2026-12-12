// Runs after each collector run: on a day with an ECL fixture, from 16:00 Amsterdam until the first game,
// posts a scouting preview of tonight's opponent to Discord, once per fixture.
// Needs DISCORD_WEBHOOK_URL and SITE_URL; ANTHROPIC_API_KEY (optional) adds a written intro.
import { getDb } from "@/db/client";
import { createEaApi } from "@/lib/ea/api";
import { postEclPreview } from "@/lib/discord/eclPreview";
import { PREVIEW_SYSTEM, writeIntro } from "@/lib/discord/writer";

const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
const siteUrl = process.env.SITE_URL;
if (!webhookUrl || !siteUrl) {
  console.log("discord-ecl-preview: DISCORD_WEBHOOK_URL or SITE_URL not set, skipping");
  process.exit(0);
}

const r = await postEclPreview({
  db: getDb(),
  now: new Date(),
  webhookUrl,
  siteUrl,
  ea: createEaApi(),
  writeIntro: (facts) => writeIntro(facts, PREVIEW_SYSTEM),
});
console.log(`discord-ecl-preview: ${JSON.stringify(r)}`);
process.exit(r.status === "error" ? 1 : 0);
