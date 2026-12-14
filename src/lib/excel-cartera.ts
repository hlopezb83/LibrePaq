import type { SheetData } from 'write-excel-file/browser';
import { formatBalanceCutoffLabel } from '../shared/date-utils';
import { fromCents, toCents } from '../shared/engine/invariants-and-math';
import type { Company, CxcCxpAgingResponse, CxcCxpDocumentRow } from '../shared/types';
import { buildSignatureFooterRows, xNum, xStr } from './excel-deliverable-sheets';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';

export interface TopCounterpartyAgingRow {
  rfc: string;
  nombre: string;
  docsCount: number;
  totalOriginalMxn: number;
  totalPagadoMxn: number;
  saldoInsolutoMxn: number;
  vencidoMas30Mxn: number;
  maxDaysPast: number;
}

export function buildTopCounterpartyAging(
  items: readonly CxcCxpDocumentRow[],
  limit = 10
): TopCounterpartyAgingRow[] {
  const byParty = new Map<
    string,
    {
      rfc: string;
      nombre: string;
      docsCount: number;
      origCents: number;
      paidCents: number;
      saldoCents: number;
      vencidoCents: number;
      maxDaysPast: number;
    }
  >();

  for (const item of items) {
    const key = `${(item.rfc || '').trim().toUpperCase()}::${(item.nombre || '').trim().toUpperCase()}`;
    const prev = byParty.get(key) ?? {
      rfc: item.rfc,
      nombre: item.nombre,
      docsCount: 0,
      origCents: 0,
      paidCents: 0,
      saldoCents: 0,
      vencidoCents: 0,
      maxDaysPast: 0
    };
    prev.docsCount += 1;
    prev.origCents += toCents(item.totalOriginalMxn);
    prev.paidCents += toCents(item.totalPagadoMxn);
    const saldoCents = toCents(item.saldoInsolutoMxn);
    prev.saldoCents += saldoCents;
    if (item.daysPast > 30) prev.vencidoCents += saldoCents;
    if (item.daysPast > prev.maxDaysPast) prev.maxDaysPast = item.daysPast;
    byParty.set(key, prev);
  }

  return Array.from(byParty.values())
    .sort(
      (a, b) =>
        b.vencidoCents - a.vencidoCents ||
        b.maxDaysPast - a.maxDaysPast ||
        b.saldoCents - a.saldoCents
    )
    .slice(0, limit)
    .map((r) => ({
      rfc: r.rfc,
      nombre: r.nombre,
      docsCount: r.docsCount,
      totalOriginalMxn: fromCents(r.origCents),
      totalPagadoMxn: fromCents(r.paidCents),
      saldoInsolutoMxn: fromCents(r.saldoCents),
      vencidoMas30Mxn: fromCents(r.vencidoCents),
      maxDaysPast: r.maxDaysPast
    }));
}

