"use client";

import { useState } from "react";
import { Chips } from "@/components/club/Leaders";
import { Section } from "@/components/club/Section";
import { StatTile } from "@/components/club/StatTile";
import { GAME_KINDS, kindHasExtras, type GameKind } from "@/lib/stats/gameKinds";
import type { GoalieTotals, SkaterTotals } from "@/lib/stats/players";
import { formatRecord } from "@/lib/stats/record";

export type KindStats = { skater: SkaterTotals | null; goalie: GoalieTotals | null };

/** A player's skater and goalie stats, switchable between all, public, ECL and private games. */
export function PlayerStatsByKind({ stats, withExtras }: { stats: Record<GameKind, KindStats>; withExtras: boolean }) {
  // Only the kinds this player has played; "All" stays even when it's the only one.
  const kinds = GAME_KINDS.filter((k) => k.key === "all" || stats[k.key].skater || stats[k.key].goalie);
  const [kind, setKind] = useState<GameKind>("all");
  const { skater: sk, goalie: gl } = stats[kind];
  const chips = kinds.length > 2 ? <Chips items={kinds} value={kind} onChange={setKind} /> : null;

  return (
    <>
      {chips && <div className="no-scrollbar -mx-4 mt-3 overflow-x-auto px-4">{chips}</div>}
      {sk && (
        <Section title={`${GAME_KINDS.find((k) => k.key === kind)!.label} games · skater`}>
          <div className="grid grid-cols-4 gap-1.5">
            <StatTile label="GP" value={sk.gp} />
            <StatTile label="Goals" value={sk.goals} glow />
            <StatTile label="Assists" value={sk.assists} />
            <StatTile label="Points" value={sk.points} glow />
            <StatTile label="P/GP" value={sk.pointsPerGame.toFixed(2)} />
            <StatTile label="+/-" value={sk.plusMinus > 0 ? `+${sk.plusMinus}` : sk.plusMinus} />
            <StatTile label="Shots" value={sk.shots} />
            <StatTile label="SH%" value={`${sk.shotPct.toFixed(0)}%`} />
            <StatTile label="Pass%" value={`${sk.passPct.toFixed(0)}%`} />
            <StatTile label="Hits" value={sk.hits} />
            <StatTile label="PIM" value={sk.pim} />
            <StatTile label="PPG" value={sk.ppg} />
            <StatTile label="Takeaways" value={sk.takeaways} />
            <StatTile label="Giveaways" value={sk.giveaways} />
            <StatTile label="INT" value={sk.interceptions} />
            <StatTile label="Blocks" value={sk.blockedShots} />
          </div>
          {withExtras && kindHasExtras(kind) && (
            <p className="mt-2 text-[10px] text-[var(--muted-fg)]">Includes older games without a box score, from the in-game club stats.</p>
          )}
        </Section>
      )}
      {gl && (
        <Section title={`${GAME_KINDS.find((k) => k.key === kind)!.label} games · goalie`}>
          <div className="grid grid-cols-4 gap-1.5">
            <StatTile label="GP" value={gl.gp} />
            <StatTile label="SV%" value={gl.savePct.toFixed(3).replace(/^0/, "")} glow />
            <StatTile label="GAA" value={gl.gaa.toFixed(2)} />
            <StatTile label="Record" value={formatRecord(gl)} />
            <StatTile label="Saves" value={gl.saves} />
            <StatTile label="Shots against" value={gl.shotsAgainst} />
            <StatTile label="GA" value={gl.goalsAgainst} />
          </div>
        </Section>
      )}
      {!sk && !gl && <p className="my-3 text-center text-xs text-[var(--muted-fg)]">No games of this type yet.</p>}
    </>
  );
}
