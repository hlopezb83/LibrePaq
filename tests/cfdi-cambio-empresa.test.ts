import { expect, test } from 'bun:test';
import { screenState } from './fiscal-bancos-render';
import { requestParams } from './cfdi-consulta-datos';
import { useEstadoDescargaSat } from '../src/views/cfdi/sat-soap/useEstadoDescargaSat';
import { useAdjuntosSat } from '../src/views/cfdi/sat-soap/useAdjuntosSat';

const cert = new File(['simulado'], 'archivo.CER');
const key = new File(['simulado'], 'archivo.key');
const select = (file: File) => ({ target: { files: [file] } });

function form(read = async (file: File) => file.name, locked = false) {
  const log: unknown[] = [];
  const record = (value: unknown) => { log.push(value); };
  return screenState(() => {
    const state = useEstadoDescargaSat({ ...requestParams, isReadOnlyClient: locked });
    const actions = useAdjuntosSat({
      ...state, setCerFileName: record, setKeyFileName: record, setCerBase64: record,
      setKeyBase64: record, setPanelError: record,
    }, read);
    return { ...actions, log, changeCompany: () => { state.latestCompanyIdRef.current = 'otra'; } };
  });
}

for (const mode of ['certificado', 'llave', 'lote', 'fallo'] as const) {
  test('e.firma descarta el resultado al cambiar de empresa durante la lectura de ' + mode, async () => {
    const panel = form(async file => {
      if (mode === 'fallo') throw new Error('Lectura interrumpida');
      return file.name;
    });
    const pending = mode === 'certificado' ? Reflect.apply(panel.handleCerSelect, null, [select(cert)])
      : mode === 'llave' ? Reflect.apply(panel.handleKeySelect, null, [select(key)])
      : panel.handleFilesDrop([cert, key]);
    panel.changeCompany();
    await pending;
    expect(panel.log).toEqual([]);
  });
}

test('e.firma acepta los dos adjuntos de la empresa actual y avisa si hay archivos incompatibles', async () => {
  const panel = form();
  await panel.handleFilesDrop([cert, key, new File([], 'extra.txt')]);
  expect(panel.log).toEqual([cert.name, cert.name, key.name, key.name, expect.stringContaining('extra.txt')]);
  await Reflect.apply(panel.handleCerSelect, null, [select(cert)]);
  expect(panel.log.slice(-3)).toEqual([cert.name, cert.name, null]);
});

test('e.firma en solo lectura no procesa archivos y los errores locales se muestran una vez', async () => {
  const fail = async () => { throw new Error('Lectura interrumpida'); };
  const blocked = form(fail, true);
  await blocked.handleFilesDrop([cert]);
  await Reflect.apply(blocked.handleKeySelect, null, [select(key)]);
  expect(blocked.log).toEqual([]);
  const panel = form(fail);
  await panel.handleFilesDrop([cert]);
  await Reflect.apply(panel.handleKeySelect, null, [select(key)]);
  expect(panel.log).toEqual([expect.any(String), expect.any(String)]);
});

test('dos selecciones simultáneas conservan el último certificado elegido y la llave independiente', async () => {
  const panel = form(async file => {
    if (file === cert) await new Promise(resolve => setTimeout(resolve, 5));
    return file.name;
  });
  const first = Reflect.apply(panel.handleCerSelect, null, [select(cert)]);
  await panel.handleFilesDrop([new File([], 'nuevo.crt'), new File([], 'nueva.der')]);
  await first;
  expect(panel.log).toEqual(['nuevo.crt', 'nuevo.crt', 'nueva.der', 'nueva.der', null]);
});
