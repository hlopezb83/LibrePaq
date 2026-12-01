import type { CfdiDocument } from '../types';
import { AccountingInvariantError } from './invariants-and-math';

export interface RelatedCfdiGuardOverrides {
  relatedStatusSat?: string;
  hasCancelledRelatedCfdi?: boolean;
  relatedDocsMetaByUuid?: Readonly<
    Record<
      string,
      {
        statusSat?: string;
        totalMxn?: number;
        saldoInsolutoMxn?: number;
      }
    >
  >;
}

export interface RelatedCfdiGuardOptions {
  allowOverAppliedCredit?: boolean;
}

/**
 * Valida guardas fiscales para CFDIs relacionados de Nota de Crédito (E) y REP (P):
 * (a) Bloquea siempre si al menos un CFDI origen relacionado está CANCELADO ante el SAT.
 * (b) Bloquea si una NC (E) excede el saldo insoluto del documento relacionado (> saldoRef + 0.01),
 *     incluyendo facturas 100% liquidadas (saldoRef === 0), salvo `options?.allowOverAppliedCredit === true`.
 */
export function assertRelatedCfdiAllowedForPoliza(
  cfdi: Pick<
    CfdiDocument,
    'uuid' | 'tipoComprobante' | 'moneda' | 'tipoCambio' | 'total' | 'uuidRelacionado' | 'relatedDocs'
  >,
  relatedOverrides?: RelatedCfdiGuardOverrides | null,
  options?: RelatedCfdiGuardOptions
): void {
  if (cfdi.tipoComprobante !== 'E' && cfdi.tipoComprobante !== 'P') {
    return;
  }

  const rel = relatedOverrides ?? {};
  const metas = Object.values(rel.relatedDocsMetaByUuid ?? {}).filter(Boolean);
  const anyMetaCancelled = metas.length > 0 && metas.some((m) => m?.statusSat === 'CANCELADO');

  if (rel.relatedStatusSat === 'CANCELADO' || rel.hasCancelledRelatedCfdi === true || anyMetaCancelled) {
    const tipoLabel = cfdi.tipoComprobante === 'E' ? 'la Nota de Crédito' : 'el REP';
    throw new AccountingInvariantError(
      'RELATED_CFDI_CANCELLED',
      `No se puede contabilizar ${tipoLabel} ${cfdi.uuid}: el CFDI origen relacionado se encuentra CANCELADO ante el SAT.`
    );
  }

  if (cfdi.tipoComprobante === 'E') {
    const fx =
      cfdi.moneda && cfdi.moneda.toUpperCase() !== 'MXN' && cfdi.tipoCambio > 0
        ? cfdi.tipoCambio
        : 1;
    const ncTotalMxn = cfdi.total * fx;
    const exceedsDr = (cfdi.relatedDocs ?? []).some(
      (dr) =>
        dr.impSaldoAnt > 0 &&
        ((dr.impPagado > 0 ? dr.impPagado : cfdi.total) > dr.impSaldoAnt + 0.01 ||
          dr.impSaldoInsoluto < -0.01)
    );
    const relUuids = Array.from(
      new Set(
        [
          ...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []),
          ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])
        ]
          .map((u) => String(u ?? '').trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const metaByUpperUuid: Record<
      string,
      { statusSat?: string; totalMxn?: number; saldoInsolutoMxn?: number } | undefined
    > = {};
    for (const [k, v] of Object.entries(rel.relatedDocsMetaByUuid ?? {})) {
      if (v) metaByUpperUuid[k.trim().toUpperCase()] = v;
    }
    const allRelPresent =
      relUuids.length > 0 && relUuids.every((u) => metaByUpperUuid[u] !== undefined);
    let saldoRefMxn: number | undefined;
    if (allRelPresent) {
      let sum = 0;
      let hasAnyBalance = false;
      for (const u of relUuids) {
        const m = metaByUpperUuid[u];
        const val = m?.saldoInsolutoMxn ?? m?.totalMxn;
        if (val !== undefined) {
          sum += val;
          hasAnyBalance = true;
        }
      }
      saldoRefMxn = hasAnyBalance ? Number(sum.toFixed(2)) : undefined;
    }
    const exceedsRef =
      saldoRefMxn !== undefined && saldoRefMxn >= 0 && ncTotalMxn > saldoRefMxn + 0.01;

    if ((exceedsDr || exceedsRef) && options?.allowOverAppliedCredit !== true) {
      const refSuffix = saldoRefMxn !== undefined ? ` ($${saldoRefMxn.toFixed(2)} MXN)` : '';
      throw new AccountingInvariantError(
        'NC_EXCEEDS_RELATED_BALANCE',
        `Nota de Crédito ${cfdi.uuid} ($${ncTotalMxn.toFixed(2)} MXN) supera el saldo insoluto del documento relacionado${refSuffix}.`
      );
    }
  }
}
