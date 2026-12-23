import assert from 'node:assert/strict';
import test from 'node:test';
import { computeOverlapLanes, minuteToHm, snapQuarterMinute } from '../src/modules/scheduling/calendar-layout';

test('computeOverlapLanes assigns side-by-side columns for overlapping events and resets per cluster', () => {
  const placed = computeOverlapLanes([
    { id: 'a', startMin: 600, endMin: 660 }, // 10:00-11:00
    { id: 'b', startMin: 630, endMin: 690 }, // 10:30-11:30 (overlaps a)
    { id: 'c', startMin: 720, endMin: 780 }, // 12:00-13:00 (separate cluster)
  ]);

  const byId = new Map(placed.map((p) => [p.item.id, p]));
  assert.equal(byId.get('a')?.cols, 2);
  assert.equal(byId.get('b')?.cols, 2);
  assert.notEqual(byId.get('a')?.col, byId.get('b')?.col);
  assert.equal(byId.get('c')?.cols, 1);
  assert.equal(byId.get('c')?.col, 0);
});

test('snapQuarterMinute and minuteToHm format 15-min snapped times', () => {
  assert.equal(snapQuarterMinute(607), 600);
  assert.equal(snapQuarterMinute(608), 615);
  assert.equal(minuteToHm(615), '10:15');
});
