import {
  fromCents,
  toCents,
  validateDoubleEntryMovements
} from '../../shared/accounting-engine';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { parseCalendarDate, resolvePolizaYearPeriod } from '../../shared/date-utils';
import type { CfdiDocument, Poliza } from '../../shared/types';
import type {
  AutoPolizaOptionsPayload,
  CreatePolizaPayload,
  GetCfdisOptions,
  UpdatePolizaPayload
} from '../data-client.types';
import {
  normalizeDemoBatchGroupingMode,
  prepareDemoCfdiAutoPoliza,
  runDemoConcentratedBatchAutoPoliza
} from './guest-demo-polizas-batch.helper';
import { assertNewDemoOperation, nextDemoFolio, syncDemoPolizaLinks } from './guest-demo-poliza-links';
import { assertDemoPeriodOpen, getGuestDemoState } from './guest-demo-store';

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

  async createPoliza(payload: CreatePolizaPayload): Promise<Poliza> {
    const s = getGuestDemoState();
    const resolved = resolvePolizaYearPeriod(payload.fecha, payload.periodo, payload.ejercicio);
    const year = resolved.ejercicio;
    const period = resolved.periodo;
    assertDemoPeriodOpen(payload.companyId, year, period);

    const accMap = new Map(s.accounts.filter((a) => a.companyId === payload.companyId).map((a) => [a.id, a]));
    validateDoubleEntryMovements(payload.movements, accMap);
    assertNewDemoOperation(s.polizas, payload);
    const folio = nextDemoFolio(s.polizas, payload.companyId, payload.tipo, year, period);
    const polId = payload.id || `pol_${crypto.randomUUID().slice(0, 10)}`;
    const totC = fromCents(payload.movements.reduce((acc, m) => acc + toCents(m.cargo), 0));
    const totA = fromCents(payload.movements.reduce((acc, m) => acc + toCents(m.abono), 0));
    const pol: Poliza = {
      id: polId,
      companyId: payload.companyId,
      tipo: payload.tipo,
      folio,
      fecha: payload.fecha,
      ejercicio: year,
      periodo: period,
      concepto: payload.concepto,
      cfdiUuid: payload.cfdiUuid || null,
      cfdiUuids: payload.cfdiUuids,
      origin: payload.origin || 'MANUAL',
      reversedPolizaId: payload.reversedPolizaId ?? null,
      systemJobKey: payload.systemJobKey ?? null,
      totalCargos: totC,
      totalAbonos: totA,
      isBalanced: toCents(totC) === toCents(totA),
      reviewStatus: payload.reviewStatus ?? 'APROBADA',
      createdAt: new Date().toISOString(),
      movements: payload.movements.map((m, i) => {
        const acc = accMap.get(m.accountId);
        return {
          ...m, id: `mov_${polId}_${i + 1}`, polizaId: polId,
          accountCode: m.accountCode || acc?.code || '', accountName: m.accountName || acc?.name || '',
          referencia: m.referencia || '', concepto: m.concepto || payload.concepto,
          cargo: Number(m.cargo || 0), abono: Number(m.abono || 0),
          cfdiUuid: m.cfdiUuid ?? payload.cfdiUuid ?? null, businessSegmentId: m.businessSegmentId ?? null
        };
      })
    };
    s.polizas.unshift(pol);
    syncDemoPolizaLinks(s, pol);
    return pol;
  },

  async updatePoliza(polizaId: string, payload: Partial<UpdatePolizaPayload>): Promise<{ updated: boolean }> {
    const s = getGuestDemoState();
    const pol = s.polizas.find((p) => p.id === polizaId);
    if (!pol) throw new Error('Póliza no encontrada');
    if (payload.actorRole === 'AUXILIAR' && (pol.reviewStatus ?? 'APROBADA') === 'APROBADA') {
      throw new Error('POLIZA_APPROVED_LOCKED: Una póliza APROBADA no puede ser editada por un Auxiliar.');
    }
    assertDemoPeriodOpen(pol.companyId, pol.ejercicio, pol.periodo);

    const nextFecha = payload.fecha ?? pol.fecha;
    const resolved = resolvePolizaYearPeriod(
      nextFecha,
      payload.periodo !== undefined ? payload.periodo : pol.periodo,
      pol.ejercicio,
      pol.periodo
    );
    const nextYear = payload.ejercicio ?? resolved.ejercicio;
    const nextPeriod = resolved.periodo;
    if (nextYear !== pol.ejercicio || nextPeriod !== pol.periodo) {
      assertDemoPeriodOpen(pol.companyId, nextYear, nextPeriod);
    }

    const accMap = new Map(
      s.accounts.filter((a) => a.companyId === pol.companyId).map((a) => [a.id, a])
    );
    const rawMovements = payload.movements ?? pol.movements;
    validateDoubleEntryMovements(rawMovements, accMap);

    const nextTipo = payload.tipo ?? pol.tipo;
    const nextConcepto = payload.concepto ?? pol.concepto;
    const nextCfdiUuid = payload.cfdiUuid !== undefined ? (payload.cfdiUuid || null) : pol.cfdiUuid;
    const nextMovements = rawMovements.map((m, i) => {
      const acc = accMap.get(m.accountId);
      const previous = 'id' in m ? pol.movements.find(row => row.id === m.id) : pol.movements[i];
      return {
        ...m,
        businessSegmentId: m.businessSegmentId === undefined && previous?.accountId === m.accountId
          ? previous.businessSegmentId ?? null : m.businessSegmentId ?? null,
        id: 'id' in m && typeof m.id === 'string' && m.id ? m.id : `mov_${pol.id}_${i + 1}`,
        polizaId: pol.id,
        accountId: m.accountId,
        accountCode: m.accountCode || acc?.code || '',
        accountName: m.accountName || acc?.name || '',
        referencia: m.referencia || '',
        concepto: m.concepto || nextConcepto,
        cargo: Number(m.cargo || 0),
        abono: Number(m.abono || 0),
        cfdiUuid: m.cfdiUuid ?? nextCfdiUuid ?? null
      };
    });

    const totC = fromCents(nextMovements.reduce((acc, m) => acc + toCents(m.cargo), 0));
    const totA = fromCents(nextMovements.reduce((acc, m) => acc + toCents(m.abono), 0));
    if (nextTipo !== pol.tipo || nextYear !== pol.ejercicio || nextPeriod !== pol.periodo) {
      pol.folio = nextDemoFolio(s.polizas, pol.companyId, nextTipo, nextYear, nextPeriod);
    }
    pol.tipo = nextTipo;
    pol.fecha = resolved.isoDate;
    pol.ejercicio = nextYear;
    pol.periodo = nextPeriod;
    pol.concepto = nextConcepto;
    pol.cfdiUuid = nextCfdiUuid;
    if (payload.cfdiUuids !== undefined || payload.cfdiUuid !== undefined) {
      pol.cfdiUuids = payload.cfdiUuids ?? [];
    }
    pol.movements = nextMovements;
    pol.totalCargos = totC;
    pol.totalAbonos = totA;
    pol.isBalanced = toCents(totC) === toCents(totA);

    syncDemoPolizaLinks(s, pol);
    return { updated: true };
  },

  async deletePoliza(polizaId: string, opts?: { actorRole?: string | null }): Promise<{ deleted: boolean }> {
    const s = getGuestDemoState();
    const target = s.polizas.find((p) => p.id === polizaId);
    if (target) {
      if (opts?.actorRole === 'AUXILIAR' && (target.reviewStatus ?? 'APROBADA') === 'APROBADA') {
        throw new Error('POLIZA_APPROVED_LOCKED: Una póliza APROBADA no puede ser eliminada por un Auxiliar.');
      }
      assertDemoPeriodOpen(target.companyId, target.ejercicio, target.periodo);
    }
    s.polizas = s.polizas.filter((p) => p.id !== polizaId);
    if (target) syncDemoPolizaLinks(s, target, true);
    return { deleted: true };
  },

  async transitionPolizaReviewStatus(companyId: string, polizaId: string, reviewStatus: 'BORRADOR' | 'REVISADA' | 'APROBADA') {
    const pol = getGuestDemoState().polizas.find((p) => p.id === polizaId && p.companyId === companyId);
    if (!pol) throw new Error('Póliza no encontrada.');
    assertDemoPeriodOpen(pol.companyId, pol.ejercicio, pol.periodo);
    pol.reviewStatus = reviewStatus;
    if (reviewStatus === 'REVISADA') pol.reviewedAt = new Date().toISOString();
    else if (reviewStatus === 'APROBADA') pol.approvedAt = new Date().toISOString();
    return { id: pol.id, companyId: pol.companyId, reviewStatus };
  },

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
    const comp = s.companies.find((c) => c.id === companyId) ?? s.companies[0];
    if (!comp) throw new Error('Empresa demo no encontrada');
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
