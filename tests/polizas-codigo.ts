import { readFileSync } from 'node:fs';
import { expect } from 'bun:test';

// Comprueba que cada vista sigue utilizando sus componentes y operaciones extraídos.
const views: Record<string, string[]> = {
  'AsambleaTraspasoModal': ['FormularioAsamblea'],
  'PedimentoEditorModal': ['FormularioPedimento', 'DatosPedimento'],
  'PolizaEditorFooter': ['ControlesPieEditor', 'TotalesDelAsiento'],
  'PolizaEditorHeader': ['EncabezadoAsiento', 'PlantillasRapidas'],
  'PolizaEditorModal': ['DialogoPoliza'],
  'PolizaImportModal': ['DialogoImportacionPolizas'],
  'PolizaMovementAmountCells': ['CeldasImportes', 'importesMovimiento'],
  'PolizaMovementRow': ['RenglonMovimiento', 'ReferenciaMovimiento'],
  'PolizaMovementsTable': ['TablaMovimientos'],
  'PolizaTemplatesModal': ['DialogoPlantillas'],
  'PolizaCardActions': ['AccionesPoliza', 'RevisionDeAsiento'],
  'PolizaCardItem': ['FichaPolizaContenido', 'ComprobantesDeAsiento'],
  'PolizasFilterBar': ['FiltrosListado'],
  'PolizasHeaderActions': ['AccionesListado'],
  'PolizasView': ['ResultadosPolizas'],
  'usePolizasMutations': ['useContextoOperaciones', 'useGuardadoAsiento', 'useBajasCierresYPedimentos'],
  'useDraftPolizaMovements': ['useEstadoPartidas', 'useCuadrePartidas'],
  'usePolizasManager': ['useEstadoListadoPolizas']
};

export function readPolizaComponent(path: string) {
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
