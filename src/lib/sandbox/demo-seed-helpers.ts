import { buildAutoPolizaPlan, fromCents, toCents } from '../../shared/accounting-engine';
import { getSeedAccountsForPreset } from '../../shared/catalogs/base-accounts.seed';
import { buildCfdi40Xml, parseCfdiXmlString } from '../../shared/cfdi-xml';
import { parseCalendarDate } from '../../shared/date-utils';
import type { Account, BankStatementLine, CfdiDocument, Poliza } from '../../shared/types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';

export function pad2(n: number): string {
  return String(Math.min(12, Math.max(1, n))).padStart(2, '0');
}

export function buildDemoAccounts(
  companyId: string,
  preset: 'SAT_STANDARD' | 'RESICO_SIMPLIFIED',
  idPrefix: string
): Account[] {
  return getSeedAccountsForPreset(preset).map((tpl, idx) => ({
    id: `${idPrefix}_${idx + 1}`,
    companyId,
    code: tpl.code,
    name: tpl.name,
    parentCode: tpl.parentCode ?? null,
    type: tpl.type,
    nature: tpl.nature,
    level: tpl.level,
    isAffectable: tpl.isAffectable,
    satGroupCode: tpl.satGroupCode,
    currency: 'MXN',
    initialBalance: 0
  }));
}

export function makeDemoUuid(
  prefixHex: string,
  year: number,
  month: number,
  seq: number,
  suffixHex: string
): string {
  const y = String(year).replace(/[^0-9]/g, '0').padStart(4, '0').slice(0, 4);
  const m = pad2(month);
  const s = String(seq).padStart(4, '0').slice(-4);
  const tail = suffixHex.replace(/[^0-9A-Fa-f]/g, 'A').toUpperCase().padEnd(4, '0').slice(0, 4);
  return `${prefixHex}-${y}-4${m}5-9A11-${tail}0000${s}`;
}

export function parseDemoCfdi(
  xml: string,
  id: string,
  companyId: string,
  companyRfc: string
): CfdiDocument {
  const parsed = parseCfdiXmlString(xml);
  const dir: 'EMITIDO' | 'RECIBIDO' =
    parsed.emisorRfc.toUpperCase() === companyRfc.toUpperCase() ? 'EMITIDO' : 'RECIBIDO';
  return {
    id,
    companyId,
    uuid: parsed.uuid,
    fecha: parsed.fecha,
    tipoComprobante: parsed.tipoComprobante,
    direction: dir,
    serie: parsed.serie,
    folio: parsed.folio,
    emisorRfc: parsed.emisorRfc,
    emisorNombre: parsed.emisorNombre,
    receptorRfc: parsed.receptorRfc,
    receptorNombre: parsed.receptorNombre,
    conceptoPrincipal: parsed.conceptoPrincipal,
    claveProdServ: parsed.claveProdServ,
    moneda: parsed.moneda,
    tipoCambio: parsed.tipoCambio,
    subtotal: parsed.subtotal,
    descuento: parsed.descuento,
    ivaTrasladado: parsed.ivaTrasladado,
    isrRetenido: parsed.isrRetenido,
    ivaRetenido: parsed.ivaRetenido,
    total: parsed.total,
    metodoPago: parsed.metodoPago,
    formaPago: parsed.formaPago,
    usoCfdi: parsed.usoCfdi,
    uuidRelacionado: parsed.uuidRelacionado,
    statusSat: 'VIGENTE',
    polizaId: null,
    polizaFolio: null,
    xmlRaw: xml,
    taxBreakdown: parsed.taxBreakdown ?? null,
    relatedDocs: parsed.relatedDocs ?? null
  };
}

