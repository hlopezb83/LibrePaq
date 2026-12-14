import { readView } from './vistas-codigo';
import { readVaultComponent } from './cfdi-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

const OWNED_SRC_FILES = [
  'src/views/AddCfdiView.tsx',
  'src/views/cfdi/CfdiBatchActionBar.tsx',
  'src/views/cfdi/CfdiDropzoneBar.tsx',
  'src/views/cfdi/CfdiDropzoneSecondaryActions.tsx',
  'src/views/cfdi/CfdiAlertsBanners.tsx',
  'src/views/cfdi/CfdiTable.tsx',
  'src/views/cfdi/CfdiTableCells.tsx',
  'src/views/cfdi/useCfdiColumns.tsx',
  'src/views/cfdi/CfdiActionsCell.tsx',
  'src/views/cfdi/sat-soap/SatCelebrationSuccessCard.tsx',
  'src/views/cfdi/sat-soap/SatSoapDownloadCard.tsx',
  'src/views/cfdi/sat-soap/SatFielCredentialsCard.tsx',
  'src/views/cfdi/sat-soap/SatFielDropzone.tsx',
  'src/views/cfdi/sat-soap/SatSoapFielPanel.tsx',
  'src/views/cfdi/sat-soap/useSatSoapFielManager.ts'
];

describe('Ronda 19 Ola 3: CFDI Vault Table, Batch Actions & SAT SOAP Panel', () => {
  test('all owned src/ files stay <= 350 lines and contain 0 `: any` annotations', () => {
    for (const file of OWNED_SRC_FILES) {
      const content = read(file);
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });

  test('[UI-A08] CfdiBatchActionBar keeps InlineConfirm mounted during delete, mutually disables buttons + Esc, and guards total', () => {
    const src = readVaultComponent('CfdiBatchActionBar');
    expect(src).toContain('isAnyBatchPending');
    expect(src).toContain('if (isAnyBatchPending) return;');
    expect(src).toContain('loading={isBatchDeletePending}');
    expect(src).toContain('if (!isBatchDeletePending)');
    expect(src).toContain('onConfirm={onBatchDeleteSelected}');
    expect(src).toContain('Math.max(1, batchProgress.total)');
  });

  test('[UI-A08] CfdiDropzoneBar, AddCfdiView, and SatCelebrationSuccessCard require InlineConfirm before bulk auto-poliza', () => {
    const dropzone = readVaultComponent('CfdiDropzoneBar');
    const addView = readView('src/views/AddCfdiView.tsx', 'VistaBoveda', 'DialogosDeComprobantes');
    const successCard = read('src/views/cfdi/sat-soap/SatCelebrationSuccessCard.tsx');

    expect(dropzone).toContain('InlineConfirm');
    expect(dropzone).toContain('GROUPING_LABELS[batchGroupingMode]');
    expect(dropzone).toContain('Math.max(1, batchProgress.total)');
    expect(addView).toContain('batchGroupingMode={batchGroupingMode}');
    expect(successCard).toContain('InlineConfirm');
    expect(successCard).toContain('GROUPING_LABELS[batchGroupingMode]');
  });

  test('[UI-B03] CfdiDropzoneSecondaryActions disables Exportar Excel when !hasVisibleCfdis and CfdiAlertsBanners keeps InlineConfirm during reverse', () => {
    const secondary = read('src/views/cfdi/CfdiDropzoneSecondaryActions.tsx');
    const alerts = readVaultComponent('CfdiAlertsBanners');

    expect(secondary).toContain('disabled: !hasVisibleCfdis');
    expect(secondary).toContain('disabled={!hasVisibleCfdis}');
    expect(alerts).toContain('if (!isReversingCancelled)');
    expect(alerts).toContain('busy={isReversingCancelled}');
  });

  test('[UI-M02] CfdiActionsCell groups secondary actions in DropdownMenu and CfdiTable updates sticky, legend, and PENDING empty state', () => {
    const actionsCell = read('src/views/cfdi/CfdiActionsCell.tsx');
    const table = readVaultComponent('CfdiTable');
    const addView = readView('src/views/AddCfdiView.tsx', 'VistaBoveda', 'DialogosDeComprobantes');

    expect(actionsCell).toContain('DropdownMenu');
    expect(actionsCell).toContain('MoreVertical');
    expect(actionsCell).toContain("id: 'verify-sat'");
    expect(actionsCell).toContain("id: 'view-xml'");
    expect(actionsCell).toContain("id: 'delete'");

    expect(table).toContain('xl:sticky xl:right-0');
    expect(table).not.toContain('lg:sticky lg:right-0');
    expect(table).toContain("? 'bg-slate-50'");
    expect(table).not.toContain('bg-slate-50/90');
    expect(table).toContain(
      'Vigente convertido a MXN (resta Notas de Crédito E; excluye Cancelados, Tipo P y T)'
    );
    expect(table).toContain("props.tab === 'PENDING'");
    expect(table).toContain('¡Al corriente!');
    expect(addView).toContain('tab={tab}');
  });

  test('[UI-A15 & UI-M01] useCfdiColumns & CfdiTableCells wrap checkboxes in label, bump ArrowUpDown, use CopyableChip + title, and show Descuento', () => {
    const columns = readVaultComponent('useCfdiColumns');
    const cells = read('src/views/cfdi/CfdiTableCells.tsx');

    expect(columns).toContain('<label className="erp-touch-target inline-flex items-center justify-center min-w-[32px] min-h-[32px] rounded-lg hover:bg-slate-100 cursor-pointer">');
    expect(columns).toContain('text-slate-500');
    expect(columns).not.toContain('ArrowUpDown className="w-3 h-3 text-slate-400"');
    expect(columns).toContain('row.descuento > 0');
    expect(columns).toContain('(-) Descuento');

    expect(cells).toContain('title={terceroNombre}');
    expect(cells).toContain('CopyableChip');
    expect(cells).toContain('value={terceroRfc}');
  });

  test('[UI-A15 & UI-M05 & UI-M06] SAT SOAP & FIEL components validate date range, form submit, dragLeave relatedTarget, invalid files, and jargon', () => {
    const downloadCard = readVaultComponent('SatSoapDownloadCard');
    const credsCard = readVaultComponent('SatFielCredentialsCard');
    const dropzone = readVaultComponent('SatFielDropzone');
    const manager = readVaultComponent('useSatSoapFielManager');
    const panel = readVaultComponent('SatSoapFielPanel');

    expect(downloadCard).toContain(
      'const isDateRangeInvalid = !fechaInicial || !fechaFinal || fechaInicial > fechaFinal;'
    );
    expect(credsCard).toContain('<form');
    expect(credsCard).toContain('onSubmit={(e) =>');
    expect(credsCard).toContain('isCertExpired');
    expect(credsCard).toContain('isCertMismatch');
    expect(credsCard).toContain('disabled={isReadOnlyClient}');
    expect(credsCard).toContain('aria-pressed={showPassword}');
    expect(credsCard).toContain("title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}");

    expect(dropzone).toContain('e.currentTarget.contains(e.relatedTarget as Node | null)');
    expect(dropzone).toContain('Clave privada lista');
    expect(dropzone).not.toContain('Llave cargada en memoria');

    expect(manager).toContain('invalidFiles');
    expect(manager).toContain('setPanelError(');

    expect(panel).not.toContain('opacity-80');
  });
});
