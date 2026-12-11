import { cacheLife, cacheTag } from "next/cache";
import { CLUB_ID, CLUB_NAME, CLUB_TAG } from "@/lib/config";
import { getGames } from "@/lib/data/club";
import { buildEcl } from "@/lib/ecl/model";
import { fetchEcl, type EclData } from "@/lib/ecl/sportsgamer";

export const ECL_TAG = "ecl";

/** The ECL league from sportsgamer.gg, or null when it can't be reached (tried again in a few minutes). */
export async function getEcl(): Promise<EclData | null> {
  "use cache";
  cacheTag(ECL_TAG);
  try {
    const data = await fetchEcl();
    cacheLife("ecl");
    return data;
  } catch (e) {
    console.error("ecl fetch failed", e);
    cacheLife("minutes");
    return null;
  }
}

/** Match ids of our ECL games; empty when sportsgamer can't be reached. */
export async function getEclMatchIds(): Promise<string[]> {
  "use cache";
  cacheTag(ECL_TAG);
  cacheTag(CLUB_TAG);
  const [data, games] = await Promise.all([getEcl(), getGames()]);
  if (!data) {
    cacheLife("minutes");
    return [];
  }
  cacheLife("ecl");
  return [...(buildEcl(data, games, CLUB_ID, CLUB_NAME)?.tags.keys() ?? [])];
}
