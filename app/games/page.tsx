import { GamesBrowser } from "@/components/club/GamesBrowser";
import { EmptyState } from "@/components/club/Section";
import { CLUB_ID, CLUB_NAME } from "@/lib/config";
import { getGames, getOurLines } from "@/lib/data/club";
import { getEcl } from "@/lib/data/ecl";
import { buildEcl } from "@/lib/ecl/model";
import { groupGameNights, nightMvp } from "@/lib/stats/nights";

export const metadata = { title: "Games" };

export default async function GamesPage() {
  const [games, lines, ecl] = await Promise.all([getGames(), getOurLines(), getEcl()]);
  const eclIds = ecl ? [...(buildEcl(ecl, games, CLUB_ID, CLUB_NAME)?.tags.keys() ?? [])] : [];
  const nights = groupGameNights(games).map((n) => {
    const ids = new Set(n.games.map((g) => g.matchId));
    const mvp = nightMvp(lines.filter((l) => ids.has(l.matchId)), CLUB_ID);
    return { ...n, mvp: mvp && { playerName: mvp.playerName, points: mvp.points } };
  });
  const w = games.filter((g) => g.outcome === "W").length;

  return (
    <>
      <h1 className="text-2xl font-black">Games</h1>
      <p className="text-xs text-[var(--muted-fg)]">
        {games.length} saved · {w}-{games.length - w} · grouped by game night (CET)
      </p>
      {nights.length ? <GamesBrowser nights={nights} eclIds={eclIds} /> : <EmptyState title="No games saved yet" />}
    </>
  );
}
