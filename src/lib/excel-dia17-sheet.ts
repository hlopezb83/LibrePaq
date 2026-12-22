import type { SheetData } from 'write-excel-file/browser';
import { formatBalanceCutoffLabel, sanitizeSpreadsheetText } from '../shared/date-utils';
import { roundArt20Cff } from '../shared/engine/sat-dyp-formatter';
import type { Company, FiscalWorkpaperResponse } from '../shared/types';
import { buildSignatureFooterRows } from './excel-deliverable-sheets';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';

const dStr = (val: string | null | undefined, bold = false) => ({
  type: String,
  value: sanitizeSpreadsheetText(val ?? ''),
  fontWeight: bold ? ('bold' as const) : undefined
});

const dNum = (value: number, bold = false, format = '$#,##0.00') => ({
  type: Number,
  value,
  format,
  fontWeight: bold ? ('bold' as const) : undefined
});

const negVal = (value: number | null | undefined): number => {
  const n = value ?? 0;
  return n === 0 ? 0 : -Math.abs(n);
};

export function buildDia17SheetData(
  fiscalData: FiscalWorkpaperResponse | null | undefined,
  company: Company,
  year: number,
  period: number,
  mesLabel: string,
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  const isr = fiscalData?.isrProvisional;
  const iva = fiscalData?.ivaDefinitivo;
  const cap = fiscalData?.resumenLineaCapturaSat;
  const isPf = company.rfc.trim().length === 13;
  const isResico = Boolean(isr?.esResico);
  const isResicoPf = isResico && isPf;
  const isResicoPm = isResico && !isPf;
  const isPfGeneral = isPf && !isResico;
  const cutoff = formatBalanceCutoffLabel(year, period, mesLabel);
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';

  const rows: SheetData = [
    [dStr(`${firmHeader} — PAPEL DE TRABAJO IMPUESTOS FEDERALES (DÍA 17 SAT)`, true)],
    [dStr(`${company.name} | RFC: ${company.rfc} | ${cutoff}`, true)],
    [dStr(`Régimen Fiscal: ${company.regimenFiscal} | Cifras en MXN`)],
    [],
    [
      { value: 'Concepto Fiscal SAT', fontWeight: 'bold' },
      { value: 'Fundamento Legal / Base', fontWeight: 'bold' },
      { value: 'Importe Determinado MXN', fontWeight: 'bold', align: 'right' }
    ],
    [dStr('Ingresos Cobrados / Nominales Periodo'), dStr(isResico ? 'RESICO Flujo' : isPfGeneral ? 'Art. 106 LISR' : 'Art. 14 / 16 LISR'), dNum(isr?.ingresosPeriodo ?? 0)]
  ];

  if (!isResicoPf) {
    rows.push([dStr('Ingresos Acumulables del Ejercicio'), dStr('Acumulado Anual'), dNum(isr?.ingresosAcumuladosEjercicio ?? 0)]);
  }
  if (isResicoPm || isPfGeneral) {
    rows.push(
      [dStr('(-) Deducciones Autorizadas del Mes'), dStr('Flujo de Efectivo'), dNum(negVal(isr?.deduccionesAutorizadasPeriodo))],
      [dStr('(-) Deducciones Acumuladas del Ejercicio'), dStr('Acumulado Anual'), dNum(negVal(isr?.deduccionesAcumuladasEjercicio ?? isr?.deduccionesAutorizadasPeriodo))]
    );
  } else if (!isResicoPf) {
    rows.push([dStr('Coeficiente de Utilidad Aplicado'), dStr('Art. 14 Fracc. I LISR'), dNum(isr?.coeficienteUtilidadAplicado ?? 0, false, '0.0000')]);
  }
  if (!isResicoPf) {
    if ((isr?.ptuPagadaAplicada ?? 0) > 0) {
      rows.push([dStr('(-) PTU Pagada Deducible'), dStr('Art. 14 / 106 LISR'), dNum(negVal(isr?.ptuPagadaAplicada))]);
    }
    rows.push(
      [dStr('(=) Utilidad Fiscal Estimada'), dStr('Resultado Fiscal Acumulado'), dNum(isr?.utilidadFiscalEstimada ?? 0)],
      [dStr('(-) Pérdidas Fiscales Aplicadas'), dStr('Art. 57 LISR'), dNum(negVal(isr?.perdidasFiscalesAplicadas))]
    );
  }

  const isrRetBancos = isr?.isrRetenidoBancos ?? 0;
  const isrRetRows: SheetData = isrRetBancos > 0
    ? [
        [dStr('(-) ISR Retenido por Terceros'), dStr('Art. 14 / 106 / 113-E LISR'), dNum(negVal(Math.max(0, (isr?.isrRetenidoPeriodo ?? 0) - isrRetBancos)))],
        [dStr('(-) ISR Retenido por Bancos (Art. 54 LISR)'), dStr('Art. 54 LISR'), dNum(negVal(isrRetBancos))]
      ]
    : [[dStr('(-) ISR Retenido Acreditable'), dStr('Art. 14 / 106 / 113-E LISR'), dNum(negVal(isr?.isrRetenidoPeriodo))]];

  const isrSat = roundArt20Cff(cap?.isrProvisionalAPagar ?? isr?.isrNetoAPagar ?? 0);
  const ivaSat = roundArt20Cff(cap?.ivaDefinitivoAPagar ?? iva?.ivaNetoAPagar ?? 0);
  const retDesglose = fiscalData?.retencionesDesglose ?? [];
  const retIsrItems = retDesglose.filter((r) => r.tipo === 'ISR');
  const retIvaItems = retDesglose.filter((r) => r.tipo === 'IVA');
  const retIsrSat = retIsrItems.length > 0
    ? retIsrItems.reduce((s, r) => s + roundArt20Cff(r.amount), 0)
    : roundArt20Cff(cap?.retencionesIsrPorEnterar ?? 0);
  const retIvaSat = retIvaItems.length > 0
    ? retIvaItems.reduce((s, r) => s + roundArt20Cff(r.amount), 0)
    : roundArt20Cff(cap?.retencionesIvaPorEnterar ?? 0);
  const totalDia17Sat = isrSat + ivaSat + retIsrSat + retIvaSat;

  rows.push(
    [dStr('(=) Base Gravable ISR'), dStr(isResicoPf ? 'Art. 113-E LISR (Mensual)' : isPfGeneral ? 'Tarifa Art. 106 LISR' : 'Base Gravable ISR'), dNum(isr?.baseGravableIsr ?? 0)],
    [dStr('ISR Causado'), dStr(`Tasa Efectiva ${(isr?.tasaIsrPct ?? 30).toFixed(2)}%`), dNum(isr?.isrCausado ?? 0)],
    ...(!isResicoPf ? [[dStr('(-) Pagos Provisionales Previos'), dStr('Acreditamiento'), dNum(negVal(isr?.pagosProvisionalesPrevios))] as SheetData[number]] : []),
    ...isrRetRows,
    [dStr('(=) ISR Neto a Pagar Periodo', true), dStr('Línea de Captura Día 17'), dNum(isrSat, true)],
    [dStr('IVA Trasladado Cobrado'), dStr('Art. 1 / 1-B LIVA'), dNum(iva?.ivaTrasladadoCobrado ?? 0)],
    [dStr('(-) IVA Acreditable Pagado'), dStr('Art. 4 / 5 LIVA'), dNum(negVal(iva?.ivaAcreditablePagado))],
    ...((iva?.ivaRetenidoEnteradoMesAnterior ?? 0) > 0
      ? [[dStr('  Incluye IVA retenido con aplicación aprobada (Art. 5-IV LIVA)'), dStr('Art. 5-IV LIVA'), dNum(iva?.ivaRetenidoEnteradoMesAnterior ?? 0)] as SheetData[number]]
      : []),
    ...(iva?.ivaBrutoPorRevisar ?? []).map(r => [dStr('REVISAR 118/216 · póliza '+r.folio), dStr(r.uuid), dNum(r.amount)] as SheetData[number]),
    [dStr('(-) IVA Retenido Acreditable (por Clientes)'), dStr('Art. 1-A / 5 LIVA'), dNum(negVal(iva?.ivaRetenidoAcreditable))],
    [dStr('(-) Saldo a Favor IVA Previo'), dStr('Art. 6 LIVA'), dNum(negVal(iva?.saldoFavorIvaAcreditable))],
    [dStr('(=) IVA Neto a Pagar', true), dStr('Liquidación Mensual LIVA'), dNum(ivaSat, true)],
    [dStr('Retenciones de ISR por Enterar'), dStr('Art. 96 / 106 / 113-J LISR'), dNum(retIsrSat)],
    [dStr('Retenciones de IVA por Enterar'), dStr('Art. 1-A LIVA'), dNum(retIvaSat)],
    [dStr('TOTAL ESTIMADO LÍNEA CAPTURA', true), dStr('SAT Día 17 Oficial', true), dNum(totalDia17Sat, true)],
    ...buildSignatureFooterRows(branding)
  );
  return rows;
}
