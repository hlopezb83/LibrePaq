import { readView } from './vistas-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Virtualizer } from '@tanstack/react-virtual';
import { AccountPickerDropdown } from '../src/components/account-picker/AccountPickerDropdown';
import { AccountLedgerTable } from '../src/components/account-ledger/AccountLedgerTable';
import type { AccountWithBalance, AccountLedgerResponse, AccountLedgerEntry } from '../src/shared/types';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const SAMPLE_ACCOUNT: AccountWithBalance = {
  id: 'acc-1',
  companyId: 'comp-1',
  code: '102-01-001',
  name: 'Bancos Nacionales Banamex Cuenta Operativa',
  type: 'ACTIVO',
  nature: 'DEUDORA',
  level: 3,
  parentCode: '102-01',
  satGroupCode: '102.01',
  currency: 'MXN',
  isAffectable: true,
  initialBalance: 10000,
  initialBalanceComputed: 10000,
  periodCharges: 5000,
  periodCredits: 2000,
  finalBalance: 13000
};

function makeFakeVirtualizer(count: number): Virtualizer<HTMLDivElement, Element> {
  return {
    getTotalSize: () => count * 36,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        key: index,
        index,
        start: index * 36,
        end: (index + 1) * 36,
        size: 36,
        lane: 0
      }))
  } as unknown as Virtualizer<HTMLDivElement, Element>;
}

describe('Ronda 19 Ola 1: AccountPicker & AccountLedger', () => {
  it('AccountPickerDropdown renderiza listbox accesible, title en nombre, y oculta SAT/saldo en < sm', () => {
    const html = renderToStaticMarkup(
      createElement(AccountPickerDropdown, {
        floatingRef: () => {},
        floatingStyles: { position: 'fixed', top: 0, left: 0 },
        listRef: { current: null },
        listboxId: 'picker-test-list',
        query: '',
        value: 'acc-1',
        highlightedIndex: 0,
        setHighlightedIndex: () => {},
        filteredAccounts: [SAMPLE_ACCOUNT],
        rowVirtualizer: makeFakeVirtualizer(1),
        onSelect: () => {}
      })
    );

    expect(html).toContain('role="listbox"');
    expect(html).toContain('aria-label="Catálogo de cuentas contables"');
    expect(html).toContain(`title="${SAMPLE_ACCOUNT.name}"`);
    expect(html).toContain('hidden sm:inline-flex');
    expect(html).toContain('SAT 102.01');
  });

  it('AccountPickerCombobox usa FloatingPortal, availableHeight en listRef y mousedown condicionado a effectiveOpen', () => {
    const comboboxSrc = readView('src/components/account-picker/AccountPickerCombobox.tsx', 'useListaDeCuentas.ts#useListaDeCuentas', 'SelectorCuenta');
    expect(comboboxSrc).toContain('FloatingPortal');
    expect(comboboxSrc).toContain('<FloatingPortal root={portalRoot}>');
    expect(comboboxSrc).toContain('availableHeight');
    expect(comboboxSrc).toContain('listRef.current.style.maxHeight');
    expect(comboboxSrc).toContain('if (!effectiveOpen) return;');
  });

  it('AccountLedgerTable fusiona tbody único, habilita stickyHeader, quita scrollParentRef y agrega CopyableChip de UUID', () => {
    const entryWithUuid: AccountLedgerEntry = {
      movementId: 'mov-1',
      polizaId: 'pol-1',
      fecha: '2026-11-15',
      periodo: 11,
      tipoPoliza: 'EGRESO',
      folioPoliza: 42,
      accountCode: '102-01-001',
      accountName: 'Bancos',
      referencia: 'FAC-100',
      concepto: 'Pago a proveedor',
      cargo: 1160,
      abono: 0,
      cfdiUuid: '12345678-ABCD-1234-ABCD-1234567890AB',
      runningBalance: 11160
    };

    const ledgerData: AccountLedgerResponse = {
      account: SAMPLE_ACCOUNT,
      ejercicio: 2026,
      periodo: 11,
      initialBalance: 10000,
      totalCharges: 1160,
      totalCredits: 0,
      finalBalance: 11160,
      entries: [entryWithUuid]
    };

    const html = renderToStaticMarkup(
      createElement(AccountLedgerTable, {
        data: ledgerData,
        mesNombre: 'Noviembre',
        filteredEntries: [entryWithUuid],
        ledgerSearch: '',
        onGoToPoliza: () => {}
      })
    );

    const tbodyMatches = html.match(/<tbody\b/g) ?? [];
    expect(tbodyMatches).toHaveLength(1);
    expect(html).toContain('erp-sticky-table');
    expect(html).toContain('whitespace-nowrap print:whitespace-normal');
    expect(html).toContain(`aria-label="Copiar Folio Fiscal (UUID) ${entryWithUuid.cfdiUuid}"`);
    expect(html).toContain('Folio Fiscal (UUID): 12345678-ABCD-...');

    const tableSrc = readSrc('src/components/account-ledger/AccountLedgerTable.tsx');
    expect(tableSrc).not.toContain('scrollParentRef');
    expect(tableSrc).toContain('stickyHeader');
    expect(tableSrc).toContain('CopyableChip');
  });

  it('AccountLedgerModal y useAccountLedger usan toFriendlyErrorMessage y cierran dialogRef antes de onClose()', () => {
    const modalSrc = readView('src/components/account-ledger/AccountLedgerModal.tsx', 'VistaAuxiliar', 'FiltrosAuxiliar');
    const hookSrc = readView('src/components/account-ledger/useAccountLedger.ts', 'useDescargaAuxiliar.ts#useDescargaAuxiliar');

    expect(modalSrc).toContain('toFriendlyErrorMessage');
    expect(modalSrc).not.toContain('scrollParentRef');
    expect(hookSrc).toContain('toFriendlyErrorMessage');
    expect(hookSrc).toContain('dialogRef.current?.close();');
    expect(hookSrc.indexOf('dialogRef.current?.close();')).toBeLessThan(hookSrc.indexOf('onClose();'));
  });

  it('Todos los archivos src/ de AccountPicker y AccountLedger respetan <= 350 líneas y 0 ": any"', () => {
    const ownedSrcFiles = [
      'src/components/account-picker/AccountPickerCombobox.tsx',
      'src/components/account-picker/AccountPickerDropdown.tsx',
      'src/components/account-ledger/AccountLedgerTable.tsx',
      'src/components/account-ledger/AccountLedgerModal.tsx',
      'src/components/account-ledger/useAccountLedger.ts'
    ];
    for (const file of ownedSrcFiles) {
      const content = readSrc(file);
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });
});
