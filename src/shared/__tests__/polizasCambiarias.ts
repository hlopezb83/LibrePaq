import { expect, test } from 'bun:test';
import { buildAutoPolizaPlan, validateDoubleEntryMovements } from '../accounting-engine';
import { isZeroNetCfdi } from '../engine/auto-poliza-helpers';
import type { CfdiDocument } from '../types';
import { createMockCatalog } from './test-helpers';

export function probarPolizasCambiarias(catalogo: ReturnType<typeof createMockCatalog>) {
  const { accounts, byId } = catalogo;

  test('converts USD invoices to MXN using official exchange rate (NIF B-15 / Art. 20 CFF)', () => {
    const cfdiUsd: CfdiDocument = {
      id: 'cfdi-usd-1',
      companyId: 'comp-test',
      uuid: 'DD887766-5544-3322-1100-998877AABBCC',
      serie: 'INV',
      folio: '2026-USD',
      fecha: '2026-10-20',
      direction: 'RECIBIDO',
      tipoComprobante: 'I',
      emisorRfc: 'AWS010101XYZ',
      emisorNombre: 'AMAZON WEB SERVICES LLC',
      receptorRfc: 'SLO2204159A1',
      receptorNombre: 'SOLUCIONES LOGISTICAS DEL NORTE',
      conceptoPrincipal: 'Cloud Infrastructure Services',
      claveProdServ: '81112000',
      subtotal: 1000, // $1,000 USD
      descuento: 0,
      ivaTrasladado: 160, // $160 USD (16%)
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1160, // $1,160 USD
      moneda: 'USD',
      tipoCambio: 20.00, // $20.00 MXN / USD
      metodoPago: 'PPD',
      formaPago: '99',
      usoCfdi: 'G03',
      statusSat: 'VIGENTE',
      polizaId: null,
      xmlRaw: '<cfdi:Comprobante/>'
    };

    const plan = buildAutoPolizaPlan(cfdiUsd, accounts);
    expect(plan.polizaType).toBe('DIARIO');
    expect(plan.isBalanced).toBe(true);

    // Total MXN = $1,160 * 20 = $23,200 MXN
    const provMovement = plan.movements.find((m) => m.abono === 23200);
    expect(provMovement).toBeDefined();
    expect(provMovement?.abono).toBe(23200);

    // Subtotal MXN = $1,000 * 20 = $20,000 MXN
    const expenseMovement = plan.movements.find((m) => m.cargo === 20000);
    expect(expenseMovement).toBeDefined();

    // IVA MXN = $160 * 20 = $3,200 MXN
    const ivaMovement = plan.movements.find((m) => m.cargo === 3200);
    expect(ivaMovement).toBeDefined();

    const validation = validateDoubleEntryMovements(plan.movements, byId);
    expect(validation.totalCargo).toBe(23200);
    expect(validation.totalAbono).toBe(23200);
  });

  test('isZeroNetCfdi detects $0.01 subtotal - $0.01 descuento = $0.00 bank CFDIs while preserving REPs and retention CFDIs', () => {
    expect(
      isZeroNetCfdi({
        tipoComprobante: 'I',
        total: 0,
        subtotal: 0.01,
        descuento: 0.01
      })
    ).toBe(true);

    expect(
      isZeroNetCfdi({
        tipoComprobante: 'E',
        total: 0,
        subtotal: 0.01,
        descuento: 0.01
      })
    ).toBe(true);

    expect(
      isZeroNetCfdi({
        tipoComprobante: 'I',
        total: 116,
        subtotal: 100,
        descuento: 0
      })
    ).toBe(false);

    // CFDI con retenciones donde total = 0 pero subtotal neto > 0 debe seguir contabilizándose
    expect(
      isZeroNetCfdi({
        tipoComprobante: 'I',
        total: 0,
        subtotal: 100,
        descuento: 0
      })
    ).toBe(false);

    // REP (tipo P): lleva el importe en el complemento de pago
    expect(
      isZeroNetCfdi({
        tipoComprobante: 'P',
        total: 1500,
        subtotal: 0,
        descuento: 0
      })
    ).toBe(false);

    expect(
      isZeroNetCfdi({
        tipoComprobante: 'P',
        total: 0,
        subtotal: 0,
        descuento: 0
      })
    ).toBe(true);
  });
}
