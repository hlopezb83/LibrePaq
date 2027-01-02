import { inactiveRegistry } from './padron-fixture';
import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import type { Company } from '../src/shared/types';
import { preview, decide } from '../src/lib/librecarga/servicio';
import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { checkRepApplications } from '../src/lib/librecarga/rep';
import { amount, cfdi, company, context, day, event, id, uuid } from './librecarga-fixtures';

const rep = 'A0000000-0000-4000-8000-000000000002';
const dr = {
  idDocumento: uuid, impPagado: 116, impSaldoAnt: 116, impSaldoInsoluto: 0,
  pagoMoneda: 'MXN', monedaDr: 'MXN', numParcialidad: 1, fechaPago: day,
};
for (const supplier of [false, true]) {
  test('el REP ' + (supplier ? 'recibido' : 'emitido') + ' se coteja en la bóveda al revisar y al aprobar', async () => {
    const c = context();
    const firm: Company = {
      id: company, name: 'Empresa', rfc: c.companyRfc, regimenFiscal: '601', codigoPostal: '01000',
      maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day,
    };
    const p = event('rep', { relatedUuid: uuid });
    if (supplier) {
      p.status = 'blocked';
      p.source = 'supplier:payment';
      p.data.state = 'pending';
      c.options.repUuid = rep;
    } else {
      p.data.uuid = rep;
      p.data.xml = '<xml/>';
    }
    const source = cfdi(p);
    const original = {
      company_id: company, id: 'invoice', uuid, tipo_comprobante: 'I', fecha: day, direction: source.direction,
      emisor_rfc: source.emisorRfc, receptor_rfc: source.receptorRfc, poliza_id: 'journal', status_sat: 'VIGENTE',
      moneda: 'MXN', tipo_cambio: 1, metodo_pago: 'PPD', forma_pago: '99', subtotal: 100, descuento: 0, total: 116,
      iva_trasladado: 16, isr_retenido: 0, iva_retenido: 0, concepto_principal: 'Servicio',
      clave_prod_serv: '78141700', xml_raw: '', uso_cfdi: 'G03', emisor_nombre: 'Comercial', deductible_pct: 100,
    };
    const payment = {
      ...original, id: 'payment', tipo_comprobante: 'P', uuid: rep, uuid_relacionado: uuid,
      poliza_id: null, fecha_pago: day, related_docs: [dr], subtotal: 116, iva_trasladado: 0,
      xml_raw: supplier ? '' : '<xml />',
    };
    let checks = 0, reviews = 0, comparisons = 0;
    let verdict: boolean | string = true;
    let equivalent: boolean | 'error' = true;
    const stub = createClient<Database>('http://127.0.0.1:9', 'test', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input)), params = url.searchParams;
        switch (url.pathname.split('/').at(-1)) {
          case 'lc_proposals': return Response.json(p);
          case 'bank_registry': return Response.json(inactiveRegistry);
          case 'accounts': return Response.json(c.accounts.map(a => ({
            ...a, company_id: company, is_affectable: true, sat_group_code: a.satGroupCode,
          })));
          case 'lc_mappings': return Response.json(c.mappings);
          case 'cfdi_documents': {
            expect(params.get('company_id')).toBe('eq.' + company);
            const filter = params.get('uuid');
            if (filter === 'ilike.' + rep) return Response.json([payment]);
            expect(filter?.toUpperCase()).toContain(uuid);
            return Response.json([original]);
          }
          case 'lc_preview_xml_matches':
            comparisons++;
            expect(JSON.parse(String(init?.body))).toEqual({ p_company: company, p_event: p.id, p_uuid: rep });
            return equivalent === 'error'
              ? Response.json({ message: 'No disponible' }, { status: 400 }) : Response.json(equivalent);
          case 'lc_rep_check':
            checks++;
            expect(JSON.parse(String(init?.body))).toEqual({ p_company: company, p_event: p.id, p_rep: rep });
            return typeof verdict === 'string'
              ? Response.json({ message: verdict }, { status: 400 }) : Response.json(verdict);
          case 'lc_review':
            reviews++;
            return Response.json({ status: 'approved' });
          case 'period_locks':
          case 'sat_efos_69b':
          case 'third_parties':
          case 'business_segments':
          case 'accounting_rules': return Response.json([]);
          default: throw Error('Ruta sin simular');
        }
      }, { preconnect: () => {} }) },
    });
    const shown = await preview(firm, p.id, c.options, stub);
    expect(amount(shown.movements, 'acc-bancos')).toBe(0);
    expect(checks).toBe(1);
    expect(comparisons).toBe(supplier ? 0 : 1);
    if (!supplier) {
      equivalent = false;
      await expect(decide(firm, p, c.options, 'approve', '', shown, stub)).rejects.toThrow('requieren revisión');
      equivalent = 'error';
      await expect(preview(firm, p.id, c.options, stub)).rejects.toThrow('No se pudo verificar');
      expect(checks).toBe(1);
      expect(reviews).toBe(0);
      equivalent = true;
    }
    verdict = 'LC_REP_DUPLICATE';
    await expect(decide(firm, p, c.options, 'approve', '', shown, stub)).rejects.toThrow('Otro REP vigente');
    expect(checks).toBe(2);
    expect(reviews).toBe(0);
    verdict = false;
    await expect(preview(firm, p.id, c.options, stub)).rejects.toThrow('comprobar la parcialidad');
    verdict = 'LC_BANK_CURRENCY';
    await expect(preview(firm, p.id, c.options, stub)).rejects.toThrow('mayor que 1');
    verdict = true;
    await decide(firm, p, c.options, 'approve', '', shown, stub);
    expect(reviews).toBe(1);
  });
}

