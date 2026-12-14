import { VALID_DIOT_OPERACIONES } from '../../shared/engine/diot-txt';
import type { DiotTipoOperacion } from '../../shared/types/fiscal-annual.types';
import type { AccountWithBalance, ThirdPartyRecord } from '../../shared/types';
import type { PadronArt5Classification } from './PadronFiscalFieldsRow';

export function resolvePadronDefaultAccounts(
  accounts: readonly AccountWithBalance[],
  rol: 'PROVEEDOR' | 'CLIENTE' | 'AMBOS'
): { cuentaContrapartidaCode: string; cuentaOperacionCode: string } {
  const affectable = accounts.filter((a) => a.isAffectable);
  const findByCode = (code: string) => affectable.find((a) => a.code === code)?.code;
  const findByPrefix = (prefix: string) =>
    affectable.find((a) => (a.satGroupCode || '').startsWith(prefix) || a.code.startsWith(prefix))?.code;

  let cuentaContrapartidaCode: string;
  if (rol === 'CLIENTE') {
    cuentaContrapartidaCode =
      findByCode('105-01-001') ??
      findByPrefix('105') ??
      affectable.find((a) => a.type === 'ACTIVO' && /cliente/i.test(a.name))?.code ??
      affectable.find((a) => a.type === 'ACTIVO')?.code ??
      '105-01-001';
  } else {
    cuentaContrapartidaCode =
      findByCode('201-01-001') ??
      findByPrefix('201') ??
      affectable.find((a) => a.type === 'PASIVO' && /proveedor/i.test(a.name))?.code ??
      affectable.find((a) => a.type === 'PASIVO')?.code ??
      '201-01-001';
  }

  let cuentaOperacionCode: string;
  if (rol === 'CLIENTE') {
    cuentaOperacionCode =
      findByCode('401-01-001') ??
      findByPrefix('401') ??
      affectable.find((a) => a.type === 'INGRESOS')?.code ??
      affectable[0]?.code ??
      '401-01-001';
  } else {
    cuentaOperacionCode =
      findByCode('601-01-002') ??
      findByPrefix('601') ??
      findByPrefix('501') ??
      affectable.find((a) => a.type === 'GASTOS' || a.type === 'COSTOS')?.code ??
      affectable[0]?.code ??
      '601-01-002';
  }

  return { cuentaContrapartidaCode, cuentaOperacionCode };
}

export function extractThirdPartyDraft(
  tp: ThirdPartyRecord,
  accounts: readonly AccountWithBalance[] = []
) {
  const rol = tp.rol || ('PROVEEDOR' as const);
  const defaults = resolvePadronDefaultAccounts(accounts, rol);
  return {
    rfc: tp.rfc,
    nombre: tp.nombre,
    rol,
    tipoTerceroDiot: (tp.tipoTerceroDiot as '04' | '05' | '15') || '04',
    idFiscal: tp.idFiscal || '',
    pais: tp.pais || '',
    jurisdiccionFiscal: tp.jurisdiccionFiscal || '',
    cuentaContrapartidaCode: tp.cuentaContrapartidaCode || defaults.cuentaContrapartidaCode,
    cuentaOperacionCode: tp.cuentaOperacionCode || defaults.cuentaOperacionCode,
    tasaIvaDefault: (tp.tasaIvaDefault as 16 | 8 | 0) ?? 16,
    regionFronteriza: (tp.regionFronteriza as 'NORTE' | 'SUR' | undefined) ?? 'NORTE',
    deductiblePct: tp.deductiblePct ?? 100,
    art5IvaClassification: (tp.art5IvaClassification ?? '') as PadronArt5Classification,
    tipoOperacionDiot: VALID_DIOT_OPERACIONES.has(tp.tipoOperacionDiot as DiotTipoOperacion)
      ? (tp.tipoOperacionDiot as DiotTipoOperacion)
      : ('03' as DiotTipoOperacion),
    estatus69B: tp.estatus69B || ('LIMPIO' as const)
  };
}
