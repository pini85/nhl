import { cacheLife, cacheTag } from "next/cache";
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