export function buildAgingCxcCxpSheetData(
  aging: CxcCxpAgingResponse,
  company: Company,
  year: number,
  period: number,
  mesLabel: string,
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  const cutoff = formatBalanceCutoffLabel(year, period, mesLabel);
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';
  const topCxc = buildTopCounterpartyAging(aging.cxcItems, 15);
  const topCxp = buildTopCounterpartyAging(aging.cxpItems, 15);

  const rows: SheetData = [
    [xStr(`${firmHeader} — ANTIGÜEDAD DE SALDOS PPD (CxC / CxP) Y TOP VENCIDOS`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | ${cutoff} | Corte: ${aging.asOfDate}`, true)],
    [],
    [
      { value: 'Cartera', fontWeight: 'bold' },
      { value: '0–30 días', fontWeight: 'bold', align: 'right' },
      { value: '31–60 días', fontWeight: 'bold', align: 'right' },
      { value: '61–90 días', fontWeight: 'bold', align: 'right' },
      { value: '+90 días', fontWeight: 'bold', align: 'right' },
      { value: 'Saldo Total MXN', fontWeight: 'bold', align: 'right' }
    ],
    [xStr(`CxC Clientes (${aging.cxcItems.length} doctos)`, true), xNum(aging.cxcBuckets['0_30']), xNum(aging.cxcBuckets['31_60']), xNum(aging.cxcBuckets['61_90']), xNum(aging.cxcBuckets['90_PLUS']), xNum(aging.cxcTotal, true)],
    [xStr(`CxP Proveedores (${aging.cxpItems.length} doctos)`, true), xNum(aging.cxpBuckets['0_30']), xNum(aging.cxpBuckets['31_60']), xNum(aging.cxpBuckets['61_90']), xNum(aging.cxpBuckets['90_PLUS']), xNum(aging.cxpTotal, true)],
    [],
    [xStr('TOP CLIENTES POR SALDO / VENCIMIENTO (>30 DÍAS)', true)],
    [
      { value: 'RFC', fontWeight: 'bold' },
      { value: 'Cliente', fontWeight: 'bold' },
      { value: 'Doctos', fontWeight: 'bold', align: 'right' },
      { value: 'Máx. Días', fontWeight: 'bold', align: 'right' },
      { value: 'Vencido >30d MXN', fontWeight: 'bold', align: 'right' },
      { value: 'Saldo Total MXN', fontWeight: 'bold', align: 'right' }
    ],
    ...topCxc.map((c): SheetData[number] => [
      xStr(c.rfc), xStr(c.nombre), { type: Number, value: c.docsCount }, { type: Number, value: c.maxDaysPast }, xNum(c.vencidoMas30Mxn), xNum(c.saldoInsolutoMxn, true)
    ]),
    [],
    [xStr('TOP PROVEEDORES POR SALDO / VENCIMIENTO (>30 DÍAS)', true)],
    [
      { value: 'RFC', fontWeight: 'bold' },
      { value: 'Proveedor', fontWeight: 'bold' },
      { value: 'Doctos', fontWeight: 'bold', align: 'right' },
      { value: 'Máx. Días', fontWeight: 'bold', align: 'right' },
      { value: 'Vencido >30d MXN', fontWeight: 'bold', align: 'right' },
      { value: 'Saldo Total MXN', fontWeight: 'bold', align: 'right' }
    ],
    ...topCxp.map((p): SheetData[number] => [
      xStr(p.rfc), xStr(p.nombre), { type: Number, value: p.docsCount }, { type: Number, value: p.maxDaysPast }, xNum(p.vencidoMas30Mxn), xNum(p.saldoInsolutoMxn, true)
    ]),
    ...buildSignatureFooterRows(branding)
  ];
  return rows;
}

export function buildAgingCxcCxpCsvRows(
  aging: CxcCxpAgingResponse
): Array<Array<string | number>> {
  const topCxc = buildTopCounterpartyAging(aging.cxcItems, 20);
  const topCxp = buildTopCounterpartyAging(aging.cxpItems, 20);
  return [
    ['RESUMEN_CXC', '', `CxC Clientes (${aging.cxcItems.length})`, aging.cxcBuckets['0_30'], aging.cxcBuckets['31_60'], aging.cxcBuckets['61_90'], aging.cxcBuckets['90_PLUS'], aging.cxcTotal],
    ['RESUMEN_CXP', '', `CxP Proveedores (${aging.cxpItems.length})`, aging.cxpBuckets['0_30'], aging.cxpBuckets['31_60'], aging.cxpBuckets['61_90'], aging.cxpBuckets['90_PLUS'], aging.cxpTotal],
    ...topCxc.map((c) => ['TOP_CLIENTE_VENCIDO', c.rfc, c.nombre, c.docsCount, c.maxDaysPast, c.vencidoMas30Mxn, 0, c.saldoInsolutoMxn]),
    ...topCxp.map((p) => ['TOP_PROVEEDOR_VENCIDO', p.rfc, p.nombre, p.docsCount, p.maxDaysPast, p.vencidoMas30Mxn, 0, p.saldoInsolutoMxn])
  ];
}
