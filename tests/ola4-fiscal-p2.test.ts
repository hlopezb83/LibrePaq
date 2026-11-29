import { describe, expect, test } from 'bun:test';
import {
  ART_96_BRACKETS_2025,
  ART_96_BRACKETS_2026,
  calculateArt106PfIsr
} from '../src/shared/engine/art106-tax.engine';

describe('Ola 4 — Art. 106 / Art. 96 LISR 2026 brackets', () => {
  test('ART_96_BRACKETS_2026 está exportada, ordenada y actualizada respecto a 2025', () => {
    expect(ART_96_BRACKETS_2026.length).toBe(11);
    expect(ART_96_BRACKETS_2026.length).toBe(ART_96_BRACKETS_2025.length);

    for (let i = 0; i < ART_96_BRACKETS_2026.length; i++) {
      const b26 = ART_96_BRACKETS_2026[i]!;
      const b25 = ART_96_BRACKETS_2025[i]!;
      expect(b26.pct).toBe(b25.pct);
      if (i > 0) {
        const prev = ART_96_BRACKETS_2026[i - 1]!;
        expect(b26.limit).toBeGreaterThan(prev.limit);
        expect(b26.cuota).toBeGreaterThan(prev.cuota);
        expect(b26.pct).toBeGreaterThan(prev.pct);
      }
      if (Number.isFinite(b26.limit)) {
        const ratio = b26.limit / b25.limit;
        expect(ratio).toBeGreaterThan(1.13);
        expect(ratio).toBeLessThan(1.135);
      }
    }

    expect(ART_96_BRACKETS_2026[0]?.pct).toBe(0.0192);
    expect(ART_96_BRACKETS_2026[10]?.limit).toBe(Infinity);
    expect(ART_96_BRACKETS_2026[10]?.pct).toBe(0.35);
  });

  test('calculateArt106PfIsr aplica tarifa 2026 vs 2025 y acumula límites por periodo', () => {
    expect(calculateArt106PfIsr(0, 1, 2026)).toEqual({ isrCents: 0, effectiveRatePct: 0 });
    expect(calculateArt106PfIsr(-5000, 3, 2026)).toEqual({ isrCents: 0, effectiveRatePct: 0 });

    // Mes 1 con $10,000 MXN: en 2026 cae en tramo 3 (límite 12,598.02, cuota 420.95, 10.88% sobre excedente de 7,168.52)
    const jan2026 = calculateArt106PfIsr(1_000_000, 1, 2026);
    expect(jan2026.bracketDetail?.marginalRatePct).toBe(10.88);
    expect(jan2026.bracketDetail?.lowerLimit).toBe(7168.52);
    expect(jan2026.bracketDetail?.cuotaFija).toBe(420.95);
    expect(jan2026.isrCents).toBe(Math.round((420.95 + (10000 - 7168.52) * 0.1088) * 100));

    // Mismo ingreso en 2025 paga más ISR porque los tramos no están actualizados por inflación
    const jan2025 = calculateArt106PfIsr(1_000_000, 1, 2025);
    expect(jan2025.isrCents).toBeGreaterThan(jan2026.isrCents);

    // Acumulado al periodo 3: el límite del tramo 1 se multiplica por 3 (844.59 * 3 = 2533.77)
    const mar2026 = calculateArt106PfIsr(200_000, 3, 2026);
    expect(mar2026.bracketDetail?.upperLimit).toBe(2533.77);
    expect(mar2026.bracketDetail?.marginalRatePct).toBe(1.92);
  });
});
