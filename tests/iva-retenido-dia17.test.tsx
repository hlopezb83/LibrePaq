import { expect, test } from 'bun:test';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import { accumulateCompanyCfdisForMonitor } from '../src/shared/engine/despacho-monitor-cfdi.helper';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import { buildTaxProvisionMovements } from '../src/shared/engine/tax-provision.engine';
import type { Poliza } from '../src/shared/types';
import { PapelDia17Contenido } from '../src/views/fiscal-bancos/PapelDia17Contenido';
import { usePanelDia17 } from '../src/views/fiscal-bancos/PapelDia17Tab';
import { base, company } from './fiscal-bancos-escenarios';
import { render, screenState } from './fiscal-bancos-render';
import { cfdi, event } from './librecarga-fixtures';

const { companyId, year: ejercicio, period: periodo } = base;
const fecha = '2025-10-20';

test('el monitor acredita el IVA neto en pesos y revierte la parte retenida de una nota de crédito', () => {
  const invoice = {
    company_id: companyId, fecha, direction: 'RECIBIDO', tipo_comprobante: 'I', metodo_pago: 'PUE',
    moneda: 'USD', tipo_cambio: 18.5, subtotal: 100, iva_trasladado: 16, iva_retenido: 4, total: 112,
  };
  const credit = { ...invoice, tipo_comprobante: 'E', subtotal: 25, iva_trasladado: 4, iva_retenido: 1, total: 28 };
  const paid = accumulateCompanyCfdisForMonitor([invoice], companyId, ejercicio, periodo, false);
  expect([paid.ivaAcredCents, paid.ivaRetPorPagarCents]).toEqual([22200, 7400]);
  const net = accumulateCompanyCfdisForMonitor([credit], companyId, ejercicio, periodo, false, paid);
  expect([net.ivaAcredCents, net.ivaRetPorPagarCents]).toEqual([16650, 5550]);
});

test('Día 17 conserva el IVA bruto en libros e identifica la retención que bloquea la provisión', () => {
  const panel = screenState(() => usePanelDia17({ ...base, onOpenDeliverable: () => {} }));
  const doc = cfdi(event('purchase'), {
    companyId, fecha, metodoPago: 'PUE', formaPago: '03', ivaRetenido: 4.2, total: 111.8, polizaId: 'egreso',
  });
  const { byId } = createMockCatalog();
  const entries = [
    ['acc-honorarios', 100, 0], ['acc-iva-acreditable', 16, 0],
    ['acc-ret-iva', 0, 4.2], ['acc-bancos', 0, 111.8],
  ] as const;
  const trialBalance = entries.map(([id, periodCharges, periodCredits]) => {
    const account = byId.get(id)!;
    return { ...account, companyId, initialBalanceComputed: 0, periodCharges, periodCredits,
      finalBalance: (periodCharges - periodCredits) * (account.nature === 'DEUDORA' ? 1 : -1) };
  });
  const poliza: Poliza = {
    id: 'egreso', companyId, ejercicio, periodo, fecha, createdAt: fecha, folio: 73, tipo: 'EGRESO',
    concepto: 'Honorarios', origin: 'MANUAL', cfdiUuid: doc.uuid, isBalanced: true, totalCargos: 116, totalAbonos: 116,
    movements: trialBalance.map(a => ({
      id: 'm-' + a.id, polizaId: 'egreso', accountId: a.id, accountName: a.name, accountCode: a.code,
      cargo: a.periodCharges, abono: a.periodCredits, referencia: 'Pago', concepto: 'Honorarios', cfdiUuid: doc.uuid,
    })),
  };
  const workpaper = computeFiscalWorkpaperFromTrialBalance({
    company, ejercicio, periodo, parameters: panel.workpaper!.parameters, trialBalance, cfdis: [doc], periodPolizas: [poliza],
  });
  expect(workpaper.ivaDefinitivo.ivaAcreditablePagado).toBe(16);
  expect(workpaper.ivaDefinitivo.ivaBrutoPorRevisar).toEqual([{ folio: 73, uuid: doc.uuid, amount: 4.2 }]);
  expect(workpaper).toMatchObject({ alerts: [expect.stringContaining('Conciliar IVA bruto en 118')] });
  expect(() => buildTaxProvisionMovements(workpaper, trialBalance, periodo, ejercicio)).toThrow('Concilie los CFDI');
  const html = render(<PapelDia17Contenido {...panel} workpaper={workpaper} />);
  expect(html).toContain('La provisión está bloqueada');
  expect(html).toContain(`Póliza 73 · ${doc.uuid} · retención por revisar $ 4.20`);
});
