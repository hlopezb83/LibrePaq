import { expect, spyOn, test } from 'bun:test';
import * as backend from '../src/lib/supabase';
import { supabaseCloudApi as cloud } from '../src/lib/supabase/supabase-client-facade';
import { SAMPLE_ACCOUNT, SAMPLE_RECON } from './fiscal-bancos-datos';
import { withLocalQueries } from './supabase-lecturas-locales';

const { companyId, id: accountId } = SAMPLE_ACCOUNT;
const scope = { company_id: companyId, account_id: accountId, ejercicio: 2026, periodo: 10 };

test('Baja y desconciliación en nube recargan la empresa, cuenta y periodo solo al confirmar la RPC', async () => {
  const refresh = spyOn(cloud, 'getBankReconciliation').mockResolvedValue(SAMPLE_RECON);
  const events: string[] = [];
  let locked = true;
  try {
    await withLocalQueries((url, init) => {
      const table = url.pathname.split('/').pop()!;
      if (table === 'bank_statement_lines') return Response.json([scope]);
      if (table === 'period_locks') return Response.json([{ is_locked: locked }]);
      if (init?.method === 'GET') return Response.json([]);
      events.push(table);
      return Response.json({ ok: true });
    }, async () => {
      await expect(cloud.deleteBankStatementLine('fila')).rejects.toThrow('CERRADO');
      expect(refresh).not.toHaveBeenCalled();
      expect(events).toEqual([]);
      locked = false;
      expect(await cloud.unmatchBankLine('fila')).toEqual({ unmatched: true, reconciliation: SAMPLE_RECON });
      expect(await cloud.deleteBankStatementLine('fila')).toEqual({ deleted: true, reconciliation: SAMPLE_RECON });
      expect(events).toEqual(['unmatch_bank_group_atomic', 'delete_bank_statement_line_atomic']);
      expect(refresh.mock.calls).toEqual(Array(2).fill([companyId, accountId, 2026, 10]));
    });
  } finally { refresh.mockRestore(); }
});

test('El saldo al corte conserva los centavos y no afecta la misma cuenta de otro periodo', async () => {
  const writes: unknown[] = [];
  await withLocalQueries((url, init) => {
    if (init?.method === 'GET') return Response.json([]);
    if (url.pathname.endsWith('/bank_reconciliation_closures')) {
      writes.push([init?.method, Object.fromEntries(url.searchParams), init?.body ? JSON.parse(String(init.body)) : null]);
      return new Response(null, { status: 204 });
    }
    return Response.json({ ok: true });
  }, async () => {
    await cloud.saveBankClosureBalance(companyId, accountId, 2026, 10, 321.54);
    await cloud.deleteBankClosureBalance(companyId, accountId, 2026, 10);
  });
  expect(writes).toEqual([
    ['POST', { on_conflict: 'company_id,account_id,ejercicio,periodo' },
      { ...scope, id: 'bclose_' + companyId + '_' + accountId + '_2026_10', saldo_banco_cierre: 321.54, updated_at: expect.any(String) }],
    ['DELETE', { company_id: 'eq.' + companyId, account_id: 'eq.' + accountId, ejercicio: 'eq.2026', periodo: 'eq.10' }, null]
  ]);
});

test('El tipo de cambio diario toma la publicación previa, redondea y conserva la consulta en caché', async () => {
  const queries: URL[] = [];
  await withLocalQueries(url => {
    queries.push(url);
    return Response.json([{ fecha: '2026-03-11', usd_rate: '17.12346' }]);
  }, async () => {
    const quote = await cloud.fetchDofUsdRateForDate(' 2026-03-12T15:00:00 ');
    expect(quote).toEqual({ rate: 17.1235, source: 'DOF_DIARIO', referenceLabel: 'DOF 2026-03-11', publishedDate: '2026-03-11' });
    expect(await cloud.fetchDofUsdRateForDate('2026-03-12')).toEqual(quote);
  });
  expect(queries).toHaveLength(1);
  expect(queries[0]?.searchParams.getAll('fecha')).toEqual(['lt.2026-03-12', 'gte.2026-03-02']);
  expect(queries[0]?.searchParams.get('order')).toBe('fecha.desc');
});

