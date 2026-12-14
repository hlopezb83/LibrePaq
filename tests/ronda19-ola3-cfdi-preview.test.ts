import { readVaultComponent } from './cfdi-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatDecimalOnBlur, parseDecimalDraft, sanitizeDecimalInput } from '../src/lib/decimal-input';
import { isSandboxDemoCompany } from '../src/lib/sandbox-demo-constants';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const OWNED_SRC_FILES = [
  'src/views/cfdi/preview/CfdiInvoicePreviewModal.tsx',
  'src/views/cfdi/preview/CfdiPolizaTab.tsx',
  'src/views/cfdi/preview/CfdiXmlTab.tsx',
  'src/views/cfdi/preview/cfdiXmlHelpers.ts',
  'src/views/cfdi/preview/CfdiFacturaTab.tsx',
  'src/views/cfdi/preview/CfdiComplementoPanels.tsx',
  'src/views/cfdi/CfdiXmlViewerModal.tsx',
  'src/views/cfdi/useCfdiSimulatorForm.ts',
  'src/views/cfdi/CfdiSimulatorModal.tsx',
  'src/views/cfdi/CfdiContabilizarModal.tsx',
  'src/views/cfdi/CfdiContabilizarSummaryStrip.tsx'
];

describe('Ronda 19 Ola 3 — CFDI Preview, XML Viewer, Simulator & Contabilizar Modal', () => {
  test('0. Guardrails: todos los archivos src/ propios <= 350 líneas y sin `: any`', () => {
    for (const file of OWNED_SRC_FILES) {
      const content = readSrc(file);
      const lineCount = content.split('\n').length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });

  test('1. [UI-C04 & UI-A07] CfdiInvoicePreviewModal & CfdiPolizaTab: póliza real guardada, link a Libros, xmlError + Reintentar y loading en descarga', () => {
    const previewModalSrc = readSrc('src/views/cfdi/preview/CfdiInvoicePreviewModal.tsx');
    expect(previewModalSrc).toContain('xmlError');
    expect(previewModalSrc).toContain('setXmlError');
    expect(previewModalSrc).toContain('onRetryXml');
    expect(previewModalSrc).toContain('isDownloadingXml');
    expect(previewModalSrc).toContain('loading={isDownloadingXml}');

    const polizaTabSrc = readSrc('src/views/cfdi/preview/CfdiPolizaTab.tsx');
    expect(polizaTabSrc).toContain("['poliza-preview', cfdi.companyId, cfdi.polizaId]");
    expect(polizaTabSrc).toContain('apiClient.getPolizas');
    expect(polizaTabSrc).toContain('savedPoliza.movements');
    expect(polizaTabSrc).toContain('Abrir póliza en Libros');
    expect(polizaTabSrc).toContain("to: '/polizas'");
    expect(polizaTabSrc).toContain('Proyección estimada');
  });

  test('2. [UI-M01 & UI-A07] CfdiXmlTab & CfdiXmlViewerModal: surface="dark", ariaLabel, AlertBanner danger + Reintentar y disabled sin XML', () => {
    const xmlTabSrc = readSrc('src/views/cfdi/preview/CfdiXmlTab.tsx');
    expect(xmlTabSrc).toContain('surface="dark"');
    expect(xmlTabSrc).toContain('ariaLabel="Buscar dentro del XML del CFDI"');
    expect(xmlTabSrc).toContain('tone="danger"');
    expect(xmlTabSrc).toContain('Reintentar');
    expect(xmlTabSrc).toContain("loadingNow || !xmlPayload || xmlPayload.startsWith('<!--')");

    const xmlViewerSrc = readSrc('src/views/cfdi/CfdiXmlViewerModal.tsx');
    expect(xmlViewerSrc).toContain('ariaLabel="Filtrar líneas XML"');
    expect(xmlViewerSrc).not.toContain('aria-label="Filtrar líneas XML"');
    expect(xmlViewerSrc).toContain("isLoadingXml || !xmlContent || xmlContent.startsWith('<!--')");
    expect(xmlViewerSrc).toContain('disabled={isXmlUnavailable}');
  });

  test('3. [UI-M05 & UI-M03] CfdiFacturaTab & CfdiComplementoPanels: español SAT claro y CopyableChip para RFC y UUIDs REP', () => {
    const facturaTabSrc = readSrc('src/views/cfdi/preview/CfdiFacturaTab.tsx');
    expect(facturaTabSrc).toContain('CopyableChip');
    expect(facturaTabSrc).toContain('value={cfdi.emisorRfc}');
    expect(facturaTabSrc).toContain('value={cfdi.receptorRfc}');
    expect(facturaTabSrc).toContain('Objeto de impuesto:');
    expect(facturaTabSrc).not.toContain('ObjetoImp:');

    const compPanelsSrc = readSrc('src/views/cfdi/preview/CfdiComplementoPanels.tsx');
    expect(compPanelsSrc).toContain('CopyableChip');
    expect(compPanelsSrc).toContain('value={d.idDocumento}');
    expect(compPanelsSrc).toContain('Tipo de cambio de pago:');
    expect(compPanelsSrc).toContain('Moneda del documento:');
    expect(compPanelsSrc).toContain('Equivalencia:');
    expect(compPanelsSrc).toContain('Impuestos del documento:');
    expect(compPanelsSrc).not.toContain('TipoCambioP:');
    expect(compPanelsSrc).not.toContain('MonedaDR');
    expect(compPanelsSrc).not.toContain('ObjImpDR:');
    expect(compPanelsSrc).not.toContain('ImpuestosDR:');
  });

  test('4. [UI-C05 & UI-A03] useCfdiSimulatorForm & CfdiSimulatorModal: inicia vacío, sync fecha, presets solo en demo, decimal-input, deferClose y sin jerga TI', () => {
    const hookSrc = readVaultComponent('useCfdiSimulatorForm');
    const helpersSrc = readSrc('src/views/cfdi/cfdiSimulatorHelpers.ts');
    expect(hookSrc).toContain("useState('')");
    expect(hookSrc).toContain('useState(0)');
    expect(hookSrc).not.toContain("useState('Amazon Web Services, Inc.')");
    expect(hookSrc).not.toContain('useState(250)');
    expect(hookSrc).toContain('[currentYear, currentPeriod, isOpen]');
    expect(hookSrc).toContain('taxId: trimmedTaxId || undefined');
    expect(hookSrc).toContain('sanitizeDecimalInput');
    expect(helpersSrc).toContain('formatDecimalOnBlur');
    expect(hookSrc).toContain('isDirty');

    const modalSrc = readVaultComponent('CfdiSimulatorModal');
    const amountsSrc = readSrc('src/views/cfdi/CfdiSimulatorAmountsSection.tsx');
    expect(modalSrc).toContain('isGuestDemoMode()');
    expect(modalSrc).toContain('isSandboxDemoCompany(activeCompany)');
    expect(modalSrc).toContain('deferClose={isDirty}');
    expect(modalSrc).toContain('disabled={isPending}');
    expect(amountsSrc).toContain('inputMode="decimal"');
    expect(amountsSrc).toContain('text-right');
    expect(modalSrc).not.toContain('type="number"');
    expect(amountsSrc).not.toContain('type="number"');
    expect(modalSrc).not.toContain('CompExt');
    expect(modalSrc).not.toContain('CompNal');
    expect(modalSrc).not.toMatch(/\bNumFactExt\b/);
    expect(modalSrc).not.toContain('Invoice');

    expect(sanitizeDecimalInput('$1,250.50', 2)).toBe('1250.50');
    expect(formatDecimalOnBlur('20.5', 4)).toBe('20.5000');
    expect(parseDecimalDraft('1,200.75', 2)).toBe(1200.75);
    const baseCompany = {
      regimenFiscal: '601',
      codigoPostal: '06600',
      maskFormat: 'XXX-XX-XX',
      currentYear: 2026,
      currentPeriod: 10,
      createdAt: ''
    };
    expect(isSandboxDemoCompany({ ...baseCompany, id: 'real-1', name: 'Mi Empresa', rfc: 'ABC010101AAA' })).toBe(false);
    expect(isSandboxDemoCompany({ ...baseCompany, id: 'comp_demo_canonical_cej2106158a0', name: '[DEMO] Ejemplo', rfc: 'CEJ2106158A0' })).toBe(true);
  });

  test('5. [UI-A15 & UI-A03] CfdiContabilizarModal & SummaryStrip: (-) Descuento cuando > 0, Cancelar deshabilitado en busy y deferClose dirty guard', () => {
    const stripSrc = readSrc('src/views/cfdi/CfdiContabilizarSummaryStrip.tsx');
    expect(stripSrc).toContain('(-) Descuento');
    expect(stripSrc).toContain('descuento > 0');

    const modalSrc = readVaultComponent('CfdiContabilizarModal');
    expect(modalSrc).toContain('CfdiContabilizarSummaryStrip');
    expect(modalSrc).toContain('deferClose={isDirty}');
    expect(modalSrc).toContain('disabled={isBusy}');
    expect(modalSrc).toContain('const isBusy = isPending || isSavingRule;');
    expect(modalSrc).toContain('Descartar y cerrar');
  });
});
