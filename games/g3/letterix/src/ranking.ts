export type RankedGame = {
  date: string;
  score: number;
  completedAt: string | null;
};

type Rankable = {
  game_date?: string;
  score?: number | null;
  best_score?: number | null;
  first_score?: number | null;
  completed_at?: string | null;
  updated_at?: string;
};

function scoreOf(row: Rankable): number | null {
  if (row.score != null && Number.isFinite(Number(row.score))) return Number(row.score);
  if (row.best_score != null && Number.isFinite(Number(row.best_score))) return Number(row.best_score);
  if (row.first_score != null && Number.isFinite(Number(row.first_score))) return Number(row.first_score);
  return null;
}

/** Completed games for this variant with a score, dated on or before today, best first. */
export function rankedGames(rows: Rankable[], today: string): RankedGame[] {
  const kept: RankedGame[] = [];
  for (const row of rows) {
    const score = scoreOf(row);
    const date = String(row.game_date || '');
    if (score == null || !date || date > today) continue;
    kept.push({
      date,
      score,
      completedAt: row.completed_at || row.updated_at || null,
    });
  }
  kept.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
  return kept;
}

/** Competition rank: 1 plus the number of games with a strictly higher score. */
export function placeOf(ranked: RankedGame[], date: string, score: number): number {
  return 1 + ranked.filter((row) => row.score > score && row.date !== date).length;
}

export function averageScore(ranked: RankedGame[]): number | null {
  if (ranked.length === 0) return null;
  return Math.round(ranked.reduce((sum, row) => sum + row.score, 0) / ranked.length);
}

export type ScoreAverages = {
  life: number | null;
  twoWeeks: number | null;
  fourWeeks: number | null;
  month: number | null;
};

function shiftIsoDate(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1);
  date.setDate(date.getDate() + days);
  const nextMonth = String(date.getMonth() + 1).padStart(2, '0');
  const nextDay = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${nextMonth}-${nextDay}`;
}

/** Same windows as the statistics table, plus the current calendar month. */
export function scoreAverages(ranked: RankedGame[], today: string): ScoreAverages {
  const twoWeeks = shiftIsoDate(today, -13);
  const fourWeeks = shiftIsoDate(today, -27);
  const month = today.slice(0, 7);
  return {
    life: averageScore(ranked),
    twoWeeks: averageScore(ranked.filter((row) => row.date >= twoWeeks)),
    fourWeeks: averageScore(ranked.filter((row) => row.date >= fourWeeks)),
    month: averageScore(ranked.filter((row) => row.date.startsWith(month))),
  };
}

export function formatRankDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  return `${Number(match[2])}/${Number(match[3])}/${match[1]}`;
}

export function formatMonthName(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  return date.toLocaleDateString('en-US', { month: 'long' });
}

export function formatCompletedAt(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US');
}

export function formatPlayDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