test('USD y EUR rechazan la paridad de relleno en el evento, el documento y la cuenta de destino', () => {
  for (const currency of ['USD', 'EUR'] as const) {
    const c = context();
    for (const rate of [null, -1, 0, 0.99, 1]) {
      for (const kind of ['payment', 'receipt', 'advance', 'purchase', 'sale'] as const) {
        const p = event(kind, { currency, rate });
        c.cfdi = cfdi(p, { moneda: currency, tipoCambio: 18 });
        expect(() => build(p, c)).toThrow('tipo de cambio');
      }
    }
    const sale = event('sale', { currency, rate: 1.00001 });
    c.cfdi = cfdi(sale, { moneda: currency, tipoCambio: 1 });
    expect(() => build(sale, c)).toThrow('tipo de cambio');
    if (currency === 'USD') c.accounts.find(a => a.id === id(c, 'bank:bank-2'))!.currency = 'USD';
    const transfer = event('transfer', { amount: 100, targetCurrency: currency, targetBankId: 'bank-2', targetAmount: 100 });
    expect(() => build(transfer, c)).toThrow('tipo de cambio');
    const payment = event('receipt', { applications: [{ id: 'a', uuid, applied: 116, currency, amount: 116, rate: 1 }] });
    c.documents = [cfdi(sale, { moneda: currency, tipoCambio: 1.00001 })];
    expect(() => build(payment, c)).toThrow('tipo de cambio');
  }
});

test('el REP distingue EquivalenciaDR fraccionaria de la paridad en pesos de la factura USD', () => {
  const p = event('rep', { uuid: rep, relatedUuid: uuid,
    applications: [{ id: 'a', uuid, amount: 116, applied: 5.8, currency: 'USD', rate: 20 }] });
  const invoice = cfdi(p, { moneda: 'USD', tipoCambio: 20 });
  const proof = cfdi(p, { uuid: rep, tipoComprobante: 'P',
    relatedDocs: [{ ...dr, monedaDr: 'USD', equivalenciaDr: 0.05, impPagado: 5.8, impSaldoAnt: 5.8 }] });
  expect(() => checkRepApplications(proof, p, [invoice])).not.toThrow();
  expect(() => checkRepApplications(proof, p, [{ ...invoice, tipoCambio: 1 }])).toThrow('tipo de cambio');
  p.data.applications![0]!.rate = 1;
  expect(() => checkRepApplications(proof, p, [invoice])).toThrow('tipo de cambio');
});