export function autoPostDemoCfdi(
  cfdi: CfdiDocument,
  accounts: Account[],
  polizas: Poliza[],
  createdAt: string
): void {
  const accountsWithBal = accounts.map((a) => ({
    ...a,
    initialBalanceComputed: a.initialBalance,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: a.initialBalance
  }));
  const plan = buildAutoPolizaPlan(cfdi, accountsWithBal);
  const { year: pYear, month: pPeriod } = parseCalendarDate(cfdi.fecha);
  const polId = `pol_${cfdi.id}`;
  const folio = polizas.filter((p) => p.tipo === plan.polizaType).length + 1;
  const totC = fromCents(plan.movements.reduce((s, m) => s + toCents(m.cargo), 0));
  const totA = fromCents(plan.movements.reduce((s, m) => s + toCents(m.abono), 0));
  polizas.push({
    id: polId,
    companyId: cfdi.companyId,
    tipo: plan.polizaType,
    folio,
    fecha: cfdi.fecha,
    ejercicio: pYear,
    periodo: pPeriod,
    concepto: plan.polizaConcept,
    cfdiUuid: cfdi.uuid,
    cfdiUuids: [cfdi.uuid],
    origin: 'ADD_AUTO',
    totalCargos: totC,
    totalAbonos: totA,
    isBalanced: Math.abs(totC - totA) < 0.01,
    createdAt,
    movements: plan.movements.map((m, i) => ({
      id: `mov_${polId}_${i + 1}`,
      polizaId: polId,
      accountId: m.accountId,
      accountCode: m.accountCode,
      accountName: m.accountName,
      referencia: m.referencia || '',
      concepto: m.concepto,
      cargo: m.cargo,
      abono: m.abono,
      cfdiUuid: cfdi.uuid
    }))
  });
  cfdi.polizaId = polId;
  cfdi.polizaFolio = `${plan.polizaType.slice(0, 3)}-${folio}`;
}

export function createOpeningPoliza(
  companyId: string,
  accounts: Account[],
  year: number,
  amount: number,
  bankLabel: string,
  createdAt: string,
  polizaId: string
): Poliza | null {
  const bankAcc = accounts.find((a) => a.code === '102-01-001');
  const capAcc = accounts.find((a) => a.code === '301-01-001');
  if (!bankAcc || !capAcc) return null;
  return {
    id: polizaId,
    companyId,
    tipo: 'DIARIO',
    folio: 1,
    fecha: `${year}-01-01`,
    ejercicio: year,
    periodo: 1,
    concepto: `Póliza de Apertura — Saldo Inicial ${bankLabel}`,
    cfdiUuid: null,
    origin: 'MANUAL',
    totalCargos: amount,
    totalAbonos: amount,
    isBalanced: true,
    createdAt,
    movements: [
      {
        id: `mov_${polizaId}_1`,
        polizaId,
        accountId: bankAcc.id,
        accountCode: bankAcc.code,
        accountName: bankAcc.name,
        referencia: 'APERTURA',
        concepto: `Saldo inicial ${bankLabel}`,
        cargo: amount,
        abono: 0,
        cfdiUuid: null
      },
      {
        id: `mov_${polizaId}_2`,
        polizaId,
        accountId: capAcc.id,
        accountCode: capAcc.code,
        accountName: capAcc.name,
        referencia: 'APERTURA',
        concepto: 'Aportación capital apertura',
        cargo: 0,
        abono: amount,
        cfdiUuid: null
      }
    ]
  };
}

export function buildStandardCfdi(params: {
  uuid: string;
  fecha: string;
  tipo: 'I' | 'E';
  serie: string;
  folio: string;
  emisorRfc: string;
  emisorNombre: string;
  receptorRfc: string;
  receptorNombre: string;
  concepto: string;
  claveProdServ: string;
  subtotal: number;
  ivaRate?: number;
  isrRetRate?: number;
  ivaRetRate?: number;
  metodoPago?: 'PUE' | 'PPD';
  formaPago?: string;
  usoCfdi?: string;
}): string {
  const ivaRate = params.ivaRate ?? 0.16;
  const iva = Number((params.subtotal * ivaRate).toFixed(2));
  const isrRet = params.isrRetRate ? Number((params.subtotal * params.isrRetRate).toFixed(2)) : 0;
  const ivaRet = params.ivaRetRate ? Number((params.subtotal * params.ivaRetRate).toFixed(2)) : 0;
  const total = Number((params.subtotal + iva - isrRet - ivaRet).toFixed(2));
  return buildCfdi40Xml({
    uuid: params.uuid,
    fecha: params.fecha,
    tipoComprobante: params.tipo,
    serie: params.serie,
    folio: params.folio,
    emisorRfc: params.emisorRfc,
    emisorNombre: params.emisorNombre,
    receptorRfc: params.receptorRfc,
    receptorNombre: params.receptorNombre,
    conceptoPrincipal: params.concepto,
    claveProdServ: params.claveProdServ,
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: params.subtotal,
    descuento: 0,
    ivaTrasladado: iva,
    isrRetenido: isrRet,
    ivaRetenido: ivaRet,
    total,
    metodoPago: params.metodoPago ?? 'PUE',
    formaPago: params.formaPago ?? '03',
    usoCfdi: params.usoCfdi ?? 'G03',
    uuidRelacionado: null
  });
}

