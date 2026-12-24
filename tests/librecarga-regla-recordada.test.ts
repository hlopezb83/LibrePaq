import { inactiveRegistry } from './padron-fixture';
import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import type { Company } from '../src/shared/types';
import { preview, decide } from '../src/lib/librecarga/servicio';
import { ruleOrigin, saveRule } from '../src/lib/librecarga/reclasificacion';
import { company, context, day, event, uuid } from './librecarga-fixtures';

test('la misma previsualización que usa el lote exige empresa, RFC, tipo, concepto completo, clave SAT y vigencia', async () => {
  const c = context();
  const firm: Company = { id: company, name: 'Demo', rfc: c.companyRfc, regimenFiscal: '601', codigoPostal: '01000',
    maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day };
  const rfc = 'BBB010101BBB';
  const p = event('purchase', { uuid, rfc });
  c.mappings.find(m => m.key === 'role:cost')!.account_id = 'acc-honorarios';
  const origin = { companyId: company, sourceEvent: 'aprobada', kind: 'purchase' as const, concept: 'Flete nacional',
    satCode: '78101800', rfc, segmentId: null, targetId: 'acc-costo-cloud' };
  const evidence = { ...origin, date: day, supplier: 'Comercial', targetCode: '501-01-001', targetName: 'Fletes' };
  const rule = { ...origin, id: 'rk1', version: 1, validFrom: day, validTo: day, active: true, category: 'flete' };
  let current: object = rule;
  const concept = '<cfdi:Concepto Descripcion="Flete nacional" Importe="100" ClaveProdServ="78101800"/>';
  const invoice = {
    company_id: company, id: 'orig', uuid, tipo_comprobante: 'I', fecha: day, direction: 'RECIBIDO',
    emisor_rfc: p.data.rfc, receptor_rfc: firm.rfc, poliza_id: null, status_sat: 'VIGENTE',
    moneda: 'MXN', tipo_cambio: 1, metodo_pago: 'PPD', forma_pago: '99', subtotal: 100, descuento: 0, total: 116,
    iva_trasladado: 16, isr_retenido: 0, iva_retenido: 0, concepto_principal: origin.concept, clave_prod_serv: origin.satCode,
    xml_raw: '<cfdi:Comprobante><cfdi:Conceptos>' + concept +
      '</cfdi:Conceptos><tfd:TimbreFiscalDigital UUID="' + uuid + '"/></cfdi:Comprobante>',
    uso_cfdi: 'G03', emisor_nombre: 'Comercial', deductible_pct: 100,
  };
  let reviews = 0;
  const db = createClient<Database>('http://127.0.0.1:9', 'test', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      switch (url.pathname.split('/').at(-1)) {
        case 'lc_reclass_origin': return Response.json(evidence);
        case 'lc_reclass_rule': return Response.json({ message: 'LC_RECLASS_OVERLAP' }, { status: 400 });
        case 'lc_proposals': return Response.json(p);
        case 'bank_registry': return Response.json(inactiveRegistry);
        case 'accounts': return Response.json(c.accounts.map(a => ({
          ...a, company_id: company, is_affectable: true, sat_group_code: a.satGroupCode,
        })));
        case 'lc_mappings': return Response.json(c.mappings);
        case 'cfdi_documents': return Response.json([invoice]);
        case 'lc_reclass_rules':
          expect(JSON.parse(String(init?.body))).toEqual({ p_company: company });
          return Response.json([current]);
        case 'lc_review': reviews++; return Response.json({ status: 'approved' });
        case 'business_segments':
        case 'period_locks':
        case 'sat_efos_69b':
        case 'third_parties':
        case 'accounting_rules': return Response.json([]);
        default: throw Error('Ruta sin simular ' + url.pathname);
      }
    }, { preconnect() {} }) },
  });
  expect(await ruleOrigin(company, origin.sourceEvent, db)).toEqual(evidence);
  await expect(ruleOrigin('otra', origin.sourceEvent, db)).rejects.toThrow('CFDI');
  await expect(saveRule(company, rule, db)).rejects.toThrow('Ya existe');
  const show = () => preview(firm, p.id, c.options, db);
  const shown = await show();
  expect(shown.poliza.reclassRules).toEqual([{ id: rule.id, version: 1, targetId: rule.targetId }]);
  expect(shown.movements.find(m => m.reclassRule)).toMatchObject({ accountId: rule.targetId, cargo: 100 });
  for (const change of [
    { companyId: 'otra' }, { kind: 'purchase_credit' }, { validFrom: '2027-01-01' }, { validTo: '2026-01-01' },
    { concept: 'Flete' }, { satCode: '78101801' }, { rfc: 'CCC010101CCC' }, { active: false },
  ]) {
    current = { ...rule, ...change };
    const different = await show();
    expect(different.poliza.reclassRules).toBeUndefined();
    expect(different.movements.some(m => m.accountId === 'acc-honorarios' && m.cargo === 100)).toBe(true);
  }
  await expect(decide(firm, p, c.options, 'approve', '', shown, db)).rejects.toThrow('Cambió');
  expect(reviews).toBe(0);
  current = rule;
  invoice.xml_raw = invoice.xml_raw.replace(concept, concept.replace('100', '50') +
    concept.replace('100', '50').replace('Flete nacional', 'Otros servicios'));
  await expect(show()).rejects.toThrow('un solo concepto');
});
