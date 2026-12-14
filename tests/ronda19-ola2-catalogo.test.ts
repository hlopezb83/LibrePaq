import { readView } from './vistas-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { filterSatGroupCodes } from '../src/views/catalogo/SatGroupCodePicker';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const OWNED_SRC_FILES = [
  'src/views/catalogo/useCatalogoManager.ts',
  'src/views/CatalogoCuentasView.tsx',
  'src/views/catalogo/CatalogoTable.tsx',
  'src/views/catalogo/CatalogoHeaderBar.tsx',
  'src/views/catalogo/SatGroupCodePicker.tsx',
  'src/views/catalogo/AccountEditorModal.tsx',
  'src/views/catalogo/ReclassifyAccountModal.tsx'
] as const;

describe('Ronda 19 Ola 2 — Catálogo de Cuentas UX', () => {
  test('todos los archivos src/ modificados cumplen <= 350 líneas y 0 `: any`', () => {
    for (const file of OWNED_SRC_FILES) {
      const content = read(file);
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });

  test('[UI-C06] useCatalogoManager y CatalogoCuentasView usan canReplaceBaseCatalog + flags fail-closed', () => {
    const managerSrc = readView('src/views/catalogo/useCatalogoManager.ts', 'useArchivoCatalogo.ts#useArchivoCatalogo', 'useBorradorCuenta.ts#useBorradorCuenta');
    expect(managerSrc).toContain('canReplaceBaseCatalog');
    expect(managerSrc).toContain('isCheckingEligibility');
    expect(managerSrc).toContain('hasEligibilityError');
    expect(managerSrc).toContain('replace && canReplaceBaseCatalog');
    expect(managerSrc).toContain('replaceBaseCatalog: replaceBaseCatalog && canReplaceBaseCatalog');
    expect(managerSrc).not.toContain('!hasPolizas');

    const viewSrc = readView('src/views/CatalogoCuentasView.tsx', 'CatalogoPrincipal');
    expect(viewSrc).toContain('canReplaceBaseCatalog');
    expect(viewSrc).toContain('isCheckingEligibility');
    expect(viewSrc).toContain('hasEligibilityError');
    expect(viewSrc).toContain('hasPolizas={!canReplaceBaseCatalog || isCheckingEligibility || hasEligibilityError}');
    expect(viewSrc).toContain('totalAccountsCount={accounts.length}');
  });

  test('[UI-A09/UI-M01/UI-B01] CatalogoTable evita robar foco, añade atributos treegrid/spacers/z-10 y CTAs en vacío', () => {
    const tableSrc = readView('src/views/catalogo/CatalogoTable.tsx', 'ArbolDeCuentas');
    expect(tableSrc).toContain('prevSelectedIdRef');
    expect(tableSrc).toContain('prevSelectedIdRef.current === selectedAccountId');
    expect(tableSrc).toContain('[role="alertdialog"]');
    expect(tableSrc).toContain('aria-level={acc.level}');
    expect(tableSrc).toContain('aria-expanded={!acc.isAffectable ? !collapsedCodes[acc.code] : undefined}');
    expect(tableSrc).toContain('<tr data-spacer="true" aria-hidden="true" role="presentation">');
    expect(tableSrc).toContain('md:sticky md:right-0 z-10');
    expect(tableSrc).toContain('totalAccountsCount === 0');
    expect(tableSrc).toContain('onOpenCreateModal');
    expect(tableSrc).toContain('onTriggerImport');

    const headerSrc = read('src/views/catalogo/CatalogoHeaderBar.tsx');
    expect(headerSrc).toMatch(/<input[\s\S]*id="catalogo-import-csv"[\s\S]*type="file"[\s\S]*hidden/);
  });

  test('[UI-A09/UI-A03/UI-M07] SatGroupCodePicker intercepta Enter y mantiene #acc-sat montado con 0 resultados', () => {
    const pickerSrc = read('src/views/catalogo/SatGroupCodePicker.tsx');
    expect(pickerSrc).toContain("if (e.key === 'Enter')");
    expect(pickerSrc).toContain('e.preventDefault()');
    expect(pickerSrc).toContain('e.stopPropagation()');
    expect(pickerSrc).toContain('applyItem(topFilteredMatch, topFilteredMatch.code)');

    // <Select id="acc-sat"> must not be inside an else branch of filtered.length === 0
    const zeroMatchIdx = pickerSrc.indexOf('filtered.length === 0');
    const selectIdx = pickerSrc.indexOf('id="acc-sat"');
    expect(zeroMatchIdx).toBeGreaterThan(-1);
    expect(selectIdx).toBeGreaterThan(zeroMatchIdx);

    // Behavioral check on filterSatGroupCodes
    expect(filterSatGroupCodes('zzzz-sin-coincidencia-9999').length).toBe(0);
    expect(filterSatGroupCodes('601.84').some((s) => s.code === '601.84')).toBe(true);
  });

  test('[UI-A09/UI-A03/UI-M07] AccountEditorModal y ReclassifyAccountModal tienen deferClose, dirty-check y title en #acc-currency', () => {
    const editorSrc = readView('src/views/catalogo/AccountEditorModal.tsx', 'FormularioDeCuenta', 'JerarquiaDeCuenta');
    expect(editorSrc).toContain('deferClose={isDirty}');
    expect(editorSrc).toContain('showDiscardConfirm && isDirty');
    expect(editorSrc).toContain('InlineConfirm');
    expect(editorSrc).toContain('id="acc-currency"');
    expect(editorSrc).toContain('title={!setCurrency ?');

    const reclassifySrc = readView('src/views/catalogo/ReclassifyAccountModal.tsx', 'Reclasificacion', 'useReclasificarMovimientos.ts#useReclasificarMovimientos');
    expect(reclassifySrc).toContain('deferClose={isDirty}');
    expect(reclassifySrc).toContain('showDiscardConfirm && isDirty');
    expect(reclassifySrc).toContain('InlineConfirm');
  });
});
