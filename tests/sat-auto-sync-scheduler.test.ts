import { describe, expect, test } from 'bun:test';
import {
  computeNextAutoSyncAt,
  computeNonOverlappingSatWindow
} from '../supabase/functions/sat-soap-sync/auto-sync-pure';

describe('SAT Auto-Sync Scheduler — Ventanas sin traslape y calendario', () => {
  test('computeNonOverlappingSatWindow nunca incluye el día actual y avanza desde lastEndDate + 1', () => {
    const firstWeekly = computeNonOverlappingSatWindow(null, '2026-12-07', 'WEEKLY');
    expect(firstWeekly).toEqual({ startDate: '2026-11-30', endDate: '2026-12-06' });

    const nextWeekly = computeNonOverlappingSatWindow('2026-12-06', '2026-12-14', 'WEEKLY');
    expect(nextWeekly).toEqual({ startDate: '2026-12-07', endDate: '2026-12-13' });

    const alreadyUpToDate = computeNonOverlappingSatWindow('2026-12-06', '2026-12-07', 'DAILY');
    expect(alreadyUpToDate).toBeNull();
  });

  test('computeNonOverlappingSatWindow acota la ventana a 31 días máximo por tanda', () => {
    const capped = computeNonOverlappingSatWindow('2026-09-30', '2026-12-07', 'WEEKLY');
    expect(capped).toEqual({ startDate: '2026-10-01', endDate: '2026-10-31' });
  });

  test('computeNextAutoSyncAt calcula próximo lunes o día 2 de mes en WEEKLY, y BIWEEKLY / DAILY a las 05:00 MX (11:00 UTC)', () => {
    // Lunes 7 dic 2026 11:05 UTC -> próximo lunes 14 dic (antes que 2 ene 2027)
    expect(computeNextAutoSyncAt('2026-12-07T11:05:00.000Z', 'WEEKLY')).toBe('2026-12-14T11:00:00.000Z');

    // Miércoles 30 dic 2026 11:05 UTC -> 2 ene 2027 (antes que lunes 4 ene 2027, garantiza cierre de mes)
    expect(computeNextAutoSyncAt('2026-12-30T11:05:00.000Z', 'WEEKLY')).toBe('2027-01-02T11:00:00.000Z');

    // Quincenal el 7 dic -> 16 dic; el 16 dic -> 2 ene
    expect(computeNextAutoSyncAt('2026-12-07T11:05:00.000Z', 'BIWEEKLY')).toBe('2026-12-16T11:00:00.000Z');
    expect(computeNextAutoSyncAt('2026-12-16T11:05:00.000Z', 'BIWEEKLY')).toBe('2027-01-02T11:00:00.000Z');

    // Diaria
    expect(computeNextAutoSyncAt('2026-12-07T11:05:00.000Z', 'DAILY')).toBe('2026-12-08T11:00:00.000Z');
  });
});
