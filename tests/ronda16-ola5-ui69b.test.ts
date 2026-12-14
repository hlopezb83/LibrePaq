import { readView } from './vistas-codigo';
import { readVaultComponent } from './cfdi-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  canOverrideEfos69B,
  detectRelatedIsPpd,
  filterCounterAccounts,
  isCashOrBankAccountCode,
  resolveAllowEfos69B,
  resolveContabilizarLabels,
  resolveEfosLevel,
  resolveRelatedDeductiblePct,
  sanitizeAllowEfos69B,
  sanitizeCounterAccountCode
} from '../src/views/cfdi/cfdiContabilizarOptions';

const read = (rel: string) => readFileSync(join(import.meta.dir, '..', rel), 'utf8');

describe('Ronda16 Ola5 UI 69-B', () => {
  test('resolveEfosLevel: DEFINITIVO domina; PRESUNTO por tercero/SAT/lista', () => {
    expect(resolveEfosLevel({})).toBe('NONE');
    expect(resolveEfosLevel({ tp69B: 'PRESUNTO_EFOS' })).toBe('PRESUNTO');
    expect(resolveEfosLevel({ validacionEfos: 'Presunto' })).toBe('PRESUNTO');
    expect(resolveEfosLevel({ rfcStatus: 'PRESUNTO_EFOS', tp69B: 'DEFINITIVO_EFOS' })).toBe('DEFINITIVO');
    expect(resolveEfosLevel({ validacionEfos: '100 - Definitivo' })).toBe('DEFINITIVO');
    expect(resolveEfosLevel({ rfcStatus: 'DESVIRTUADO' })).toBe('NONE');
  });

  test('allowEfos69B solo con confirmación + RECIBIDO + PRESUNTO', () => {
    expect(resolveAllowEfos69B({ direction: 'RECIBIDO' }, 'PRESUNTO', true)).toBe(true);
    expect(resolveAllowEfos69B({ direction: 'RECIBIDO' }, 'PRESUNTO', false)).toBe(false);
    expect(resolveAllowEfos69B({ direction: 'RECIBIDO' }, 'DEFINITIVO', true)).toBe(false);
    expect(resolveAllowEfos69B({ direction: 'EMITIDO' }, 'PRESUNTO', true)).toBe(false);
    expect(resolveAllowEfos69B({ direction: 'RECIBIDO' }, 'NONE', true)).toBe(false);
    expect(resolveAllowEfos69B(null, 'PRESUNTO', true)).toBe(false);
    expect(canOverrideEfos69B({ direction: 'EMITIDO' }, 'PRESUNTO')).toBe(false);
    expect(sanitizeAllowEfos69B('EMITIDO', true)).toBe(false);
    expect(sanitizeAllowEfos69B('RECIBIDO', true)).toBe(true);
    expect(sanitizeAllowEfos69B('RECIBIDO', undefined)).toBe(false);
  });

  test('NC (Tipo E) sobre PPD no ofrece ni propaga 101/102', () => {
    expect(isCashOrBankAccountCode('102-01')).toBe(true);
    expect(isCashOrBankAccountCode('101')).toBe(true);
    expect(isCashOrBankAccountCode('1020-01')).toBe(false);
    expect(isCashOrBankAccountCode('105-01')).toBe(false);
    const nc = { tipoComprobante: 'E' as const };
    expect(sanitizeCounterAccountCode(nc, true, '102-01')).toBeUndefined();
    expect(sanitizeCounterAccountCode(nc, true, '201-01')).toBe('201-01');
    expect(sanitizeCounterAccountCode(nc, false, '102-01')).toBe('102-01');
    expect(sanitizeCounterAccountCode({ tipoComprobante: 'I' }, true, '102-01')).toBe('102-01');
    const accs = [{ code: '101-01' }, { code: '102-01' }, { code: '105-01' }];
    expect(filterCounterAccounts(nc, true, accs).map((a) => a.code)).toEqual(['105-01']);
    expect(filterCounterAccounts(nc, false, accs)).toHaveLength(3);
  });

  test('deductiblePct heredado del CFDI relacionado (NC)', () => {
    expect(resolveRelatedDeductiblePct(undefined)).toBeUndefined();
    expect(resolveRelatedDeductiblePct({ A: { deductiblePct: 53 } })).toBe(53);
    expect(resolveRelatedDeductiblePct({ A: { deductiblePct: 53 }, B: { deductiblePct: 53 } })).toBe(53);
    expect(resolveRelatedDeductiblePct({ A: { deductiblePct: 53 }, B: { deductiblePct: 100 } })).toBeUndefined();
    expect(resolveRelatedDeductiblePct({ A: { deductiblePct: 53 }, B: {} })).toBeUndefined();
  });

  test('detectRelatedIsPpd y etiquetas', () => {
    const all = [
      { uuid: 'AAA', metodoPago: 'PPD' as const },
      { uuid: 'BBB', metodoPago: 'PUE' as const }
    ];
    expect(detectRelatedIsPpd({ uuidRelacionado: 'aaa', relatedDocs: [] }, all)).toBe(true);
    expect(detectRelatedIsPpd({ uuidRelacionado: 'BBB', relatedDocs: [] }, all)).toBe(false);
    expect(detectRelatedIsPpd({ uuidRelacionado: null, relatedDocs: [] }, all)).toBe(false);
    expect(resolveContabilizarLabels(null).counterLabel).toBe('Contracuenta');
  });

  test('cableado por código: modal → vista → mutación → API', () => {
    const modal = readVaultComponent('CfdiContabilizarModal');
    expect(modal).toContain('allowEfos69B');
    expect(modal).toContain('isEfosBlocked');
    expect(modal).toContain('filterCounterAccounts');
    const efos = read('src/views/cfdi/useCfdiEfosState.ts');
    expect(efos).toContain('resolveAllowEfos69B');
    const view = readView('src/views/AddCfdiView.tsx', 'VistaBoveda', 'DialogosDeComprobantes');
    expect(view).toContain('allowEfos69B: true');
    expect(view).toContain('direction: contabilizarCfdi.direction');
    expect(view).toContain('dropCounterAccount');
    const mut = readVaultComponent('useAddCfdiMutations');
    expect(mut).toContain('sanitizeAllowEfos69B(params.direction, params.allowEfos69B)');
    const api = read('src/lib/api/polizas-and-cfdi.api.ts');
    expect(api).toContain('allowEfos69B?: boolean');
    expect(api).toContain('stripFalseEfosFlag');
    const rules = readVaultComponent('useCfdiContabilizarRules');
    expect(rules).toContain('...(isRep || isCreditNote ? relatedOverrides : {})');
    expect(rules).toContain('isCreditNote');
    const helpers = read('src/views/cfdi/cfdiXmlUploadHelpers.ts');
    expect(helpers).toContain("from './cfdiCuentasSugeridas'");
    expect(read('src/views/cfdi/cfdiCuentasSugeridas.ts')).toContain('relatedIsPpd');

  });

  test('invariantes: <=350 líneas y cero ": any" en archivos tocados', () => {
    const files = [
      'src/views/cfdi/CfdiContabilizarModal.tsx',
      'src/views/cfdi/useCfdiContabilizarRules.ts',
      'src/views/cfdi/useCfdiEfosState.ts',
      'src/views/cfdi/CfdiEfosBanner.tsx',
      'src/views/cfdi/cfdiContabilizarOptions.ts',
      'src/views/cfdi/useAddCfdiManager.ts',
      'src/views/cfdi/useAddCfdiMutations.ts',
      'src/views/AddCfdiView.tsx',
      'src/views/cfdi/cfdiXmlUploadHelpers.ts',
      'src/lib/api/polizas-and-cfdi.api.ts'
    ];
    for (const f of files) {
      const src = read(f);
      expect(src.replace(/\r?\n$/, '').split(/\r?\n/).length).toBeLessThanOrEqual(350);
      expect(/:\s*any\b/.test(src)).toBe(false);
    }
  });
});
