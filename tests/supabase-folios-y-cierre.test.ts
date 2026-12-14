import { expect, test, spyOn } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { insertPolizaHeaderWithFolioRetry, updatePolizaHeaderWithFolioRetry, isDuplicateFolioError }
  from '../src/lib/supabase/supabase-polizas-cfdi-helpers';
import { supabasePolizas } from '../src/lib/supabase/supabase-polizas';
import { supabasePolizasReclassify } from '../src/lib/supabase/supabase-polizas-reclassify';
import { mapSupabaseThirdParty } from '../src/lib/supabase/supabase-fiscal-assets-helpers';
import { fetchSupabaseFiscalLosses, computeYtdRetentionsFromContext, type WorkpaperYearContext }
  from '../src/lib/supabase/supabase-fiscal-workpaper-helpers';
import { supabaseInventory } from '../src/lib/supabase/supabase-inventory';
import { supabaseAccountLedger } from '../src/lib/supabase/supabase-account-ledger';
import { supabaseClosingAndVerification } from '../src/lib/supabase/supabase-closing-verification';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';
import type { Company } from '../src/shared/types';
import { day } from './librecarga-fixtures';

const firm: Company = { id:'comp-test',name:'Ejemplo',rfc:'AAA010101AAA',regimenFiscal:'601',codigoPostal:'01000',
  maskFormat:'',currentPeriod:12,currentYear:2025,createdAt:day };

const header = { polizaId: 'p', companyId: firm.id, tipo: 'DIARIO' as const, initialFolio: 17, fecha: day,
  year: 2026, period: 12, concepto: 'Cierre', primaryUuid: null, origin: 'MANUAL', createdAt: day,
  resolveNextFolio: async () => 25 };
const conflict = () => Response.json({ code: '23505', message: 'Folio ocupado' }, { status: 409 });

test('un folio ocupado avanza al mayor entre el siguiente y el nuevo valor de la serie', async () => {
  for (const op of ['alta', 'edición']) {
    const attempts: number[] = [];
    await withLocalQueries((_url, init) => {
      attempts.push(JSON.parse(String(init?.body)).folio);
      return attempts.length < 3 ? conflict() : new Response(null, { status: 204 });
    }, async () => {
      const result = op === 'alta' ? await insertPolizaHeaderWithFolioRetry(header) :
        await updatePolizaHeaderWithFolioRetry({ ...header, allowFolioRetry: true });
      expect(result).toBe(26);
      expect(attempts).toEqual([17, 25, 26]);
    });
  }
});

test('las colisiones tienen límite y un error de permisos nunca se reintenta', async () => {
  expect(isDuplicateFolioError(null)).toBe(false);
  expect(isDuplicateFolioError({ message: 'duplicate key' })).toBe(true);
  for (const duplicate of [true, false]) {
    let writes = 0;
    await withLocalQueries(() => {
      writes++;
      return duplicate ? conflict() : Response.json({ code: '42501', message: 'Denegado' }, { status: 403 });
    }, async () => {
      await expect(insertPolizaHeaderWithFolioRetry(header)).rejects.toThrow(duplicate ? 'Folio ocupado' : 'Denegado');
      expect(writes).toBe(duplicate ? 5 : 1);
    });
  }
});

test('la búsqueda de una póliza envía empresa y periodo y la reclasificación rechaza la misma cuenta', async () => {
  const calls: URL[] = [];
  await withLocalQueries(url => { calls.push(url); return Response.json([]); }, async () => {
    expect(await supabasePolizas.getPolizas(firm.id, 2026, 12, 'p')).toEqual([]);
    await expect(supabasePolizasReclassify.reclassifyAccountMovements({
      companyId: firm.id, ejercicio: 2026, fromAccountId: 'a', toAccountId: 'a',
    })).rejects.toThrow(/distintas/);
  });
  expect(calls).toHaveLength(1);
  const query = calls[0]!.searchParams;
  expect(['company_id','ejercicio','periodo','id'].map(k => query.get(k)))
    .toEqual(['eq.' + firm.id,'eq.2026','eq.12','eq.p']);
});

