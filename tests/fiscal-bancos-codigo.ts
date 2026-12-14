import { readFileSync } from 'node:fs';
import { expect } from 'bun:test';

// Las pruebas de código siguen la conexión entre el controlador y las vistas de cada pantalla.
const views = {
  ActivosFijosBajaModal: ['BajaActivoFormulario'],
  AddBankStatementLineModal: ['RegistroMovimientoFormulario'],
  BankLinePolizaModal: ['PolizaBancariaFormulario'],
  BankPdfImportModal: ['EstadoCuentaPdfContenido'],
  Importar69BModal: ['Lista69BContenido'],
  ActivosFijosTab: ['ActivosFijosContenido', 'ActivosFijosAcciones'],
  ConciliacionBancosTab: ['ConciliacionContenido', 'ConciliacionSeleccion'],
  ConciliacionToolbar: ['ConciliacionHerramientas'],
  CxcCxpTab: ['CarteraContenido', 'CarteraFiltros'],
  DiotDeclaracionTab: ['DiotContenido', 'DiotExportacion'],
  InpcCatalogModal: ['InpcContenido', 'InpcHistorico'],
  InventarioCostoTab: ['InventarioCostoContenido', 'InventarioCostoCaptura'],
  NominaImssTab: ['NominaImssContenido'],
  PadronProveedoresTab: ['PadronProveedoresContenido'],
  PapelDia17Tab: ['PapelDia17Contenido', 'PapelDia17Calculo'],
};

export function readFiscalPanel(name: keyof typeof views) {
  const read = (part: string) => readFileSync('src/views/fiscal-bancos/' + part + '.tsx', 'utf8');
  const parts = [read(name)];
  for (const child of views[name]) {
    const parent = parts[parts.length-1]!;
    expect(parent).toContain("from './" + child + "'");
    expect(parent).toContain('<' + child);
    parts.push(read(child));
  }
  return parts.join('\n');
}

const actions = {
  useActivosFijos: ['useDatosActivosFijos','useCapturaActivo'],
  useConciliacionTabActions: ['useSeleccionConciliacion','useExportarConciliacion'],
  useInventarioCosto: ['useSaldosInventario'],
  usePadronProveedores: ['useDirectorioTerceros'],
  usePapelDia17: ['useDatosDia17'],
};

export function readFiscalAction(name: keyof typeof actions) {
  const read = (part: string) => readFileSync('src/views/fiscal-bancos/' + part + '.ts', 'utf8');
  const parent = read(name);
  const sources = actions[name].map(part => {
    expect(parent).toContain("from './" + part + "'");
    expect(parent).toContain(part + '(');
    return read(part);
  });
  return [...sources, parent].join('\n');
}
