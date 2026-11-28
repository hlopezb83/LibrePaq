import type { AccountingQueryScope } from '../../lib/api-client';
import { parseCalendarDate } from '../../shared/date-utils';
import type { AccountWithBalance, PolizaType } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';
import type { PolizaPeriodScope } from './filterPolizas';

export const POLIZA_INVALIDATION_SCOPES: ReadonlyArray<AccountingQueryScope> = [
  'polizas',
  'accounts',
  'account-ledger',
  'reports',
  'dashboard',
  'cfdis',
  'bank-reconciliation',
  'fiscal-workpaper',
  'diot',
  'sat-xml',
  'auxiliares-diario',
  'annual-tax',
  'cxc-cxp',
  'fixed-assets'
];

export function computeManualIvaControlSummary(
  movements: readonly DraftMovement[],
  accounts: readonly { id: string; code: string; satGroupCode?: string | null; name: string }[]
) {
  const accById = new Map(accounts.map((a) => [a.id, a]));
  let ivaAcreditable = 0;
  let ivaTrasladado = 0;
  let baseOperacion = 0;
  for (const m of movements) {
    const acc = accById.get(m.accountId);
    if (!acc) continue;
    const sat = (acc.satGroupCode ?? '').trim();
    const cargo = Number(m.cargo) || 0;
    const abono = Number(m.abono) || 0;
    if (
      acc.code.startsWith('118-01') ||
      acc.code.startsWith('118-02') ||
      sat.startsWith('118.01') ||
      sat.startsWith('118.02')
    ) {
      ivaAcreditable += cargo - abono;
    } else if (acc.code.startsWith('208-01') || sat.startsWith('208.01')) {
      ivaTrasladado += abono - cargo;
    } else if (/^(4|5|6)\d{2}/.test(acc.code)) {
      baseOperacion += acc.code.startsWith('4') ? abono - cargo : cargo - abono;
    }
  }
  return {
    baseOperacion: Number(baseOperacion.toFixed(2)),
    ivaAcreditable: Number(ivaAcreditable.toFixed(2)),
    ivaTrasladado: Number(ivaTrasladado.toFixed(2))
  };
}

export function countMovementsMissingAccount(movements: readonly DraftMovement[]): number {
  return movements.filter((m) => !m.accountId && (m.cargo > 0 || m.abono > 0)).length;
}

export function isPolizaPeriodLockedForScope(params: {
  periodScope: PolizaPeriodScope;
  periodo?: number | null;
  isPeriodLocked: boolean;
  periodLocksMap: Record<number, boolean>;
}): boolean {
  const { periodScope, periodo, isPeriodLocked, periodLocksMap } = params;
  if (periodScope !== 'CURRENT' && typeof periodo === 'number') {
    return Boolean(periodLocksMap[periodo]);
  }
  return isPeriodLocked;
}

export function resolveDraftTargetPeriod(params: {
  editingPolizaId: string | null;
  editingPolizaPeriodo: number | null;
  fecha: string;
  currentYear?: number;
  currentPeriod?: number;
}): number | undefined {
  const { editingPolizaId, editingPolizaPeriodo, fecha, currentYear, currentPeriod } = params;
  if (editingPolizaId && editingPolizaPeriodo != null) return editingPolizaPeriodo;
  if (!fecha) return currentPeriod;
  const parsed = parseCalendarDate(
    fecha,
    currentYear,
    currentPeriod === 13 ? 12 : currentPeriod
  );
  if (currentPeriod === 13 && parsed.month === 12) return 13;
  return parsed.month;
}

export function normalizePolizaCfdiUuids(
  cfdiUuids: readonly string[],
  cfdiUuid: string,
  movements: readonly DraftMovement[]
): string[] {
  return Array.from(
    new Set(
      [...cfdiUuids, cfdiUuid, ...movements.map((m) => m.cfdiUuid || '')]
        .map((u) => u.trim().toUpperCase())
        .filter(Boolean)
    )
  );
}

export function buildPolizaTemplateMovementsPayload(
  movements: readonly DraftMovement[],
  accounts: readonly AccountWithBalance[]
) {
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  return movements
    .filter((m) => m.accountId && (m.cargo > 0 || m.abono > 0))
    .map((m) => ({
      accountCode: accountById.get(m.accountId)?.code || '',
      referencia: m.referencia || undefined,
      concepto: m.concepto || undefined,
      cargoFixed: m.cargo > 0 ? m.cargo : 0,
      abonoFixed: m.abono > 0 ? m.abono : 0,
      businessSegmentId: m.businessSegmentId ?? null
    }))
    .filter((m) => Boolean(m.accountCode));
}

export function buildSavePolizaPayload(params: {
  companyId: string;
  editingPolizaId: string | null;
  editingPolizaPeriodo: number | null;
  currentYear?: number;
  currentPeriod?: number;
  tipo: PolizaType;
  fecha: string;
  concepto: string;
  cfdiUuid: string;
  cfdiUuids: readonly string[];
  movements: DraftMovement[];
}) {
  const normalizedUuids = normalizePolizaCfdiUuids(
    params.cfdiUuids,
    params.cfdiUuid,
    params.movements
  );
  const primaryUuid = normalizedUuids[0] || null;
  if (params.editingPolizaId) {
    const editedFecha = parseCalendarDate(params.fecha, params.currentYear, 12);
    return {
      isEdit: true as const,
      id: params.editingPolizaId,
      payload: {
        companyId: params.companyId,
        tipo: params.tipo,
        fecha: params.fecha,
        periodo: params.editingPolizaPeriodo === 13 && editedFecha.month === 12 ? 13 : undefined,
        concepto: params.concepto,
        cfdiUuid: primaryUuid,
        cfdiUuids: normalizedUuids,
        movements: params.movements
      }
    };
  }
  const parsedFecha = parseCalendarDate(
    params.fecha,
    params.currentYear,
    params.currentPeriod === 13 ? 12 : params.currentPeriod
  );
  return {
    isEdit: false as const,
    payload: {
      companyId: params.companyId,
      tipo: params.tipo,
      fecha: params.fecha,
      periodo: params.currentPeriod === 13 && parsedFecha.month === 12 ? 13 : undefined,
      concepto: params.concepto,
      cfdiUuid: primaryUuid,
      cfdiUuids: normalizedUuids,
      origin: 'MANUAL' as const,
      movements: params.movements
    }
  };
}
