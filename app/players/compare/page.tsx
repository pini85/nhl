import Link from "next/link";
import { CompareView } from "@/components/club/CompareView";
import { CLUB_ID } from "@/lib/config";
import { getExtraStats, getGames, getOurLines, getSnapshot } from "@/lib/data/club";
import { getEclMatchIds } from "@/lib/data/ecl";
import { GAME_KINDS, gameKindFilter, kindHasExtras, type GameKind } from "@/lib/stats/gameKinds";
import { playerTotals, type SkaterTotals } from "@/lib/stats/players";

export const metadata = { title: "Compare" };

export default async function ComparePage() {
  const [games, lines, snapshot, extras, eclIds] = await Promise.all([getGames(), getOurLines(), getSnapshot(), getExtraStats(), getEclMatchIds()]);
  const ecl = new Set(eclIds);
  const skaters = Object.fromEntries(
    GAME_KINDS.map(({ key }) => [
      key,
      playerTotals(lines, games, snapshot?.members ?? null, CLUB_ID, kindHasExtras(key) ? extras : [], gameKindFilter(key, ecl)).skaters,
    ]),
  ) as Record<GameKind, SkaterTotals[]>;
  return (
    <>
      <Link href="/players" className="text-xs text-[var(--muted-fg)]">
        ← Players
      </Link>
      <h1 className="mt-1 text-2xl font-black">Compare teammates</h1>
      <p className="text-xs text-[var(--muted-fg)]">Stats for Drop drop drop, side by side</p>
      <CompareView skaters={skaters} />
    </>
  );
}
