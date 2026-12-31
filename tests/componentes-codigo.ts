import { readFileSync } from 'node:fs';
import { expect } from 'bun:test';

// Comprueba que cada vista sigue utilizando sus componentes y operaciones extraídos.
const views: Record<string, string[]> = {
  useAjustesState: ['useFichaEmpresa', 'useOperacionesEmpresa'],
  AjustesFiscalTab: ['CedulaFiscal', 'ResumenCedula', 'decimalFiscal'],
  AjustesEfirmaTab: ['FormularioEfirma', 'CargaCertificados'],
  AccountingRulesCard: ['FormularioReglasContables', 'CriteriosRegla'],
  AjustesBitacoraCard: ['formatoBitacora'],
  AsambleaTraspasoModal: ['FormularioAsamblea'],
  PedimentoEditorModal: ['FormularioPedimento', 'DatosPedimento'],
  PolizaEditorFooter: ['ControlesPieEditor', 'TotalesDelAsiento'],
  PolizaEditorHeader: ['EncabezadoAsiento', 'PlantillasRapidas'],
  PolizaEditorModal: ['DialogoPoliza'],
  PolizaImportModal: ['DialogoImportacionPolizas'],
  PolizaMovementAmountCells: ['CeldasImportes', 'importesMovimiento'],
  PolizaMovementRow: ['RenglonMovimiento', 'ReferenciaMovimiento'],
  PolizaMovementsTable: ['TablaMovimientos'],
  PolizaTemplatesModal: ['DialogoPlantillas'],
  PolizaCardActions: ['AccionesPoliza', 'RevisionDeAsiento'],
  PolizaCardItem: ['FichaPolizaContenido', 'ComprobantesDeAsiento'],
  PolizasFilterBar: ['FiltrosListado'],
  PolizasHeaderActions: ['AccionesListado'],
  PolizasView: ['ResultadosPolizas'],
  usePolizasMutations: ['useContextoOperaciones', 'useGuardadoAsiento', 'useBajasCierresYPedimentos'],
  useDraftPolizaMovements: ['useEstadoPartidas', 'useCuadrePartidas'],
  usePolizasManager: ['useEstadoListadoPolizas'],
  Anexo24OptionsBar: ['OpcionesEnvioBalanza'],
  Anexo24Tab: ['PanelAnexo24'],
  AuxiliaresDiarioTab: ['ContenidoAuxiliaresDiario'],
  BalanceGeneralTab: ['useReportSegment', 'useReportBranding', 'ContenidoBalanceGeneral', 'PasivoYCapital'],
  BalanzaTab: ['useReportSegment', 'ContenidoBalanza', 'useTotalesBalanza'],
  DeclaracionAnualInputsCard: ['FormularioAnual', 'camposDeclaracionAnual'],
  DeclaracionAnualLossesCard: ['TablaPerdidasAnuales'],
  DeclaracionAnualTab: ['ContenidoDeclaracionAnual'],
  EstadoResultados12ColView: ['ContenidoResultadosMensuales'],
  EstadoResultadosTab: ['useReportSegment', 'useReportBranding', 'ContenidoResultadosComparativos', 'TablaResultadosComparativos'],
  FlujosCapitalTab: ['useReportBranding', 'ContenidoFlujosCapital', 'ComparativoInteranual'],
  DeliverableConfigTab: ['ConfiguracionDictamen', 'FirmasDictamen'],
  DeliverableCoverAndRatiosDoc: ['PortadaIndicadores'],
  ExecutiveDeliverablePackageModal: ['ControlesEntregables', 'DocumentosEntregables'],
  useExecutiveDeliverables: ['useOpcionesEntregables', 'useDatosEntregables'],
  useDeliverableBranding: ['useMembreteLocal'],
  useReportesManager: ['useOpcionesReportes', 'useDatosReportes']
};

export function readComponent(path: string) {
  const name = path.split('/').pop()!.replace(/\.tsx?$/, '');
  let code = readFileSync(path, 'utf8');
  for (const key of views[name] ?? []) {
    expect(code).toContain("from './" + key + "'");
    if (/^[A-Z]/.test(key)) expect(code).toContain('<' + key);
    if (key.startsWith('use')) expect(code).toContain(key + '(');
    const ext = /^[A-Z]/.test(key) ? '.tsx' : '.ts';
    code += '\n' + readFileSync(path.slice(0, path.lastIndexOf('/') + 1) + key + ext, 'utf8');
  }
  return code;
}

export function comprobarFuentes(archivos: readonly string[], leer: (archivo: string) => string, otraRegla?: RegExp) {
  for (const archivo of archivos) {
    const texto = leer(archivo);
    expect(texto.split('\n').length, archivo).toBeLessThanOrEqual(350);
    expect(texto, archivo).not.toMatch(/:\s*any\b/);
    if (otraRegla) expect(texto, archivo).not.toMatch(otraRegla);
  }
}
