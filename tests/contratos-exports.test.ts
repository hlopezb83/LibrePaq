import { expect, spyOn, test } from 'bun:test';
import * as React from 'react';
import { usePersonal605Mode } from '../src/lib/regime-605-mode';
import { useContpaqMigrationWizard } from '../src/views/ajustes/useContpaqMigrationWizard';
import { usePolizasKeyboardShortcuts } from '../src/views/polizas/usePolizasKeyboardShortcuts';
import { screenState } from './fiscal-bancos-render';

function installGlobals(globals: Record<string, unknown>) {
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

test('El modo completo de régimen 605 se guarda por empresa y se puede revertir', () => {
  const values = new Map<string, string>();
  const restore = installGlobals({
    window: new EventTarget(),
    localStorage: {
      getItem: (id: string) => values.get(id) ?? null,
      setItem: (id: string, value: string) => values.set(id, value),
      removeItem: (id: string) => values.delete(id)
    }
  });
  const open = (id: string) => screenState(() =>
    usePersonal605Mode({ id, rfc: 'AAAA010101AAA', regimenFiscal: '605' }));
  try {
    expect(open('a').isPersonal605Active).toBe(true);
    open('a').setForceFullErp(true);
    expect(open('a').forceFullErp).toBe(true);
    expect(open('b').isPersonal605Active).toBe(true);
    open('a').setForceFullErp(false);
    expect(open('a').isPersonal605Active).toBe(true);
    expect(values.has('librepaq_force_full_erp_a')).toBe(false);
  } finally { restore(); }
});

test('El asistente procesa catálogos UTF-8, pólizas Windows-1252 y respeta libros binarios', async () => {
  const wizard = screenState(() => useContpaqMigrationWizard({
    isOpen: false, companyId: 'prueba', currentYear: 2026, currentPeriod: 1
  }));
  const decode = spyOn(TextDecoder.prototype, 'decode');
  try {
    const upload = async (handler: typeof wizard.handleCatalogFile, file: File) => {
      const target = { files: [file], value: file.name };
      await Reflect.apply(handler, null, [{ target }]);
      expect(target.value).toBe('');
    };
    await upload(wizard.handleCatalogFile, new File(['Título,Código'], 'catalogo.csv'));
    const bytes = new Uint8Array([80, 243, 108, 105, 122, 97]);
    await upload(wizard.handlePolizaFile, new File([bytes], 'polizas.txt'));
    expect(decode.mock.results.map(r => r.value)).toEqual(['Título,Código', 'P\uFFFDliza', 'Póliza']);
    await upload(wizard.handlePolizaFile, new File([bytes], 'libro.XLSX'));
    expect(decode).toHaveBeenCalledTimes(3);
  } finally { decode.mockRestore(); }
});

test('Insert abre una póliza solo fuera de los campos de edición y deja de hacerlo al desmontar', () => {
  class Input {}
  const win = new EventTarget();
  const doc: { activeElement: Input | null; querySelector: () => null } = {
    activeElement: new Input(), querySelector: () => null
  };
  const cleanup: Array<() => void> = [];
  let openings = 0;
  screenState(() => {
    const effects = spyOn(React, 'useEffect').mockImplementation(fn => {
      const dispose = fn();
      if (dispose) cleanup.push(dispose);
    });
    const restore = installGlobals({ window: win });
    try {
      usePolizasKeyboardShortcuts({
        dialogRef: { current: null }, isNewRequested: false, isLoadingAccounts: false,
        isLoadingPeriodLock: false, isWriteBlocked: false, accountsCount: 1,
        openNewPolizaModal: () => openings++
      });
      return true;
    } finally { effects.mockRestore(); restore(); }
  });
  const restore = installGlobals({ window: win, document: doc, HTMLInputElement: Input });
  const insert = () => win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Insert' }));
  try {
    expect(insert()).toBe(true);
    expect(openings).toBe(0);
    doc.activeElement = null;
    expect(insert()).toBe(false);
    expect(openings).toBe(1);
  } finally {
    for (const dispose of cleanup) dispose();
    restore();
  }
  expect(insert()).toBe(true);
  expect(openings).toBe(1);
});
