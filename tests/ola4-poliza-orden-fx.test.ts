import { describe, expect, it } from 'bun:test';
import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { mapSupabasePoliza } from '../src/lib/supabase/supabase-polizas-mappers';
import { PolizaEditorHeader } from '../src/views/polizas/PolizaEditorHeader';
import { AccountEditorModal } from '../src/views/catalogo/AccountEditorModal';
import type { Poliza, PolizaType } from '../src/shared/types';

describe('Ola 4: Poliza ORDEN, CIERRE_ANUAL origin, modal resets & Account currency', () => {
  it('supports ORDEN in PolizaType and PolizaEditorHeader', () => {
    const tipo: PolizaType = 'ORDEN';
    expect(tipo).toBe('ORDEN');

    const html = renderToStaticMarkup(
      createElement(PolizaEditorHeader, {
        editingPolizaId: null,
        currentYear: 2026,
        currentPeriod: 10,
        isPeriodLocked: false,
        tipo: 'ORDEN',
        setTipo: () => {},
        fecha: '2026-10-15',
        setFecha: () => {},
        concepto: 'Cuentas de orden fiscales',
        setConcepto: () => {},
        conceptoInputRef: createRef<HTMLInputElement>(),
        onConceptoEnter: () => {},
        cfdiUuids: [],
        pendingCfdis: [],
        handleSelectCfdiForForm: () => {},
        handleAddCfdiUuid: () => {},
        handleRemoveCfdiUuid: () => {},
        formError: null,
        isDateDifferentPeriod: false,
        applyQuickTemplate: () => {}
      })
    );

    expect(html).toContain('<option value="ORDEN" selected="">ORDEN</option>');
  });

  it('maps CIERRE_ANUAL origin in mapSupabasePoliza and prints Origen: Cierre Anual (P13)', () => {
    const mapped: Poliza = mapSupabasePoliza(
      {
        id: 'pol-p13',
        company_id: 'comp-1',
        tipo: 'DIARIO',
        folio: 1,
        fecha: '2026-12-31',
        ejercicio: 2026,
        periodo: 13,
        concepto: 'Póliza de Cierre Anual',
        origin: 'CIERRE_ANUAL'
      },
      [
        { id: 'm1', account_id: 'a1', account_code: '401-01-001', account_name: 'Ventas', cargo: 1000, abono: 0 },
        { id: 'm2', account_id: 'a2', account_code: '305-01-001', account_name: 'Resultado', cargo: 0, abono: 1000 }
      ]
    );
    expect(mapped.origin).toBe('CIERRE_ANUAL');

    const printSrc = readFileSync('src/views/polizas/polizaPrintDocument.ts', 'utf8');
    expect(printSrc).toContain('Origen: Cierre Anual (P13)');
  });

  it('resets secondary modals and expandedIds in usePolizasManager on company/period change', () => {
    const hookSrc = readFileSync('src/views/polizas/usePolizasManager.ts', 'utf8');
    expect(hookSrc).toContain('setIsPedimentoModalOpen(false)');
    expect(hookSrc).toContain('setIsTemplatesModalOpen(false)');
    expect(hookSrc).toContain('setIsImportModalOpen(false)');
    expect(hookSrc).toContain('setIsAsambleaModalOpen(false)');
    expect(hookSrc).toContain('setExpandedIds({})');
  });

  it('exposes MXN / USD currency selector in AccountEditorModal', () => {
    const html = renderToStaticMarkup(
      createElement(AccountEditorModal, {
        dialogRef: createRef<HTMLDialogElement>(),
        isOpen: false,
        editingAccountId: null,
        formError: null,
        parentCode: '',
        setParentCode: () => {},
        parentAccounts: [],
        accounts: [],
        code: '102-02-001',
        setCode: () => {},
        name: 'Bancos USD',
        setName: () => {},
        satGroupCode: '102.02',
        setSatGroupCode: () => {},
        type: 'ACTIVO',
        setType: () => {},
        nature: 'DEUDORA',
        setNature: () => {},
        setLevel: () => {},
        currency: 'USD',
        setCurrency: () => {},
        initialBalanceRaw: '0',
        setInitialBalanceRaw: () => {},
        suggestNextCodeForParent: () => '102-02-001',
        onClose: () => {},
        onSave: () => {},
        isSaving: false
      })
    );

    expect(html).toContain('id="acc-currency"');
    expect(html).toContain('value="MXN"');
    expect(html).toContain('value="USD"');
  });
});