test('las retenciones acumuladas excluyen el asiento de cierre y no confunden IMSS e ISR', () => {
  const ctx: WorkpaperYearContext = {
    company: firm, ejercicio: 2025, catalogAccounts: [], movementSummary: [], cfdis: [], yearPolizas: [],
    rules: [], thirdParties: [], fixedAssets: [], customInpcEntries: [], losses: [],
    isrFavorIds: new Set(['isr']), bankRetentionIds: new Set(['banco']), suaIsnIds: new Set(['sua']),
    ytdRetentionRows: [
      { account_id: 'isr', cargo: 11.11, polizas: { periodo: 2 } },
      { account_id: 'sua', cargo: 7.01, polizas: [{ periodo: 12 }] },
      { account_id: 'banco', cargo: 8.88, polizas: { periodo: 9 } },
      { account_id: 'isr', cargo: 555, polizas: { periodo: 13 } },
    ],
  };
  expect(computeYtdRetentionsFromContext(ctx, 13)).toEqual({
    ytdIsrRetenidoCharges: 11.11, ytdBankIsrRetenidoCharges: 8.88, ytdSuaIsnPaidCharges: 7.01,
  });
  expect(computeYtdRetentionsFromContext(ctx, 2).ytdSuaIsnPaidCharges).toBe(0);
  const tp = mapSupabaseThirdParty({ id: 'p', company_id: firm.id, deductible_pct: 0, estatus69b: 'DEFINITIVO_EFOS' });
  expect([tp.estatus69B, tp.estatus69b, tp.deductiblePct]).toEqual(['DEFINITIVO_EFOS','DEFINITIVO_EFOS',0]);
});

test('inventario, auxiliar y cierre se detienen si falta la empresa', async () => {
  const list = spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([firm]);
  try {
    await withLocalQueries(() => Response.json([]), async () => {
      await expect(supabaseInventory.getInventoryPeriod('ausente', 2026, 1)).rejects.toThrow('Empresa no encontrada');
      await expect(supabaseAccountLedger.getAccountLedger('ausente','a')).rejects.toThrow('Empresa no encontrada');
      await expect(supabaseClosingAndVerification.closeYearPoliza('ausente')).rejects.toThrow('Empresa no encontrada');
    });
  } finally { list.mockRestore(); }
});

test('el gasto extranjero conserva la baja local y nunca pide una verificación fiscal externa', async () => {
  const calls: string[] = [];
  await withLocalQueries(url => {
    calls.push(url.pathname);
    return Response.json({ id: 'g', status_sat: 'CANCELADO', uuid: 'EXT-ABC', is_foreign_no_cfdi: true });
  }, async () => {
    const status = await supabaseClosingAndVerification.verifyCfdiSatStatus('g');
    expect(status.estadoSat).toBe('CANCELADO');
    expect(calls).toEqual(['/rest/v1/cfdi_documents']);
  });
});

test('el inventario bloquea el periodo catorce y las pérdidas conservan la empresa y los centavos', async () => {
  const queries: URL[] = [];
  await withLocalQueries(url => {
    queries.push(url);
    return Response.json([{ loss_year: 2024, remaining_amount: '19.52', inpc_first_update_month: 7 }]);
  }, async () => {
    await expect(supabaseInventory.saveInventoryPeriod(firm.id, {
      ejercicio: 2025, periodo: 14, initialInventory: 0, finalInventory: 0, method: 'ANALITICO',
    })).rejects.toThrow('periodo debe estar');
    expect(await fetchSupabaseFiscalLosses(firm.id)).toEqual([{
      lossYear: 2024, remainingAmount: 19.52, inpcFirstUpdateMonth: 7, inpcLastApplied: null,
    }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.searchParams.get('company_id')).toBe('eq.' + firm.id);
  });
});
