import { expect, test } from 'bun:test';
import { batchImportAccountsWithClient } from '../src/lib/supabase/supabase-backup-accounts';
import { executeUnmatchBankLine } from '../src/lib/supabase/supabase-bank-unmatch';
import { supabaseBank } from '../src/lib/supabase/supabase-bank';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-mappers';
import { normalizeMexicoAccountingDate } from '../src/lib/supabase/supabase-cfdi-poliza';
import { buildCompanySeedPayloads } from '../src/lib/supabase/supabase-company-seeder';
import { mapSupabaseBrandingRow, DEFAULT_DELIVERABLE_CONFIG } from '../src/lib/supabase/supabase-deliverables-branding';
import { tryDepreciationPolizaAtomicRpc } from '../src/lib/supabase/supabase-fiscal-assets-rpc';
import { supabaseFiscalWorkpaper } from '../src/lib/supabase/supabase-fiscal-workpaper';
import { collectPolizaCfdiUuids, sortPolizaMovementRows } from '../src/lib/supabase/supabase-polizas-mappers';
import { context } from './librecarga-fixtures';
import { getRequiredSupabase, isCiMockRpcFallbackError } from '../src/lib/supabase';
import { isMissingSummaryRpc } from '../src/lib/supabase/supabase-movement-summary';
import { isMissingPolizaRpc } from '../src/lib/supabase/supabase-poliza-atomic';

test('las consultas, pólizas y operaciones exclusivas del simulador distinguen una RPC ausente de otros errores', () => {
  const original = process.env.VITE_SUPABASE_URL;
  const mock = 'https://ci-mock.supabase.co';
  try {
    for (const url of [mock, 'http://127.0.0.1:9']) {
      process.env.VITE_SUPABASE_URL = url;
      const ci = url === mock;
      for (const error of [
        { code: '42883' }, { code: 'pgrst202' }, { message: 'ERROR PGRST202' },
        { message: 'X does not exist' }, { message: 'Could not find the function f' }
      ]) {
        expect(isMissingPolizaRpc(error)).toBe(true);
        expect(isMissingSummaryRpc(error)).toBe(true);
        expect(isCiMockRpcFallbackError(error)).toBe(ci);
      }
      const dns = { message: 'getaddrinfo ENOTFOUND ci-mock.supabase.co' };
      expect(isMissingPolizaRpc(dns)).toBe(true);
      expect(isMissingSummaryRpc(dns)).toBe(ci);
      expect(isCiMockRpcFallbackError(dns)).toBe(ci);
      for (const error of [null, {}, { code: '42501', message: 'denegado' }, { message: 'ENOTFOUND otro.invalid' }]) {
        expect(isMissingPolizaRpc(error)).toBe(false);
        expect(isMissingSummaryRpc(error)).toBe(false);
        expect(isCiMockRpcFallbackError(error)).toBe(false);
      }
    }
  } finally {
    if (original === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = original;
  }
});

test('no se consulta Supabase para un catálogo vacío ni se crea apertura sin cuentas base', async () => {
  const client = getRequiredSupabase();
  expect(await batchImportAccountsWithClient(client, 'empresa', [])).toEqual({ importedCount: 0, updatedCount: 0 });
  const input = { companyId: 'empresa', cleanRfc: 'AAA010101AAA', name: 'Ejemplo', currentYear: 2026,
    currentPeriod: 13, createOpeningEntry: true, initialBankBalance: 101.13 };
  expect(() => buildCompanySeedPayloads({ ...input, replaceBaseCatalog: true, catalogPreset: 'CUSTOM' }))
    .toThrow(/cuentas base/);
  const { movements, polizas } = buildCompanySeedPayloads(input);
  expect(polizas).toHaveLength(1);
  expect(movements.map(m => [m.cargo, m.abono])).toEqual([[101.13, 0], [0, 101.13]]);
  expect(movements.every(m => String(m.account_id).startsWith('empresa_'))).toBe(true);
});

test('sin cliente la desconciliación se detiene y la consulta bancaria conserva su contrato', async () => {
  await expect(executeUnmatchBankLine('line', { client: null })).rejects.toThrow('Supabase no disponible');
  const request = { companyId: 'empresa', accountId: 'banco', lines: [] };
  const empty = { ...supabaseBank, getBankReconciliation: async (...params: unknown[]) => {
    throw new Error('consulta ' + params.slice(0, 2).join('/'));
  } };
  await expect(empty.addBankStatementLines(request)).rejects.toThrow('consulta empresa/banco');
});

test('el día contable de México puede ser anterior a la fecha UTC del CFDI', () => {
  expect(normalizeMexicoAccountingDate('2026-12-01T02:00:00Z')).toBe('2026-11-30');
  const invoice = mapSupabaseCfdi({ id: 'i', company_id: 'empresa', uuid: 'u', poliza_id: 'pol',
    fecha: '2026-11-30T21:05:26', fecha_pago: '2026-12-02T12:00:00', deductible_pct: 0 },
    new Map([['pol', { tipo: 'DIARIO', folio: 42 }]]));
  expect([invoice.fecha, invoice.fechaPago, invoice.polizaFolio, invoice.deductiblePct])
    .toEqual(['2026-11-30', '2026-12-02', 'DIARIO-42', 0]);
});

test('los datos del reporte usan el valor de respaldo sólo para campos vacíos', () => {
  const fallback = { ...DEFAULT_DELIVERABLE_CONFIG, firmName: 'Despacho', issuanceCity: 'Puebla' };
  const result = mapSupabaseBrandingRow({ firm_name: '  ', issuance_city: 'León' }, fallback);
  expect([result.firmName, result.issuanceCity, fallback.issuanceCity]).toEqual(['Despacho', 'León', 'Puebla']);
});

test('la póliza conserva el orden numérico y una sola referencia por UUID', () => {
  const original = [{ id: 'p_m10' }, { id: 'p_m2' }, { id: 'p_m8', line_position: 1 }];
  expect(sortPolizaMovementRows(original).map(r => r.id)).toEqual(['p_m8', 'p_m2', 'p_m10']);
  expect(original[0]?.id).toBe('p_m10');
  expect(collectPolizaCfdiUuids(' aa ', ['bb', 'AA'], [{ cfdiUuid: ' Bb ' }, { cfdiUuid: 'CC' }]))
    .toEqual(['BB', 'AA', 'CC']);
});

test('la depreciación sin partidas se detiene antes de persistir y se conserva el API fiscal', async () => {
  const args = { companyId: 'empresa', ejercicio: 2026, periodo: 12, fecha: '2026-12-31' };
  const { accounts } = context();
  await expect(tryDepreciationPolizaAtomicRpc({ ...args, accounts, assets: [],
    plan: { polizaType: 'DIARIO', polizaConcept: 'Depreciación', movements: [] },
    includedCodes: new Set(), periodCtx: { ejercicio: 2026, periodo: 12 } })).rejects.toThrow(/debe contener entre 2/);
  expect(Object.keys(supabaseFiscalWorkpaper).sort()).toEqual([
    'generateExchangePoliza', 'generateTaxProvisionPoliza', 'getFiscalWorkpaper', 'getTaxParameters', 'saveTaxParameters',
  ]);
});
