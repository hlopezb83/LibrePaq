import { expect, test } from 'bun:test';
import { db } from '../src/server/connection';
import { initDatabase } from '../src/server/schema';
import { getAnnualTaxInputsRepo, saveAnnualTaxInputsRepo } from '../src/server/repositories/annual-tax-inputs';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import { withBooks } from './repositorios-escenarios';

initDatabase();

function payment(id: string) {
  return db.query(`SELECT * FROM tax_parameters WHERE company_id = ? AND ejercicio = 2026 AND periodo = 13`).get(id);
}

test('El fallo de P13 después del resumen revierte altas y actualizaciones en escritorio', () => {
  withBooks(({ id }) => {
    const fail = () => saveAnnualTaxInputsRepo(id, 2026, { cucaInicial: 400, pagosProvisionalesEfectuados: 501 });
    db.exec(`CREATE TEMP TRIGGER fallar_pago BEFORE INSERT ON tax_parameters
      WHEN NEW.periodo = 13 AND NEW.pagos_provisionales_anteriores = 501 AND EXISTS (
        SELECT 1 FROM annual_tax_snapshots WHERE company_id = NEW.company_id
          AND ejercicio = NEW.ejercicio AND cuca_inicial = 400
      ) BEGIN SELECT RAISE(ABORT, 'Pago rechazado por prueba'); END`);
    try {
      expect(fail).toThrow('Pago rechazado por prueba');
      expect(getAnnualTaxInputsRepo(id, 2026).updatedAt).toBeUndefined();
      expect(payment(id)).toBeNull();
      const original = saveAnnualTaxInputsRepo(id, 2026, { cucaInicial: 120, pagosProvisionalesEfectuados: 327.26 });
      const before = payment(id);
      expect(before).toMatchObject({ pagos_provisionales_anteriores: 327.26 });
      expect(fail).toThrow('Pago rechazado por prueba');
      expect(() => saveAnnualTaxInputsRepo(id, 2026, { cucaInicial: 999, pagosProvisionalesEfectuados: NaN })).toThrow();
      expect(getAnnualTaxInputsRepo(id, 2026)).toEqual(original);
      expect(payment(id)).toEqual(before);
    } finally {
      db.exec('DROP TRIGGER temp.fallar_pago');
    }
  });
});

test('P13 hereda diciembre al crearse, conserva el pago omitido y permite cero sin pisar otras cifras', () => {
  withBooks(({ id }) => {
    for (const period of [0, 12]) {
      db.prepare(`INSERT OR REPLACE INTO tax_parameters
        (company_id, ejercicio, periodo, coeficiente_utilidad, perdidas_fiscales_pendientes,
         pagos_provisionales_anteriores, saldo_favor_iva_anterior, tipo_cambio_dof_cierre, ptu_pagada_ejercicio)
        VALUES (?, 2026, ?, 0.1845, 205, 0, 0, 19.71, ?)`).run(id, period, 103 + period);
    }
    saveAnnualTaxInputsRepo(id, 2026, { pagosProvisionalesEfectuados: 6.35 });
    expect(payment(id)).toMatchObject({ coeficiente_utilidad: 0.1845, ptu_pagada_ejercicio: 115 });
    db.prepare('UPDATE tax_parameters SET ptu_pagada_ejercicio = 232 WHERE company_id = ? AND periodo = 13').run(id);
    saveAnnualTaxInputsRepo(id, 2026, { cucaInicial: 39.80 });
    expect(payment(id)).toMatchObject({ pagos_provisionales_anteriores: 6.35 });
    const original = saveAnnualTaxInputsRepo(id, 2026, { pagosProvisionalesEfectuados: 0 });
    for (const period of [12, 13]) {
      setPeriodLock(id, 2026, period, true);
      expect(() => saveAnnualTaxInputsRepo(id, 2026, { cucaInicial: 55, pagosProvisionalesEfectuados: 1 })).toThrow(/CERRADO/);
      setPeriodLock(id, 2026, period, false);
    }
    expect(getAnnualTaxInputsRepo(id, 2026)).toEqual(original);
    expect(payment(id)).toMatchObject({ ptu_pagada_ejercicio: 232, pagos_provisionales_anteriores: 0, override_pagos_anteriores: 1 });
  });
});
