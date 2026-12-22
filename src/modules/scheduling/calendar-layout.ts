export interface TimedSpan {
  id: string;
  startMin: number;
  endMin: number;
}

export interface LanePlaced<T extends TimedSpan> {
  item: T;
  col: number;
  cols: number;
}

/**
 * Places overlapping timed events into non-overlapping side-by-side columns
 * within each connected overlap cluster (Google Calendar style).
 */
export function computeOverlapLanes<T extends TimedSpan>(items: readonly T[]): LanePlaced<T>[] {
  if (items.length === 0) return [];

  const sorted = [...items].sort(
    (a, b) => a.startMin - b.startMin || b.endMin - a.endMin,
  );

  const result: LanePlaced<T>[] = [];
  let cluster: Array<{ item: T; col: number }> = [];
  let colEnds: number[] = [];
  let clusterMaxEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const cols = colEnds.length;
    for (const entry of cluster) {
      result.push({ item: entry.item, col: entry.col, cols });
    }
    cluster = [];
    colEnds = [];
    clusterMaxEnd = -1;
  };

  for (const item of sorted) {
    if (cluster.length > 0 && item.startMin >= clusterMaxEnd) {
      flushCluster();
    }

    let col = colEnds.findIndex((end) => end <= item.startMin);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(item.endMin);
    } else {
      colEnds[col] = item.endMin;
    }

    cluster.push({ item, col });
    if (item.endMin > clusterMaxEnd) {
      clusterMaxEnd = item.endMin;
    }
  }

  flushCluster();
  return result;
}

export function snapQuarterMinute(minute: number): number {
  return Math.min(24 * 60 - 15, Math.max(0, Math.round(minute / 15) * 15));
}

export function minuteToHm(minute: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minute)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
