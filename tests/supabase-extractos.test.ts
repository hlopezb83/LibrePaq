import { inactiveRegistry } from './padron-fixture';
import { expect, test, spyOn } from 'bun:test';
import { supabaseBankN1 } from '../src/lib/supabase/supabase-bank-n1';
import { supabaseBank } from '../src/lib/supabase/supabase-bank';
import { supabaseCfdi } from '../src/lib/supabase/supabase-cfdi';
import { withLocalQueries } from './supabase-lecturas-locales';

const companyId = 'empresa', accountId = 'banco';
const payload = { companyId, fecha: '2026-12-05', subtotal: 100.25, isrRetenido: 2.01, ivaRetenido: 1.99 };
const sample = { id: 'c', company_id: companyId, uuid: 'uuid', fecha: payload.fecha,
  tipo_comprobante: 'N', direction: 'RECIBIDO', status_sat: 'VIGENTE', moneda: 'MXN', total: 100.25 };

test('una captura conserva base e impuestos y detiene el registro duplicado', async () => {
  const writes: URL[] = [];
  let duplicate = false;
  await withLocalQueries((url, init) => {
    if (url.pathname.endsWith('companies')) return Response.json([{ name:'Empresa', rfc:'AAA010101AAA' }]);
    if (url.pathname.endsWith('cfdi_documents')) {
      if (init?.method === 'POST') {
        writes.push(url);
        return Response.json(JSON.parse(String(init.body)));
      }
      return Response.json(duplicate ? [sample] : []);
    }
    return Response.json([]);
  }, async () => {
    const saved = await supabaseCfdi.uploadCfdi(payload);
    expect([saved.companyId, saved.total, saved.subtotal, saved.ivaTrasladado])
      .toEqual([companyId,112.29,100.25,16.04]);
    duplicate = true;
    await expect(supabaseCfdi.uploadCfdi(payload)).rejects.toThrow('DUPLICATE_CFDI');
    expect(writes).toHaveLength(1);
  });
});

test('la consulta de nómina completa el XML sólo en la vista que lo necesita', async () => {
  const reads: string[] = [];
  await withLocalQueries(url => {
    if (!url.pathname.endsWith('cfdi_documents')) return Response.json([]);
    if (url.searchParams.has('id')) {
      reads.push(url.searchParams.get('id')!);
      return Response.json([{ id: 'c', xml_raw:'<Nomina/>' }]);
    }
    return Response.json([{ ...sample }]);
  }, async () => {
    const opts = { ejercicio: 2026, periodo: 12 };
    const list = await supabaseCfdi.getCfdis(companyId, { ...opts, includeXml: false });
    expect(list).toHaveLength(1);
    expect(reads).toHaveLength(0);
    const docs = await supabaseCfdi.getCfdis(companyId, opts);
    expect(docs[0]?.xmlRaw).toBe('<Nomina/>');
    expect(await supabaseCfdi.getCfdiXml('c')).toBe('<Nomina/>');
    expect(reads).toEqual(['in.(c)','eq.c']);
  });
});

test('las coincidencias existentes se respetan al proponer una conciliación', async () => {
  await withLocalQueries(url => {
    if (url.pathname.endsWith('companies')) return Response.json([{ id: companyId, current_year: 2026, current_period: 12 }]);
    if (url.pathname.endsWith('bank_registry')) return Response.json(inactiveRegistry);
    if (url.pathname.endsWith('accounts')) return Response.json([{
      id: accountId, company_id: companyId, code: '102-03-010', type: 'ACTIVO', is_affectable: true, currency: 'MXN'
    }]);
    if (url.pathname.endsWith('bank_statement_matches')) {
      return Response.json([{ id:'m', company_id: companyId, bank_line_id:'b', movement_id:'v', matched_amount: 11.11 }]);
    }
    return Response.json([]);
  }, async () => {
    const result = await supabaseBankN1.proposeBankN1Matches(companyId, accountId, 2026, 12);
    expect(result.matches[0]?.matchedAmount).toBe(11.11);
    expect(result.proposals).toHaveLength(0);
  });
});

test('la importación del PDF bancario conserva cargos y abonos en ambos formatos', async () => {
  const save = spyOn(supabaseBank, 'addBankStatementLines').mockRejectedValue(new Error('Pausa antes de guardar'));
  const row = { fecha: '2026-12-07', referencia: '', descripcion: '' };
  try {
    await expect(supabaseBankN1.importBankPdfLines(companyId, accountId, [
      { ...row, cargo: 35.51 }, { ...row, abonoBanco: 13.01 },
    ])).rejects.toThrow('Pausa antes de guardar');
    const sent = save.mock.calls[0]?.[0];
    expect(sent?.lines.map(l => [l.cargoBanco,l.abonoBanco])).toEqual([[35.51,0],[0,13.01]]);
    expect(sent?.lines[0]?.referencia).toBe('MOV-BANCO');
  } finally { save.mockRestore(); }
  await withLocalQueries(() => Response.json({ error:'No disponible' }, { status:503 }), async () => {
    const result = await supabaseBankN1.extractBankPdfStatement(companyId, 'local');
    expect(result.ok).toBe(false);
  });
});

test('una línea con varios movimientos se aplica una sola vez con el periodo original', async () => {
  const apply = spyOn(supabaseBankN1, 'applyBankNmMatches').mockResolvedValue({
    appliedCount:1, matchedLineIds:['b1'], matches:[], reconciliation:null,
  });
  try {
    const result = await supabaseBankN1.applyBankN1Matches(companyId, accountId,
      [{ bankLineId:'b1', movementIds:['p1','p2'] }], 2026, 11);
    expect(result.appliedCount).toBe(1);
    expect(apply.mock.calls).toEqual([[companyId,accountId,[{bankLineIds:['b1'],movementIds:['p1','p2']}],2026,11]]);
  } finally { apply.mockRestore(); }
});
