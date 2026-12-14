import { expect, test } from 'bun:test';
import { db } from '../src/server/connection';
import { initDatabase } from '../src/server/schema';
import { getAnnualTaxInputsRepo, saveAnnualTaxInputsRepo } from '../src/server/repositories/annual-tax-inputs';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { annualTaxRoutes } from '../src/server/routes/annual-tax.routes';
import { withBooks } from './repositorios-escenarios';

initDatabase();

function payment(id: string) {
  return db.query(`SELECT * FROM tax_parameters WHERE company_id = ? AND ejercicio = 2026 AND periodo = 13`).get(id);
}

test('El pago aislado conserva exactamente las capturas históricas omitidas de deducciones y régimen 605', () => {
  withBooks(({ id }) => {
    saveAnnualTaxInputsRepo(id, 2026, { cucaInicial: 128 });
    const original = { sueldos_605_inputs: '{"formatoAnterior":true}', deducciones_personales: 12.345 };
    db.prepare(`UPDATE annual_tax_snapshots SET sueldos_605_inputs = ?, deducciones_personales = ?
      WHERE company_id = ? AND ejercicio = 2026`).run(original.sueldos_605_inputs, original.deducciones_personales, id);
    const read = () => db.query(`SELECT sueldos_605_inputs, deducciones_personales
      FROM annual_tax_snapshots WHERE company_id = ? AND ejercicio = 2026`).get(id);
    saveAnnualTaxInputsRepo(id, 2026, { pagosProvisionalesEfectuados: 91.26 });
    expect(read()).toEqual(original);
    expect(() => saveAnnualTaxInputsRepo(id, 2026, { deduccionesPersonales: NaN })).toThrow();
    expect(read()).toEqual(original);
    saveAnnualTaxInputsRepo(id, 2026, { sueldos605Inputs: null });
    expect(read()).toEqual({ ...original, sueldos_605_inputs: null });
    saveAnnualTaxInputsRepo(id, 2026, { deduccionesPersonales: 0 });
    expect(read()).toEqual({ deducciones_personales: 0, sueldos_605_inputs: null });
    expect(payment(id)).toMatchObject({ pagos_provisionales_anteriores: 91.26 });
  });
});

test('La ruta de escritorio rechaza una captura inválida sin convertirla en cero y acepta el cero explícito', async () => {
  const userId = 'contador_cierre_sqlite';
  const { id } = createCompanyRecord({ name: 'Prueba de cierre', userId, rfc: 'CIE260101AA1',
    regimenFiscal: '601', codigoPostal: '64000', currentYear: 2026, currentPeriod: 12 });
  const post = (data: unknown) => annualTaxRoutes.request(`/companies/${id}/annual-tax`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
    body: typeof data === 'string' ? data : JSON.stringify(data),
  });
  try {
    const manual = { interesesHipotecariosD05: 40, interesesBancarios614: 32, isrRetenidoBancos614: 5,
      nivelColegiaturaD10: 'PRIMARIA' };
    expect((await post({ companyId: id, ejercicio: '2026', pagosProvisionalesEfectuados: '310.74',
      deduccionesPersonales: 37.80, sueldos605Inputs: manual })).status).toBe(200);
    const original = getAnnualTaxInputsRepo(id, 2026);
    expect(original).toMatchObject({ sueldos605Inputs: manual, deduccionesPersonales: 37.80 });
    expect(payment(id)).toMatchObject({ pagos_provisionales_anteriores: 310.74 });
    const invalid = [null, NaN, Infinity, 'NaN', '', ' ', '12 MXN', false, true, [], [0], {}, 1e12];
    for (const change of [
      ...invalid.map(pagosProvisionalesEfectuados => ({ pagosProvisionalesEfectuados })),
      { deduccionesPersonales: null }, { sueldos605Inputs: {} }, { sueldos605Inputs: false },
      { ejercicio: null }, { companyId: 'otra' }, { cucaInicial: true },
    ]) {
      expect((await post({ ejercicio: 2026, cucaInicial: 90, ...change })).status).toBe(400);
    }
    expect((await post('{')).status).toBe(400);
    expect(getAnnualTaxInputsRepo(id, 2026)).toEqual(original);
    expect(payment(id)).toMatchObject({ pagos_provisionales_anteriores: 310.74 });
    expect((await post({ year: 2026, pagosProvisionalesEfectuados: 0 })).status).toBe(200);
    expect(payment(id)).toMatchObject({ pagos_provisionales_anteriores: 0, override_pagos_anteriores: 1 });
    expect(getAnnualTaxInputsRepo(id, 2026)).toMatchObject({ sueldos605Inputs: manual, deduccionesPersonales: 37.80 });
    expect((await post({ ejercicio: 2026, deduccionesPersonales: 0, sueldos605Inputs: null })).status).toBe(200);
    expect(getAnnualTaxInputsRepo(id, 2026).sueldos605Inputs).toBeUndefined();
    expect(getAnnualTaxInputsRepo(id, 2026).deduccionesPersonales).toBe(0);
  } finally {
    deleteCompanyRecord(id, userId);
  }
});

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
