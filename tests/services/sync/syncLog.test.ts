import { test, expect } from 'vitest';
import { shouldLogSync, syncLogFields } from '../../../src/services/sync/syncLog.js';

const config = { sample: 0.05, slowMs: 500 };

test('every slow request is logged; of the rest a share (a random number below the share)', () => {
  expect(shouldLogSync(500, config, 0.99)).toBe(true);
  expect(shouldLogSync(2000, config, 0.99)).toBe(true);
  expect(shouldLogSync(80, config, 0.04)).toBe(true);
  expect(shouldLogSync(80, config, 0.05)).toBe(false);
  expect(shouldLogSync(80, { sample: 0, slowMs: 500 }, 0)).toBe(false); // sampling off: only the slow ones
  expect(shouldLogSync(80, { sample: 1, slowMs: 500 }, 0.99)).toBe(true); // everything
});

test('the line carries numbers and section names only; failed and more only when there are some', () => {
  const sections = { activities: { applyMs: 41 }, rank: { applyMs: 1, readMs: 22 } };
  expect(syncLogFields({ ms: 84, bytesIn: 2310, bytesOut: 540, sections, failed: [], more: false }, 500)).toEqual({ ms: 84, slow: false, bytesIn: 2310, bytesOut: 540, sections });
  expect(syncLogFields({ ms: 900, bytesIn: undefined, bytesOut: 10, sections, failed: ['rank'], more: true }, 500)).toMatchObject({ slow: true, failed: ['rank'], more: true });
});
