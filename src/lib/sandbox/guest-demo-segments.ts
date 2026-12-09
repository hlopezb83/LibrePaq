import { buildRelatedCfdiOverridesFromRows, type RelatedCfdiDbRowLike } from '../../shared/engine/auto-poliza-related';
import type { AutoPolizaOverrides } from '../../shared/engine/auto-poliza-types';
import { computeFinancialStatementsData, type JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import type { AccountWithBalance, BusinessSegment, CfdiDocument, FinancialStatementsResponse } from '../../shared/types';
import { getGuestDemoState } from './guest-demo-store';

function toRelatedRowLike(c: CfdiDocument): RelatedCfdiDbRowLike {
  return {
    uuid: c.uuid, status_sat: c.statusSat, moneda: c.moneda, tipo_cambio: c.tipoCambio,
    metodo_pago: c.metodoPago, subtotal: c.subtotal, descuento: c.descuento,
    iva_trasladado: c.ivaTrasladado, isr_retenido: c.isrRetenido, iva_retenido: c.ivaRetenido,
    total: c.total, concepto_principal: c.conceptoPrincipal, clave_prod_serv: c.claveProdServ,
    emisor_nombre: c.emisorNombre, uso_cfdi: c.usoCfdi, deductible_pct: c.deductiblePct ?? null,
    xml_raw: c.xmlRaw ?? null, tipo_comprobante: c.tipoComprobante,
    uuid_relacionado: c.uuidRelacionado, related_docs: c.relatedDocs ?? null
  };
}

export function buildDemoRelatedCfdiOverrides(
  cfdi: CfdiDocument,
  allCfdis: readonly CfdiDocument[]
): Partial<AutoPolizaOverrides> {
  if (cfdi.tipoComprobante !== 'P' && cfdi.tipoComprobante !== 'E') return {};
  const relUuids = new Set(
    [...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(cfdi.uuidRelacionado ? cfdi.uuidRelacionado.split(/[\s,;]+/) : [])]
      .map((u) => u.trim().toUpperCase())
      .filter(Boolean)
  );
  if (relUuids.size === 0) return {};
  const companyCfdis = allCfdis.filter((c) => c.companyId === cfdi.companyId);
  const relRows = companyCfdis.filter((c) => relUuids.has(c.uuid.trim().toUpperCase())).map(toRelatedRowLike);
  const appliedRows = companyCfdis
    .filter((c) => (c.tipoComprobante === 'P' || c.tipoComprobante === 'E') && c.statusSat !== 'CANCELADO' && c.uuid.trim().toUpperCase() !== cfdi.uuid.trim().toUpperCase())
    .map(toRelatedRowLike);
  return buildRelatedCfdiOverridesFromRows(relRows, cfdi.tipoComprobante, relUuids.size, appliedRows);
}

export function listDemoBusinessSegments(companyId: string): BusinessSegment[] {
  return getGuestDemoState()
    .businessSegments.filter((s) => s.companyId === companyId)
    .sort((a, b) => a.code.localeCompare(b.code));
}

export function createDemoBusinessSegment(payload: {
  companyId: string;
  code: string;
  name: string;
  parentId?: string | null;
  isActive?: boolean;
}): BusinessSegment {
  const s = getGuestDemoState();
  const cleanCode = payload.code.trim().toUpperCase();
  const cleanName = payload.name.trim();
  if (!cleanCode || !cleanName) {
    throw new Error('Código y nombre del segmento son obligatorios.');
  }
  const dup = s.businessSegments.some((seg) => seg.companyId === payload.companyId && seg.code === cleanCode);
  if (dup) throw new Error(`Ya existe un segmento con código ${cleanCode}.`);
  const now = new Date().toISOString();
  const seg: BusinessSegment = {
    id: `seg_${crypto.randomUUID().slice(0, 10)}`,
    companyId: payload.companyId,
    code: cleanCode,
    name: cleanName,
    parentId: payload.parentId || null,
    isActive: payload.isActive ?? true,
    createdAt: now,
    updatedAt: now
  };
  s.businessSegments.push(seg);
  return seg;
}

export function updateDemoBusinessSegment(
  id: string,
  payload: { companyId: string; code: string; name: string; parentId?: string | null; isActive?: boolean }
): BusinessSegment {
  const s = getGuestDemoState();
  const seg = s.businessSegments.find((item) => item.id === id && item.companyId === payload.companyId);
  if (!seg) throw new Error('Segmento no encontrado.');
  seg.code = payload.code.trim().toUpperCase();
  seg.name = payload.name.trim();
  seg.parentId = payload.parentId || null;
  seg.isActive = payload.isActive ?? true;
  seg.updatedAt = new Date().toISOString();
  return { ...seg };
}

export function deleteDemoBusinessSegment(id: string, companyId: string): { deleted: boolean } {
  const s = getGuestDemoState();
  const before = s.businessSegments.length;
  s.businessSegments = s.businessSegments.filter((item) => !(item.id === id && item.companyId === companyId));
  return { deleted: s.businessSegments.length < before };
}

export function getDemoSegmentFinancialStatements(
  companyId: string,
  year: number,
  period: number,
  segmentId: string
): FinancialStatementsResponse {
  const s = getGuestDemoState();
  const company = (companyId ? s.companies.find((c) => c.id === companyId) : s.companies[0]) ?? s.companies[0];
  if (!company) throw new Error(`Empresa demo no encontrada: ${companyId}`);
  const accounts: AccountWithBalance[] = s.accounts
    .filter((a) => a.companyId === company.id)
    .map((a) => ({
      ...a,
      initialBalanceComputed: a.initialBalance,
      periodCharges: 0,
      periodCredits: 0,
      finalBalance: a.initialBalance
    }));
  const movs: JoinedPolizaMovementInput[] = s.polizas
    .filter((p) => p.companyId === company.id && p.ejercicio <= year)
    .flatMap((p) =>
      p.movements
        .filter((m) => (m.businessSegmentId ?? null) === segmentId)
        .map((m) => ({
          account_id: m.accountId,
          cargo: m.cargo,
          abono: m.abono,
          business_segment_id: m.businessSegmentId ?? null,
          polizas: { company_id: p.companyId, ejercicio: p.ejercicio, periodo: p.periodo, origin: p.origin }
        }))
    );
  return computeFinancialStatementsData(company, accounts, movs, year, period, { businessSegmentId: segmentId });
}
