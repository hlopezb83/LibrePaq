import { readFileSync } from 'node:fs';
import { expect } from 'bun:test';

// Verifica el uso de los componentes antes de comprobar las reglas de sus archivos.
const sources = {
  CfdiTable: ['TablaCfdiContenido','TablaCfdiVacia'],
  CfdiContabilizarModal: ['ContabilizarCfdiContenido','CuentasCfdi'],
  CfdiSimulatorModal: ['ComprobanteExtranjeroContenido','ComprobanteExtranjeroCaptura'],
  CfdiBatchActionBar: ['AccionesLoteCfdi'],
  CfdiAlertsBanners: ['AvisosCfdi'],
  CfdiDropzoneBar: ['CargaCfdiContenido','CargaCfdiAcciones'],
  CfdiFilterBar: ['FiltrosCfdi'],
  CfdiBatchPreviewModal: ['PrevioLoteCfdi'],
  useCfdiColumns: ['columnasSeleccionCfdi','columnasImportesCfdi'],
  useCfdiContabilizarRules: ['useReglasDelDocumento'],
  useCfdiSimulatorForm: ['useCapturaExtranjero','useMonedaExtranjera'],
  useAddCfdiMutations: ['useOperacionesCfdi'],
};

export function readVaultComponent(name:keyof typeof sources) {
  const read=(file:string)=>readFileSync('src/views/cfdi/'+file+(file.startsWith('use')&&file!=='useCfdiColumns'?'.ts':'.tsx'),'utf8');
  const root=read(name);
  const code=[root];
  for(const part of sources[name]){
    const isView=/^[A-Z]/.test(part);
    const parent=isView?code[code.length-1]!:root;
    expect(parent).toContain("from './"+part+"'");
    expect(parent).toContain(isView?'<'+part:part+'(');
    code.push(read(part));
  }
  return code.join('\n');
}
