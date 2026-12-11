// Runs after each collector run: reminds the Discord to report finished ECL games on sportsgamer.gg.
// Needs DISCORD_WEBHOOK_URL and SITE_URL.
import { getDb } from "@/db/client";
import { postEclReminders } from "@/lib/discord/ecl";

const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
const siteUrl = process.env.SITE_URL;
if (!webhookUrl || !siteUrl) {
  console.log("discord-ecl: DISCORD_WEBHOOK_URL or SITE_URL not set, skipping");
  process.exit(0);
}

const r = await postEclReminders({ db: getDb(), now: new Date(), webhookUrl, siteUrl });
console.log(`discord-ecl: ${JSON.stringify(r)}`);
process.exit(r.status === "error" ? 1 : 0);