export function buildNomina12Xml(params: {
  uuid: string;
  fecha: string;
  serie: string;
  folio: string;
  emisorRfc: string;
  emisorNombre: string;
  receptorRfc: string;
  receptorNombre: string;
  gravado: number;
  exento: number;
  isrRetenido: number;
  imssRetenido?: number;
  concepto?: string;
}): string {
  const totalPerc = Number((params.gravado + params.exento).toFixed(2));
  const imss = Number((params.imssRetenido ?? 0).toFixed(2));
  const totalDed = Number((params.isrRetenido + imss).toFixed(2));
  const total = Number((totalPerc - totalDed).toFixed(2));
  return `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:nomina12="http://www.sat.gob.mx/nomina12" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Serie="${params.serie}" Folio="${params.folio}" Fecha="${params.fecha}T12:00:00" FormaPago="99" SubTotal="${totalPerc.toFixed(2)}" Descuento="${totalDed.toFixed(2)}" Moneda="MXN" Total="${total.toFixed(2)}" TipoDeComprobante="N" MetodoPago="PUE" LugarExpedicion="64000">
  <cfdi:Emisor Rfc="${params.emisorRfc}" Nombre="${params.emisorNombre}" RegimenFiscal="601" />
  <cfdi:Receptor Rfc="${params.receptorRfc}" Nombre="${params.receptorNombre}" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="605" UsoCFDI="CN01" />
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111505" Cantidad="1" ClaveUnidad="ACT" Descripcion="${params.concepto || 'Pago de nómina'}" ValorUnitario="${totalPerc.toFixed(2)}" Importe="${totalPerc.toFixed(2)}" Descuento="${totalDed.toFixed(2)}" /></cfdi:Conceptos>
  <cfdi:Complemento>
    <nomina12:Nomina Version="1.2" TipoNomina="O" FechaPago="${params.fecha}" FechaInicialPago="${params.fecha}" FechaFinalPago="${params.fecha}" NumDiasPagados="15" TotalPercepciones="${totalPerc.toFixed(2)}" TotalDeducciones="${totalDed.toFixed(2)}">
      <nomina12:Percepciones TotalSueldos="${totalPerc.toFixed(2)}" TotalGravado="${params.gravado.toFixed(2)}" TotalExento="${params.exento.toFixed(2)}" />
      <nomina12:Deducciones TotalOtrasDeducciones="${imss.toFixed(2)}" TotalImpuestosRetenidos="${params.isrRetenido.toFixed(2)}">
        <nomina12:Deduccion TipoDeduccion="002" Clave="002" Concepto="ISR" Importe="${params.isrRetenido.toFixed(2)}" />
      </nomina12:Deducciones>
    </nomina12:Nomina>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="${params.uuid}" FechaTimbrado="${params.fecha}T12:05:00" />
  </cfdi:Complemento>
</cfdi:Comprobante>`;
}

export function buildBankPairForPoliza(
  companyId: string,
  poliza: Poliza | undefined,
  bankAccId: string,
  lineId: string
): { line: BankStatementLine; match: BankN1MatchRecord } | null {
  if (!poliza) return null;
  const bankMov = poliza.movements.find((m) => m.accountCode.startsWith('102-'));
  if (!bankMov) return null;
  const matchedPolizaFolio = `${poliza.tipo.slice(0, 3)}-${poliza.folio}`;
  const line: BankStatementLine = {
    id: lineId,
    companyId,
    accountId: bankAccId,
    fecha: poliza.fecha,
    ejercicio: poliza.ejercicio,
    periodo: poliza.periodo,
    referencia: `SPEI-${poliza.folio}`,
    descripcion: poliza.concepto.slice(0, 68),
    cargoBanco: bankMov.abono,
    abonoBanco: bankMov.cargo,
    matchedMovementId: bankMov.id,
    matchedPolizaFolio
  };
  const match: BankN1MatchRecord = {
    id: `bmat_${lineId}`,
    companyId,
    bankLineId: line.id,
    movementId: bankMov.id,
    polizaId: poliza.id,
    matchedAmount: Math.max(bankMov.cargo, bankMov.abono),
    createdAt: poliza.createdAt
  };
  return { line, match };
}
