// Runs at the start of each collector run: if a posted lineup's puck drop is within 15 minutes,
// waits for it and posts the "get to the dressing room" message. Needs DISCORD_WEBHOOK_URL.
import { getDb } from "@/db/client";
import { ringBells } from "@/lib/discord/bell";

const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
if (!webhookUrl) {
  console.log("discord-bell: DISCORD_WEBHOOK_URL not set, skipping");
  process.exit(0);
}

const r = await ringBells({ db: getDb(), webhookUrl });
console.log(`discord-bell: ${JSON.stringify(r)}`);
process.exit(r.status === "error" ? 1 : 0);
