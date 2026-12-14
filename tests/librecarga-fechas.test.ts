import { describe, expect, test } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import { Revision } from '../src/views/librecarga/Revision';
import { buildLibreCargaProposal as build, initialReviewDate, minimumReviewDate } from '../src/lib/librecarga/propuesta';
import type { PlanContext, Proposal } from '../src/lib/librecarga/types';
import type { Company } from '../src/shared/types';

const company: Company = {
  id: 'comp', name: 'Demo', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '64000',
  maskFormat: '', currentYear: 2026, currentPeriod: 11, createdAt: '2026-11-01',
};
const p: Proposal = {
  id: 'evt', kind: 'sale', source: 'PC724', company_id: company.id, version: 2,
  previous_poliza_id: 'journal', poliza_id: null, status: 'pending', reason: null,
  created_at: '2026-11-29', updated_at: '2026-11-29',
  data: {
    date: '2026-11-10', currency: 'MXN', rate: 1, state: 'cancelled', amount: 116,
    reference: 'PC724', cancelledOn: '2026-11-29',
  },
};
function context(date: string, previousJournalDate = '2026-11-10'): PlanContext {
  return {
    companyId: company.id, companyRfc: company.rfc, documents: [], accounts: [], mappings: [],
    segments: [], parties: [], locked: false, previousJournalDate, options: {date, openingVerified: false},
  };
}
function input(proposal: Proposal) {
  const revision = h(Revision, {p: proposal, company, connected: true, close() {}});
  const html = renderToStaticMarkup(h(QueryClientProvider, {client: new QueryClient()},
    h(ToastProvider, {children: revision})));
  return html.match(/<input[^>]*type="date"[^>]*>/)?.[0];
}

describe('P1-02 • fechas de reversión LibreCarga', () => {
  test('no retrocede antes de la venta o la fecha de baja', () => {
    for (const date of ['2026-11-02','2026-11-10','2026-11-28']) {
      expect(() => build(p, context(date))).toThrow('2026-11-29');
    }
    expect(build(p, context('2026-11-29')).poliza.fecha).toBe('2026-11-29');
  });
  test('respeta el asiento posterior y el cierre al ajustar o cancelar', () => {
    expect(() => build(p, context('2026-11-29', '2026-11-30'))).toThrow('2026-11-30');
    const correction: Proposal = {...p, data: {...p.data, state: 'active', cancelledOn: undefined}};
    expect(() => build(correction, context('2026-11-12','2026-11-15'))).toThrow('2026-11-15');
    expect(() => build(p, {...context('2026-11-29'),locked:true})).toThrow('abierto');
    expect(build(p, context('2026-12-01')).poliza.periodo).toBe(12);
    expect(() => build({...p, data:{...p.data,cancelledOn:'2026-11-31'}},context('2026-12-01'))).toThrow('cancelación');
  });
  test('la interfaz propone la fecha efectiva y pide fecha manual si falta evidencia', () => {
    const field = input(p);
    expect(field).toContain('min="2026-11-29"');
    expect(field).toContain('value="2026-11-29"');
    const unknown = input({...p,data:{...p.data,cancelledOn:undefined}});
    expect(unknown).toContain('min="2026-11-10"');
    expect(unknown).toContain('value=""');
  });
});

describe('Fechas efectivas de LibreCarga', () => {
  const base: Proposal = {
    ...p, previous_poliza_id: null,
    data: {...p.data, state: 'active', date: '2026-11-11', cancelledOn: undefined},
  };
  test('FIN-03 • conserva la fecha de depósito y propone la fecha de desvinculación', () => {
    const cartola: Proposal = {
      ...base, kind: 'receipt', source: 'bank:mov',
      data: {...base.data, category: 'banco_sin_aplicacion', support: 'mov', reclassifiedOn: '2026-11-16'},
    };
    const field = input(cartola);
    expect(field).toContain('min="2026-11-16"');
    expect(field).toContain('value="2026-11-16"');
    expect(cartola.data.date).toBe('2026-11-11');
    expect(() => build(cartola, context('2026-11-15'))).toThrow('2026-11-16');
    expect(initialReviewDate({...cartola,data:{...cartola.data,reclassifiedOn:undefined}})).toBe('2026-11-11');
    expect(initialReviewDate({...cartola,data:{...cartola.data,opening:true,cutoff:'2026-12-01'}})).toBe('2026-12-01');
  });
  test('FIN-04 • no adelanta el REP al pago ni la provisión a su fecha de origen', () => {
    const rep: Proposal = {
      ...base, kind: 'rep', data: {...base.data, date: '2026-11-13', paymentOn: '2026-11-11'},
    };
    expect(input(rep)).toContain('min="2026-11-11"');
    expect(initialReviewDate(rep)).toBe('2026-11-13');
    expect(() => build(rep, context('2026-11-02'))).toThrow('2026-11-11');
    expect(minimumReviewDate({...rep,data:{...rep.data,paymentOn:undefined}})).toBe('2026-11-13');
    expect(minimumReviewDate({...rep,source:'supplier:payment'})).toBe('2026-11-13');
    for (const kind of ['accrual_cost', 'accrual_income'] as const) {
      const accrual = {...base, kind, data: {...base.data, date: '2026-11-24'}};
      expect(input(accrual)).toContain('min="2026-11-24"');
      expect(() => build(accrual, context('2026-11-02'))).toThrow('2026-11-24');
    }
  });
  test('FIN-06 y FIN-07 • la baja posterior no modifica el período de origen', () => {
    for (const kind of ['payment', 'purchase_credit'] as const) {
      const cancelled = {...p, kind, data: {...p.data, cancelledOn: '2026-12-13'}};
      expect(input(cancelled)).toContain('min="2026-12-13"');
      expect(() => build(cancelled, context('2026-11-30'))).toThrow('2026-12-13');
      expect(build(cancelled, context(initialReviewDate(cancelled))).poliza.periodo).toBe(12);
    }
    const legacy: Proposal = {...p,kind:'payment',data:{...p.data,cancelledOn:undefined}};
    expect(initialReviewDate(legacy)).toBe('');
    expect(() => build(legacy, context('2026-11-30'))).toThrow('Reprocesa');
  });
});
