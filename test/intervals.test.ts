import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeTimeIntervals } from '../src/modules/scheduling/intervals';

test('mergeTimeIntervals merges contiguous, overlapping, and contained intervals', () => {
  // Contiguous
  assert.deepEqual(
    mergeTimeIntervals([
      { start: '16:00', end: '18:00' },
      { start: '18:00', end: '20:00' },
    ]),
    [{ start: '16:00', end: '20:00' }],
  );

  // Overlapping
  assert.deepEqual(
    mergeTimeIntervals([
      { start: '16:00', end: '19:00' },
      { start: '17:00', end: '21:00' },
    ]),
    [{ start: '16:00', end: '21:00' }],
  );

  // Contained inside existing
  assert.deepEqual(
    mergeTimeIntervals([
      { start: '16:00', end: '20:00' },
      { start: '17:00', end: '18:00' },
    ]),
    [{ start: '16:00', end: '20:00' }],
  );

  // Bridging two separate slots + leaving a disjoint slot separate
  assert.deepEqual(
    mergeTimeIntervals([
      { start: '12:00', end: '14:00' },
      { start: '09:00', end: '11:00' },
      { start: '10:30', end: '12:30' },
      { start: '16:00', end: '18:00' },
    ]),
    [
      { start: '09:00', end: '14:00' },
      { start: '16:00', end: '18:00' },
    ],
  );

  // Filters invalid (start >= end)
  assert.deepEqual(
    mergeTimeIntervals([
      { start: '18:00', end: '16:00' },
      { start: '10:00', end: '10:00' },
      { start: '08:00', end: '09:00' },
    ]),
    [{ start: '08:00', end: '09:00' }],
  );
});
