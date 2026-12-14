import { readFiscalPanel } from './fiscal-bancos-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getSharedPtuDraft,
  getSharedPtuDraftKey,
  isFiscalParamsDirty,
  parseNonNegative,
  sanitizeFiscalDecimalInput,
  setSharedPtuDraft
} from '../src/views/ajustes/useAjustesFiscalParams';
import { resolveMovementBlurAmount } from '../src/views/polizas/PolizaMovementAmountCells';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Ronda 20 — Ola 1 UI/Ajustes & Higiene UI', () => {
  test('1. PolizaMovementAmountCells: blur con draft === null no borra a 0 tras atajo "=" o Espacio', () => {
    expect(resolveMovementBlurAmount(null)).toBeNull();
    expect(resolveMovementBlurAmount('12,500.5')).toBe(12500.5);
    expect(resolveMovementBlurAmount('')).toBe(0);

    const src = readSrc('src/views/polizas/PolizaMovementAmountCells.tsx');
    expect(src).toContain('if (draft === null) return;');
  });

  test('2. useAjustesFiscalParams: soporta pegado de miles mexicanos "12,500.50" -> 12500.5', () => {
    expect(sanitizeFiscalDecimalInput('12,500.50')).toBe('12500.50');
    expect(sanitizeFiscalDecimalInput('$ 12,500.50')).toBe('12500.50');
    expect(sanitizeFiscalDecimalInput('0.1845')).toBe('0.1845');

    expect(parseNonNegative('12,500.50')).toBe(12500.5);
    expect(parseNonNegative('$ 1,234.56')).toBe(1234.56);
    expect(parseNonNegative('0.1845')).toBe(0.1845);

    const dirtyWithSameValue = isFiscalParamsDirty(
      {
        coefUtilidad: '0.1845',
        tcDof: '0',
        perdidasAnt: '12,500.50',
        pagosAnt: '0',
        saldoIvaAnt: '0',
        ptuPagada: '0'
      },
      {
        coeficienteUtilidad: 0.1845,
        tipoCambioDofCierre: 0,
        perdidasFiscalesPendientes: 12500.5,
        pagosProvisionalesAnteriores: 0,
        saldoFavorIvaAnterior: 0,
        ptuPagadaEjercicio: 0
      }
    );
    expect(dirtyWithSameValue).toBe(false);
  });

  test('3. ptuDraftStore está aislado por companyId', () => {
    expect(getSharedPtuDraftKey('emp-a', 2026, 10)).toBe('emp-a:2026-10');
    expect(getSharedPtuDraftKey('emp-b', 2026, 10)).toBe('emp-b:2026-10');

    setSharedPtuDraft('emp-a', 2026, 10, '45000.00');
    expect(getSharedPtuDraft('emp-a', 2026, 10, 0)).toBe('45000.00');
    expect(getSharedPtuDraft('emp-b', 2026, 10, 0)).toBe('0');

    setSharedPtuDraft('emp-b', 2026, 10, '12500.50');
    expect(getSharedPtuDraft('emp-a', 2026, 10, 0)).toBe('45000.00');
    expect(getSharedPtuDraft('emp-b', 2026, 10, 0)).toBe('12500.50');

    const tabSrc = readSrc('src/views/ajustes/AjustesFiscalTab.tsx');
    expect(tabSrc).toContain('useSharedPtuDraft(');
    expect(tabSrc).toContain('resolvedCompanyId');
  });

  test('4. Ajustes: useSubmitLock().runLocked y toFriendlyErrorMessage en backups, efirma y equipo', () => {
    const backups = readSrc('src/views/ajustes/useAjustesBackups.ts');
    expect(backups).toContain('useSubmitLock()');
    expect(backups).toContain('exportLock.runLocked');
    expect(backups).toContain('restoreLock.runLocked');
    expect(backups).toContain('toFriendlyErrorMessage(');

    const efirma = readSrc('src/views/ajustes/useAjustesEfirma.ts');
    expect(efirma).toContain('useSubmitLock()');
    expect(efirma).toContain('fielLock.runLocked');
    expect(efirma).toContain('toFriendlyErrorMessage(');

    const equipo = readSrc('src/views/ajustes/AjustesEquipoTab.tsx');
    expect(equipo).toContain('useSubmitLock()');
    expect(equipo).toContain('inviteLock.runLocked');
    expect(equipo).toContain('toFriendlyErrorMessage(');
  });

  test('5. Higiene UI: toFriendlyErrorMessage en reportes/cfdi e inputs decimales sin type="number" en fiscal-bancos', () => {
    for (const file of [
      'src/views/reportes/BalanzaTab.tsx',
      'src/views/reportes/AuxiliaresDiarioTab.tsx',
      'src/views/reportes/DeclaracionAnualTab.tsx',
      'src/views/reportes/DeclaracionAnualLossesCard.tsx',
      'src/views/cfdi/useAddCfdiManager.ts'
    ]) {
      const src = readSrc(file);
      expect(src).toContain('toFriendlyErrorMessage(');
    }

    for (const section of ['ActivosFijosForm', 'ActivosIdentificacion']) {
      expect(readSrc('src/views/fiscal-bancos/' + section + '.tsx')).not.toMatch(/type=["']number["']/);
    }
    for (const file of [
      'src/views/fiscal-bancos/NominaSuaIsnFormGrid.tsx',
      'src/views/fiscal-bancos/ActivosDepreciacion.tsx',
      'src/views/fiscal-bancos/ActivosFijosBajaModal.tsx'
    ]) {
      const src = file.endsWith('/ActivosFijosBajaModal.tsx') ? readFiscalPanel('ActivosFijosBajaModal') : readSrc(file);
      expect(src).not.toMatch(/type=["']number["']/);
      expect(src).toContain('type="text"');
      expect(src).toContain('inputMode="decimal"');
    }
  });
});
