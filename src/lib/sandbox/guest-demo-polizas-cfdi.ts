import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { parseCalendarDate } from '../../shared/date-utils';
import type { CfdiDocument, Poliza } from '../../shared/types';
import type { AutoPolizaOptionsPayload, GetCfdisOptions } from '../data-client.types';
import { normalizeDemoBatchGroupingMode, prepareDemoCfdiAutoPoliza, runDemoConcentratedBatchAutoPoliza } from './guest-demo-polizas-batch.helper';
import { requireDemoCompany, assertDemoPeriodOpen, getGuestDemoState } from './guest-demo-store';
import { guestDemoPolizas } from './guest-demo-polizas';

export const guestDemoPolizasCfdi = {
  async getPolizas(companyId: string, year?: number, period?: number | 'ALL', polizaId?: string): Promise<Poliza[]> {
    // Las consultas conservan instantáneas. El almacén de la demo se modifica en memoria.
    return structuredClone(getGuestDemoState().polizas.filter(
      (p) =>
        p.companyId === companyId &&
        (!polizaId || p.id === polizaId) &&
        (!year || p.ejercicio === year) &&
        (typeof period !== 'number' || p.periodo === period)
    ));
  },

  async reclassifyAccountMovements(payload: {
    companyId: string;
    fromAccountId: string;
    toAccountId: string;
    ejercicio: number;
    periodFrom?: number;
    periodTo?: number;
  }): Promise<{ updatedMovementsCount: number; affectedPolizasCount: number }> {
    const s = getGuestDemoState();
    const toAcc = s.accounts.find((a) => a.companyId === payload.companyId && a.id === payload.toAccountId);
    const fromAcc = s.accounts.find((a) => a.companyId === payload.companyId && a.id === payload.fromAccountId);
    if (!fromAcc || !toAcc) throw new Error('Cuenta origen o destino no encontrada.');
    if (!fromAcc.isAffectable || !toAcc.isAffectable) {
      throw new Error('Ambas cuentas deben ser afectables para reclasificar.');
    }
    const pFrom = Math.max(1, payload.periodFrom ?? 1);
    const pTo = Math.min(13, payload.periodTo ?? 13);

    const matchingPolizas = s.polizas.filter(
      (pol) =>
        pol.companyId === payload.companyId &&
        pol.ejercicio === payload.ejercicio &&
        pol.periodo >= pFrom &&
        pol.periodo <= pTo &&
        pol.movements.some((m) => m.accountId === fromAcc.id)
    );

    const checkedPeriods = new Set<number>();
    for (const pol of matchingPolizas) {
      if (!checkedPeriods.has(pol.periodo)) {
        checkedPeriods.add(pol.periodo);
        assertDemoPeriodOpen(payload.companyId, payload.ejercicio, pol.periodo);
      }
    }

    let updatedMovementsCount = 0;
    const affectedPolizas = new Set<string>();
    for (const pol of matchingPolizas) {
      for (const m of pol.movements) {
        if (m.accountId === fromAcc.id) {
          m.accountId = toAcc.id;
          m.accountCode = toAcc.code;
          m.accountName = toAcc.name;
          updatedMovementsCount += 1;
          affectedPolizas.add(pol.id);
        }
      }
    }
    return { updatedMovementsCount, affectedPolizasCount: affectedPolizas.size };
  },

  ...guestDemoPolizas,
  async getCfdis(companyId: string, opts?: GetCfdisOptions): Promise<CfdiDocument[]> {
    const list = structuredClone(getGuestDemoState().cfdis.filter((c) => c.companyId === companyId));
    if (!opts?.ejercicio && !opts?.periodo) return list;
    return list.filter((c) => {
      const effectiveDate =
        (c.tipoComprobante === 'P' || c.tipoComprobante === 'N') && c.fechaPago
          ? c.fechaPago
          : c.fecha;
      const parsed = parseCalendarDate(effectiveDate);
      if (opts.ejercicio && parsed.year !== opts.ejercicio) return false;
      if (opts.periodo && parsed.month !== opts.periodo) return false;
      return true;
    });
  },

  async batchUploadCfdiXmls(companyId: string, xmlStrings: string[]) {
    const s = getGuestDemoState();
    const comp = requireDemoCompany(companyId, s);
    const uploaded: CfdiDocument[] = [];
    for (const xml of xmlStrings) {
      const p = parseCfdiXmlString(xml);
      if (s.cfdis.some((c) => c.companyId === companyId && c.uuid === p.uuid)) continue;
    const doc: CfdiDocument = {
        id: `cfdi_${crypto.randomUUID().slice(0, 10)}`, companyId, uuid: p.uuid, fecha: p.fecha,
        fechaPago: p.fechaPago ?? null, tipoComprobante: p.tipoComprobante,
        direction: p.emisorRfc.toUpperCase() === comp.rfc.toUpperCase() ? 'EMITIDO' : 'RECIBIDO',
        serie: p.serie, folio: p.folio, emisorRfc: p.emisorRfc, emisorNombre: p.emisorNombre,
        receptorRfc: p.receptorRfc, receptorNombre: p.receptorNombre, conceptoPrincipal: p.conceptoPrincipal,
        claveProdServ: p.claveProdServ, moneda: p.moneda, tipoCambio: p.tipoCambio, subtotal: p.subtotal,
        descuento: p.descuento, ivaTrasladado: p.ivaTrasladado, isrRetenido: p.isrRetenido,
        ivaRetenido: p.ivaRetenido, total: p.total, metodoPago: p.metodoPago, formaPago: p.formaPago,
        usoCfdi: p.usoCfdi, uuidRelacionado: p.uuidRelacionado, statusSat: 'VIGENTE',
        polizaId: null, polizaFolio: null, xmlRaw: xml,
        taxBreakdown: p.taxBreakdown ?? null, relatedDocs: p.relatedDocs ?? null
      };
      s.cfdis.unshift(doc);
      uploaded.push(doc);
    }
    return { uploadedCount: uploaded.length, skippedDuplicates: xmlStrings.length - uploaded.length, uploaded };
  },

  async autoPolizaFromCfdi(
    cfdiId: string,
    options?: AutoPolizaOptionsPayload
  ): Promise<Poliza> {
    const s = getGuestDemoState();
    const cfdi = s.cfdis.find((c) => c.id === cfdiId);
    if (!cfdi) throw new Error('CFDI no encontrado');
    const prepared = prepareDemoCfdiAutoPoliza(s, cfdi, options);
    const segId = options?.businessSegmentId ?? null;
    return this.createPoliza({
      companyId: cfdi.companyId,
      tipo: prepared.plan.polizaType,
      fecha: prepared.accountingDate,
      ejercicio: prepared.year,
      periodo: prepared.period,
      concepto: prepared.plan.polizaConcept,
      cfdiUuid: cfdi.uuid,
      origin: 'ADD_AUTO',
      movements: prepared.plan.movements.map((m) => ({ ...m, ...(segId ? { businessSegmentId: segId } : {}) }))
    });
  },

  async batchAutoPolizaFromCfdis(
    cfdiIdsRaw: string[],
    options?: AutoPolizaOptionsPayload,
    onProgress?: (current: number, total: number) => void
  ): Promise<{
    createdPolizas: Poliza[];
    count: number;
    failedCount: number;
    errors: Array<{ cfdiId: string; error: string }>;
  }> {
    const cfdiIds = Array.from(new Set(cfdiIdsRaw.filter(Boolean)));
    const groupingMode = normalizeDemoBatchGroupingMode(options?.groupingMode);
    const createdPolizas: Poliza[] = [];
    const errors: Array<{ cfdiId: string; error: string }> = [];

    if (groupingMode === 'PER_CFDI') {
      for (let i = 0; i < cfdiIds.length; i += 1) {
        const id = cfdiIds[i]!;
        try {
          createdPolizas.push(await this.autoPolizaFromCfdi(id, options));
        } catch (err) {
          errors.push({ cfdiId: id, error: err instanceof Error ? err.message : String(err) });
        }
        onProgress?.(i + 1, cfdiIds.length);
      }
      return { createdPolizas, count: createdPolizas.length, failedCount: errors.length, errors };
    }

    return runDemoConcentratedBatchAutoPoliza({
      s: getGuestDemoState(),
      cfdiIds,
      groupingMode,
      options,
      createPoliza: (payload) => this.createPoliza(payload),
      onProgress
    });
  }
};