test('Los CFDI ausentes no crean pólizas y el progreso del lote cuenta cada identificador una vez', async () => {
  const writes: string[] = [];
  const progress: number[][] = [];
  await withLocalQueries((url, init) => {
    if (init?.method !== 'GET') writes.push(url.pathname);
    if (url.pathname.endsWith('/cfdi_documents') && url.searchParams.get('id')?.startsWith('eq.')) {
      return Response.json({ code: 'PGRST116', message: 'No rows' }, { status: 406 });
    }
    return Response.json([]);
  }, async () => {
    const message = 'CFDI no encontrado en el ADD';
    await expect(cloud.autoPolizaFromCfdi('x')).rejects.toThrow(message);
    const batch = await cloud.batchAutoPolizaFromCfdis(['x', 'y', 'x', ''], {}, (i, total) => progress.push([i, total]));
    expect(batch).toEqual({ createdPolizas: [], count: 0, failedCount: 2,
      errors: [{ cfdiId: 'x', error: message }, { cfdiId: 'y', error: message }] });
    expect(progress).toEqual([[1, 2], [2, 2]]);
    expect(await cloud.batchImportAccounts(companyId, [])).toEqual({ importedCount: 0, updatedCount: 0 });
    await expect(cloud.updateFixedAsset('x', { nombre: 'Equipo' })).rejects.toThrow('Activo fijo no encontrado');
    await expect(cloud.retireFixedAsset('x', { fechaBaja: '2026-10-31', precioVenta: 0 })).rejects.toThrow('Activo fijo no encontrado');
  });
  expect(writes).toEqual([]);
});

test('La nube respeta los filtros del XML y la RPC de revisión conserva el estado solicitado', async () => {
  const active = spyOn(backend, 'isCloudBackendActive').mockReturnValue(true);
  const calls: unknown[] = [];
  try {
    await withLocalQueries((url, init) => {
      if (url.pathname.endsWith('/cfdi_documents')) {
        calls.push(url.searchParams.get('id'));
        return Response.json([{ id: 'a', xml_raw: '<cfdi/>' }, { id: 'b', xml_raw: null }]);
      }
      calls.push([url.pathname.split('/').pop(), JSON.parse(String(init?.body))]);
      return Response.json(null);
    }, async () => {
      expect(await cloud.fetchCloudCfdiXmlBatch([])).toEqual([]);
      expect(await cloud.fetchCloudCfdiXmlBatch(['a', 'b'])).toEqual([{ id: 'a', xml_raw: '<cfdi/>' }, { id: 'b', xml_raw: null }]);
      expect(await cloud.transitionPolizaReviewStatus(companyId, 'p', 'APROBADA'))
        .toEqual({ companyId, id: 'p', reviewStatus: 'APROBADA' });
    });
  } finally { active.mockRestore(); }
  expect(calls).toEqual(['in.(a,b)', ['transition_poliza_review_status_atomic',
    { p_company_id: companyId, p_poliza_id: 'p', p_target_status: 'APROBADA' }]]);
});

test('Un rechazo administrativo o del proveedor detiene la escritura sin intentar otro método', async () => {
  const requests: string[] = [];
  await withLocalQueries((url, init) => {
    requests.push(init?.method + ' ' + url.pathname);
    return Response.json({ error: 'FORBIDDEN', message: 'FORBIDDEN', code: '42501' }, { status: 403 });
  }, async () => {
    await expect(cloud.publishBroadcast({ title: 'Aviso', message: 'Cierre', type: 'warning' })).rejects.toThrow('FORBIDDEN');
    await expect(cloud.deleteAdminCompany(companyId)).rejects.toThrow('FORBIDDEN');
    await expect(cloud.saveThirdParty({ id: 'p1', companyId, rfc: 'XEXX010101000', nombre: 'Freight', rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01', cuentaContrapartidaCode: '201-02', tipoTerceroDiot: '05', tipoOperacionDiot: '85',
      tasaIvaDefault: 0, estatus69B: 'LIMPIO', idFiscal: 'US-123', pais: 'USA', jurisdiccionFiscal: 'DE', deductiblePct: 50
    })).rejects.toThrow('FORBIDDEN');
  });
  expect(requests).toEqual(['POST /functions/v1/admin-ops', 'POST /functions/v1/admin-ops', 'GET /rest/v1/third_parties']);
});

test('La lectura fiscal y el intento de borrar un CFDI ligado no escriben en nube', async () => {
  const calls: string[] = [];
  await withLocalQueries((url, init) => {
    const table = url.pathname.split('/').pop()!;
    calls.push(init?.method + ' ' + table);
    if (table === 'cfdi_documents') return Response.json([{ poliza_id: 'vigente' }]);
    if (table === 'tax_parameters') {
      expect(url.searchParams.get('company_id')).toBe('eq.' + companyId);
      expect(url.searchParams.get('ejercicio')).toBe('eq.2026');
      expect(url.searchParams.get('periodo')).toBe('lte.10');
    }
    return Response.json([]);
  }, async () => {
    await expect(cloud.deleteCfdi('ligado')).rejects.toThrow('póliza contable activa');
    expect(await cloud.getTaxParameters(companyId, 2026, 10)).toMatchObject({ companyId, ejercicio: 2026, periodo: 10 });
  });
  expect(calls).toEqual(['GET cfdi_documents', 'GET tax_parameters', 'POST fiscal_iva_projection', 'GET companies']);
});
