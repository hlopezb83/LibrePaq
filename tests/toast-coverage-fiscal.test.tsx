import * as React from 'react';
import { expect, mock, spyOn, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { localApiClient } from '../src/lib/api-client';
import { inventoryApi } from '../src/lib/api/inventory.api';
import { supabaseInventory } from '../src/lib/supabase/supabase-inventory';
import { queryKeys } from '../src/lib/query-keys';
import { confirmImportCatalogoRows, importCatalogoCsvFile } from '../src/lib/services/catalogo-csv.service';
import * as catalogoExport from '../src/lib/services/catalogo-csv-export';
import * as cfdiReversalService from '../src/lib/services/cfdi-reversal.service';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { setGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';
import { endSupportSession, setClientReadOnlyMode } from '../src/lib/support-impersonation';
import type { CfdiDocument, Poliza } from '../src/shared/types';
import { useVistaBoveda } from '../src/views/AddCfdiView';
import { useContpaqMigrationWizard } from '../src/views/ajustes/useContpaqMigrationWizard';
import { usePanelInventario } from '../src/views/fiscal-bancos/InventarioCostoTab';
import { usePanelNomina } from '../src/views/fiscal-bancos/NominaImssTab';
import { useConciliacionTabActions } from '../src/views/fiscal-bancos/useConciliacionTabActions';
import { SAMPLE_ACCOUNT, SAMPLE_RECON } from './fiscal-bancos-datos';
import { base, company, fiscalClient } from './fiscal-bancos-escenarios';
import { bankProps, screenState } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { reportData } from './reportes-escenarios';

const sampleCatalogRow = {
  code: '601-01-099',
  name: 'Publicidad Digital',
  satGroupCode: '601.84',
  type: 'GASTOS' as const,
  nature: 'DEUDORA' as const,
  level: 3,
  isAffectable: true,
  initialBalance: 0,
  parentCode: '601-00-000',
  currency: 'MXN' as const
};

function makePolizaFixture(id: string, folio: number, uuid: string): Poliza {
  const tpl = reportData().polizas[0]!;
  return {
    ...tpl,
    id,
    folio,
    companyId: company.id,
    ejercicio: 2026,
    periodo: 10,
    tipo: 'DIARIO',
    concepto: `Provisión ${uuid}`,
    cfdiUuid: uuid,
    cfdiUuids: [uuid],
    movements: tpl.movements.map((m) => ({ ...m, cfdiUuid: uuid, accountCode: '601-01-001' }))
  };
}

function makeCfdiFixture(id: string, uuid: string, polizaId: string): CfdiDocument {
  return {
    id,
    companyId: company.id,
    uuid,
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    emisorRfc: 'AAA010101AAA',
    emisorNombre: 'Proveedor SA',
    receptorRfc: company.rfc,
    receptorNombre: company.name,
    serie: 'A',
    folio: '1',
    fecha: '2025-10-15',
    subtotal: 100,
    descuento: 0,
    ivaTrasladado: 16,
    ivaRetenido: 0,
    isrRetenido: 0,
    total: 116,
    moneda: 'MXN',
    tipoCambio: 1,
    metodoPago: 'PUE',
    formaPago: '03',
    conceptoPrincipal: 'Servicios profesionales',
    claveProdServ: '80101500',
    usoCfdi: 'G03',
    xmlRaw: '<cfdi:Comprobante />',
    statusSat: 'CANCELADO',
    polizaId,
    polizaFolio: '1',
    createdAt: '2026-10-15T00:00:00Z'
  };
}

test('confirmImportCatalogoRows e importCatalogoCsvFile devuelven metadatos sin requerir toast', async () => {
  const batchMock = mock(async () => ({ importedCount: 2, updatedCount: 1 }));
  const replaceMock = mock(async () => ({ importedCount: 3, updatedCount: 0 }));
  const spies = [localApiClient, supabaseCloudApi].flatMap((api) => [
    spyOn(api, 'batchImportAccounts').mockImplementation(batchMock),
    spyOn(api, 'replaceCompanyCatalog').mockImplementation(replaceMock)
  ]);
  const toastMsgs: string[] = [];
  const toastSink = {
    success: (t: string, d?: string) => { toastMsgs.push(`ok:${t}:${d ?? ''}`); },
    error: (t: string, d?: string) => { toastMsgs.push(`err:${t}:${d ?? ''}`); }
  };
  const qc = new QueryClient();
  try {
    const emptyRes = await confirmImportCatalogoRows([], company.id, qc, toastSink);
    expect(emptyRes).toEqual({ importedCount: 0, updatedCount: 0, replacedBaseCatalog: false, empty: true });
    expect(toastMsgs[0]).toContain('err:Importación fallida');

    const emptyNoToast = await confirmImportCatalogoRows([], company.id, qc);
    expect(emptyNoToast.empty).toBe(true);

    const added = await confirmImportCatalogoRows([sampleCatalogRow], company.id, qc, undefined, { replaceBaseCatalog: false });
    expect(added).toEqual({ importedCount: 2, updatedCount: 1, replacedBaseCatalog: false, empty: false });

    const replaced = await confirmImportCatalogoRows([sampleCatalogRow], company.id, qc, toastSink, { replaceBaseCatalog: true });
    expect(replaced).toEqual({ importedCount: 3, updatedCount: 0, replacedBaseCatalog: true, empty: false });
    expect(toastMsgs[1]).toContain('Catálogo base reemplazado');

    const csv = 'Código Cuenta,Nombre de la Cuenta,Código Agrupador SAT,Rubro,Naturaleza,Nivel,Afectable,Saldo Inicial,Cuenta Padre,Moneda\n601-01-099,Publicidad Digital,601.84,GASTOS,DEUDORA,3,Sí,0,601-00-000,MXN\n';
    const fileRes = await importCatalogoCsvFile(new File([csv], 'catalogo.csv', { type: 'text/csv' }), company.id, qc);
    expect(fileRes).toEqual({ importedCount: 2, updatedCount: 1, replacedBaseCatalog: false, empty: false });
  } finally {
    qc.clear();
    for (const s of spies) s.mockRestore();
  }
});

test('reverseCancelledCfdiPolizas emite notificación agrupada cuando revierte múltiples pólizas', async () => {
  setGuestDemoMode(false);
  setClientReadOnlyMode(false);
  endSupportSession();
  const u1 = '11111111-1111-4111-8111-111111111111';
  const u2 = '22222222-2222-4222-8222-222222222222';
  const p1 = makePolizaFixture('p-1', 10, u1);
  const p2 = makePolizaFixture('p-2', 11, u2);
  const unlinkMock = async (_c: string, ids: string[]) => ({ unlinkedCount: ids.length });
  const spies = [
    spyOn(localApiClient, 'unlinkReversedCancelledCfdis').mockImplementation(unlinkMock),
    spyOn(supabaseCloudApi, 'unlinkReversedCancelledCfdis').mockImplementation(unlinkMock)
  ];
  const qc = new QueryClient();
  const collected: cfdiReversalService.ReversalNotification[] = [];
  const legacySuccess: string[] = [];
  let revSeq = 0;
  try {
    const count = await cfdiReversalService.reverseCancelledCfdiPolizas({
      companyId: company.id,
      currentYear: 2026,
      currentPeriod: 10,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [
        { id: 'c-1', uuid: u1, polizaId: 'p-1' },
        { id: 'c-2', uuid: u2, polizaId: 'p-2' }
      ],
      queryClient: qc,
      getPolizasFn: async () => [p1, p2],
      createPolizaFn: async (draft) => ({
        ...makePolizaFixture(`rev-${++revSeq}`, 20 + revSeq, u1),
        concepto: draft.concepto,
        reversedPolizaId: draft.reversedPolizaId ?? null,
        systemJobKey: draft.systemJobKey ?? null
      }),
      onNotifications: (items) => { collected.push(...items); },
      toast: { success: (t) => { legacySuccess.push(t); }, info: () => {}, warning: () => {}, error: () => {} }
    });
    expect(count).toBe(2);
    expect(legacySuccess.some((t) => t.includes('2 póliza(s) inversa(s)'))).toBe(true);
    expect(collected.some((n) => n.type === 'success' && n.title.includes('2 póliza(s) inversa(s)'))).toBe(true);
  } finally {
    qc.clear();
    for (const s of spies) s.mockRestore();
  }
});

test('useVistaBoveda despacha todos los tipos de notificación recibidos de onNotifications', async () => {
  const uuid = '33333333-3333-4333-8333-333333333333';
  const client = fiscalClient();
  client.setQueryData(queryKeys.cfdis(company.id), [makeCfdiFixture('cfdi-canc-1', uuid, 'pol-1')]);
  const revSpy = spyOn(cfdiReversalService, 'reverseCancelledCfdiPolizas').mockImplementation(async (params) => {
    params.onResult?.({ createdCount: 1, blockedConcentratedCount: 0, unlinkedCount: 1 });
    params.onNotifications?.([
      { type: 'error', title: 'Err rev', description: 'Det err' },
      { type: 'warning', title: 'Warn rev', description: 'Det warn' },
      { type: 'info', title: 'Info rev', description: 'Det info' },
      { type: 'success', title: 'Ok rev', description: 'Det ok' }
    ]);
    return 1;
  });
  const ok = spyOn(toast, 'success').mockReturnValue('s');
  const warn = spyOn(toast, 'warning').mockReturnValue('w');
  const info = spyOn(toast, 'info').mockReturnValue('i');
  const err = spyOn(toast, 'error').mockReturnValue('e');
  try {
    const [state] = exercise(() => useVistaBoveda(), [], client);
    await state!.handleReverseCancelledPoliza();
    expect(err.mock.calls[0]?.[0]).toBe('Err rev');
    expect(warn.mock.calls[0]?.[0]).toBe('Warn rev');
    expect(info.mock.calls[0]?.[0]).toBe('Info rev');
    expect(ok.mock.calls[0]?.[0]).toBe('Ok rev');
  } finally {
    for (const s of [revSpy, ok, warn, info, err]) s.mockRestore();
  }
});

test('useContpaqMigrationWizard emite warning si el resultado está vacío y success si importa', async () => {
  const csv = 'Código Cuenta,Nombre de la Cuenta,Código Agrupador SAT,Rubro,Naturaleza,Nivel,Afectable,Saldo Inicial,Cuenta Padre,Moneda\n601-01-099,Publicidad Digital,601.84,GASTOS,DEUDORA,3,Sí,0,601-00-000,MXN\n';
  const confirmSpy = spyOn(catalogoExport, 'confirmImportCatalogoRows');
  const warn = spyOn(toast, 'warning').mockReturnValue('w');
  const ok = spyOn(toast, 'success').mockReturnValue('s');
  const err = spyOn(toast, 'error').mockReturnValue('e');
  const client = fiscalClient();
  client.setQueryData(['accounts', company.id, 2026, 10], base.accounts);
  const slots: unknown[] = [];
  let cursor = 0;
  const stateSpy = spyOn(React, 'useState').mockImplementation(((init: unknown) => {
    const idx = cursor++;
    if (!(idx in slots)) slots[idx] = typeof init === 'function' ? (init as () => unknown)() : init;
    const setState = (next: unknown) => {
      slots[idx] = typeof next === 'function' ? (next as (prev: unknown) => unknown)(slots[idx]) : next;
    };
    return [slots[idx], setState] as ReturnType<typeof React.useState>;
  }) as typeof React.useState);
  const renderWizard = () => {
    cursor = 0;
    return screenState(() =>
      useContpaqMigrationWizard({ isOpen: true, companyId: company.id, currentYear: 2026, currentPeriod: 10 })
    );
  };
  try {
    const file = new File([csv], 'cat.csv', { type: 'text/csv' });
    const w0 = renderWizard();
    const changeEvent = { target: { files: [file], value: 'cat.csv' } } as unknown as React.ChangeEvent<HTMLInputElement>;
    await w0.handleCatalogFile(changeEvent);

    const w1 = renderWizard();
    expect(w1.catalogPreview?.allValidRows.length).toBe(1);

    confirmSpy.mockResolvedValueOnce({ importedCount: 0, updatedCount: 0, replacedBaseCatalog: false, empty: true });
    await w1.handleImportCatalog();
    expect(warn.mock.calls.some((c) => c[0] === 'Sin cuentas válidas')).toBe(true);

    const w2 = renderWizard();
    expect(w2.step).toBe(1);
    confirmSpy.mockResolvedValueOnce({ importedCount: 1, updatedCount: 0, replacedBaseCatalog: true, empty: false });
    await w2.handleImportCatalog();
    expect(ok.mock.calls.some((c) => c[0] === 'Catálogo importado')).toBe(true);
    expect(renderWizard().step).toBe(2);
  } finally {
    stateSpy.mockRestore();
    client.clear();
    for (const s of [confirmSpy, warn, ok, err]) s.mockRestore();
  }
});

test('InventarioCostoTab, NominaImssTab y useConciliacionTabActions emiten toasts vía useToast()', async () => {
  const ok = spyOn(toast, 'success').mockReturnValue('s');
  const err = spyOn(toast, 'error').mockReturnValue('e');
  const saveInv = mock(async () => { throw new Error('inv error'); });
  const savePay = mock(async () => ({ companyId: company.id, ejercicio: 2025, periodo: 10, stateCode: 'CDMX', isnRate: 3, imssPatronal: 0, rcv: 0, infonavit: 0, updatedAt: '' }));
  const createPol = mock(async () => ({ createdPolizaId: 'p-bank', reconciliation: SAMPLE_RECON }));
  const spies = [
    spyOn(inventoryApi, 'saveInventoryPeriod').mockImplementation(saveInv),
    spyOn(supabaseInventory, 'saveInventoryPeriod').mockImplementation(saveInv),
    ...[localApiClient, supabaseCloudApi].flatMap((api) => [
      spyOn(api, 'savePayrollPeriodSettings').mockImplementation(savePay),
      spyOn(api, 'createPolizaFromBankLine').mockImplementation(createPol)
    ])
  ];
  try {
    const inv = screenState(() => usePanelInventario({ ...base }));
    await expect(inv.saveMutation.mutateAsync()).rejects.toThrow('inv error');

    const nom = screenState(() => usePanelNomina({ activeCompanyId: company.id, company, currentYear: 2025, currentPeriod: 10 }));
    await nom.saveSettingsMutation.mutateAsync();

    const recon = screenState(() =>
      useConciliacionTabActions({
        ...base,
        companyName: company.name,
        companyRfc: company.rfc,
        effectiveBankId: SAMPLE_ACCOUNT.id,
        isWriteLocked: false,
        reconData: SAMPLE_RECON,
        reconFormula: bankProps().reconFormula
      })
    );
    await recon.customCreatePolizaMutation.mutateAsync({
      lineId: SAMPLE_RECON.statementLines[0]!.id,
      options: { counterAccountCode: '601-01-001', desglosarIva: false }
    });

    expect(err).toHaveBeenCalled();
    expect(ok.mock.calls.some((c) => String(c[0]).includes('ISN'))).toBe(true);
    expect(ok.mock.calls.some((c) => String(c[0]).includes('Póliza contable generada'))).toBe(true);
  } finally {
    for (const s of [...spies, ok, err]) s.mockRestore();
  }
});
