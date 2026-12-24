import { inactiveRegistry } from './padron-fixture';
import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import type { Company } from '../src/shared/types';
import { preview, decide } from '../src/lib/librecarga/servicio';
import { company, context, day, event, uuid } from './librecarga-fixtures';

test('la vista previa de una nota consulta el origen de cada partida y revalida la regla al aprobar', async () => {
  const c = context(), credit = 'A0000000-0000-4000-8000-000000000002';
  const firm: Company = {
    id: company, name: 'Empresa', rfc: c.companyRfc, regimenFiscal: '601', codigoPostal: '01000',
    maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day,
  };
  const p = event('purchase_credit', {
    uuid: credit, relatedUuid: uuid, rfc: 'BBB010101BBB',
    allocations: [{ shipmentId: 'A', reference: 'Exp-A', mode: 'SEA', amount: 100 }],
  });
  const rule = {
    id: 'rk1', companyId: company, kind: 'purchase_credit', version: 1, concept: 'Flete',
    rfc: p.data.rfc, segmentId: 'mar', validFrom: day, validTo: day, active: true,
    targetId: 'acc-costo-cloud', category: 'flete_maritimo',
  };
  const xml = (id: string) => '<cfdi:Comprobante><cfdi:Conceptos>' +
    '<cfdi:Concepto Descripcion="Flete marítimo" Importe="100" ClaveProdServ="78141700"/>' +
    '</cfdi:Conceptos><tfd:TimbreFiscalDigital UUID="' + id + '"/></cfdi:Comprobante>';
  const original = {
    company_id: company, id: 'orig', uuid, tipo_comprobante: 'I', fecha: day, direction: 'RECIBIDO',
    emisor_rfc: p.data.rfc, receptor_rfc: firm.rfc, poliza_id: 'journal', status_sat: 'VIGENTE',
    moneda: 'MXN', tipo_cambio: 1, metodo_pago: 'PPD', forma_pago: '99', subtotal: 100, descuento: 0, total: 116,
    iva_trasladado: 16, isr_retenido: 0, iva_retenido: 0, concepto_principal: 'Flete marítimo',
    clave_prod_serv: '78141700', xml_raw: xml(uuid), uso_cfdi: 'G03', emisor_nombre: 'Comercial', deductible_pct: 100,
  };
  const note = {
    ...original, id: 'note', tipo_comprobante: 'E', uuid: credit, uuid_relacionado: uuid,
    poliza_id: null, xml_raw: xml(credit),
  };
  let approved = false, shipmentId = 'A';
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
        case 'lc_mappings': return Response.json([...c.mappings, {
          key: 'mode:SEA', company_id: company, segment_id: 'mar', account_id: null,
        }]);
        case 'business_segments': return Response.json([{ id: 'mar', code: 'M', name: 'Marítimo', is_active: true }]);
        case 'cfdi_documents':
          expect(params.get('company_id')).toBe('eq.' + company);
          return Response.json(params.get('uuid') === 'ilike.' + credit ? [note] : [original]);
        case 'polizas':
          expect(params.get('company_id')).toBe('eq.' + company);
          return Response.json({ id: 'journal', fecha: day, folio: 1, tipo: 'DIARIO' });
        case 'poliza_movements':
          expect(params.get('poliza_id')).toBe('eq.journal');
          return Response.json([
            { id: 'm1', account_id: 'acc-honorarios', cfdi_uuid: credit, business_segment_id: 'mar', cargo: 50 },
            { id: 'm2', account_id: rule.targetId, cfdi_uuid: uuid, business_segment_id: 'mar', cargo: 100 },
            { id: 'm3', account_id: 'acc-bancos', cfdi_uuid: uuid, cargo: 16 },
          ]);
        case 'lc_shipments':
          expect(params.get('company_id')).toBe('eq.' + company);
          return Response.json([{ movement_id: 'm2', shipment_id: shipmentId }]);
        case 'lc_reclass_rules':
          expect(JSON.parse(String(init?.body))).toEqual({ p_company: company });
          return Response.json([rule]);
        case 'lc_review':
          approved = true;
          expect(JSON.parse(String(init?.body)).p_poliza.reclassRules).toEqual([
            { id: rule.id, version: rule.version, targetId: rule.targetId },
          ]);
          return Response.json({ status: 'approved' });
        case 'period_locks':
        case 'sat_efos_69b':
        case 'third_parties':
        case 'accounting_rules': return Response.json([]);
        default: throw Error('Ruta sin simular');
      }
    }, { preconnect: () => {} }) },
  });
  const shown = await preview(firm, p.id, c.options, stub);
  expect(shown.movements.find(m => m.reclassRule)).toMatchObject({ shipmentId: 'A', abono: 100 });
  shipmentId = 'B';
  await expect(preview(firm, p.id, c.options, stub)).rejects.toThrow('original');
  shipmentId = 'A';
  rule.version = 2;
  await expect(decide(firm, p, c.options, 'approve', '', shown, stub)).rejects.toThrow('Cambió');
  expect(approved).toBe(false);
  const refreshed = await preview(firm, p.id, c.options, stub);
  await decide(firm, p, c.options, 'approve', '', refreshed, stub);
  expect(approved).toBe(true);
});
