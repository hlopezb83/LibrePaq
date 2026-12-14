import { readFileSync } from 'node:fs';
import { expect } from 'bun:test';

// Comprueba que cada vista sigue utilizando sus componentes y operaciones extraídos.
const views: Record<string, string[]> = {
  useAjustesState: ['useFichaEmpresa','useOperacionesEmpresa'],
  AjustesFiscalTab: ['CedulaFiscal','ResumenCedula','decimalFiscal'],
  AjustesEfirmaTab: ['FormularioEfirma','CargaCertificados'],
  AccountingRulesCard: ['FormularioReglasContables','CriteriosRegla'],
  AjustesBitacoraCard: ['formatoBitacora']
};

export function readAjustesComponent(path: string) {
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
