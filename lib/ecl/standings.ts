// Group ranking by the ECL rules (11.4): points, then points per game, wins (OT wins included),
// head-to-head points among the tied teams, goal difference, goals scored.

export type TableRow = { id: number; points: number; gp: number; wins: number; goalsFor: number; goalsAgainst: number };
/** One game between two teams, with the points each side got. */
export type MutualGame = { a: number; b: number; pointsA: number; pointsB: number };

const ppg = (r: TableRow) => (r.gp ? r.points / r.gp : 0);
const gd = (r: TableRow) => r.goalsFor - r.goalsAgainst;

/** Rows in ranking order. */
export function rankTable(rows: TableRow[], games: MutualGame[]): TableRow[] {
  const before = (x: TableRow, y: TableRow) => y.points - x.points || ppg(y) - ppg(x) || y.wins - x.wins;
  const sorted = [...rows].sort(before);
  const out: TableRow[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i + 1;
    while (j < sorted.length && before(sorted[i], sorted[j]) === 0) j++;
    const tied = sorted.slice(i, j);
    if (tied.length > 1) {
      const ids = new Set(tied.map((t) => t.id));
      const h2h = new Map(tied.map((t) => [t.id, 0]));
      for (const g of games) {
        if (!ids.has(g.a) || !ids.has(g.b)) continue;
        h2h.set(g.a, h2h.get(g.a)! + g.pointsA);
        h2h.set(g.b, h2h.get(g.b)! + g.pointsB);
      }
      tied.sort((x, y) => h2h.get(y.id)! - h2h.get(x.id)! || gd(y) - gd(x) || y.goalsFor - x.goalsFor);
    }
    out.push(...tied);
    i = j;
  }
  return out;
}

/** Edit distance, for team names that differ by a letter between EA and sportsgamer. */
export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}
