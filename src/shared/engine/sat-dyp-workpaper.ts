import type { FiscalWorkpaperResponse } from '../types';
import { calculateArt106PfIsr } from './art106-tax.engine';
import { toCents } from './invariants-and-math';
import { roundArt20Cff, fmtDypPesos, fmtExactMxn, computeSatDypRetencionesRounded } from './sat-dyp-rounding';

/**
 * Formatea la Cédula Fiscal Día 17 en texto plano estructurado para captura en SAT DyP
 * con redondeo oficial Art. 20 CFF (enteros en pesos).
 */
export function formatSatDypWorkpaperText(
  workpaper: FiscalWorkpaperResponse,
  year: number,
  period: number
): string {
  const isr = workpaper.isrProvisional;
  const iva = workpaper.ivaDefinitivo;
  const cap = workpaper.resumenLineaCapturaSat;

  const isPersonaFisica = workpaper.company.rfc.trim().length === 13;
  const isResico = isr.esResico;
  const isResicoPf = isResico && isPersonaFisica;
  const isResicoPm = isResico && !isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isResico;
  const dedAcum = isr.deduccionesAcumuladasEjercicio ?? isr.deduccionesAutorizadasPeriodo;

  const isrMethodLabel = isResicoPf
    ? 'RESICO Persona Física (Flujo)'
    : isResicoPm
      ? 'RESICO Persona Moral (Flujo)'
      : isPfGeneral
        ? 'Art. 106 LISR — Tarifa Progresiva'
        : `Art. 14 C.U. ${isr.coeficienteUtilidadAplicado.toFixed(4)}`;

  const isrLines: string[] = [
    `1. PAGO PROVISIONAL ISR (${isrMethodLabel}) [Pesos enteros Art. 20 CFF]:`,
    `- Ingresos Nominales del Mes: ${fmtDypPesos(isr.ingresosPeriodo)}`,
    ...(!isResicoPf ? [`- Ingresos Acumulados del Ejercicio: ${fmtDypPesos(isr.ingresosAcumuladosEjercicio)}`] : [])
  ];

  if (isResicoPm || isPfGeneral) {
    isrLines.push(
      `- Deducciones del Mes: -${fmtDypPesos(isr.deduccionesAutorizadasPeriodo)}`,
      `- Deducciones Acumuladas del Ejercicio: -${fmtDypPesos(dedAcum)}`
    );
    if ((isr.ptuPagadaAplicada ?? 0) > 0) {
      isrLines.push(`- PTU Pagada Deducible del Ejercicio: -${fmtDypPesos(isr.ptuPagadaAplicada ?? 0)}`);
    }
    isrLines.push(`- Utilidad Fiscal (Ingresos - Deducciones): ${fmtDypPesos(isr.utilidadFiscalEstimada)}`);
  } else if (!isResicoPf) {
    if ((isr.ptuPagadaAplicada ?? 0) > 0) {
      isrLines.push(`- PTU Pagada Deducible del Ejercicio: -${fmtDypPesos(isr.ptuPagadaAplicada ?? 0)}`);
    }
    isrLines.push(`- Utilidad Fiscal Estimada: ${fmtDypPesos(isr.utilidadFiscalEstimada)}`);
  }
  if (!isResicoPf) {
    isrLines.push(`- Pérdidas Fiscales de Ejercicios Anteriores Amortizadas: -${fmtDypPesos(isr.perdidasFiscalesAplicadas)}`);
  }

  isrLines.push(`- Base Gravable de ISR: ${fmtDypPesos(isr.baseGravableIsr)}`);

  if (isPfGeneral && isr.baseGravableIsr > 0) {
    const art106 = calculateArt106PfIsr(toCents(isr.baseGravableIsr), period, year);
    if (art106.bracketDetail) {
      const b = art106.bracketDetail;
      isrLines.push(
        `  * Tarifa Art. 106: Límite Inf. ${fmtExactMxn(b.lowerLimit)} | Excedente ${fmtExactMxn(b.excedente)} x ${b.marginalRatePct}% = Imp. Marginal ${fmtExactMxn(b.impuestoMarginal)} + Cuota Fija ${fmtExactMxn(b.cuotaFija)}`
      );
    }
  }

  isrLines.push(`- ISR Causado (Tasa ${isr.tasaIsrPct}%): ${fmtDypPesos(isr.isrCausado)}`);

  if (!isResicoPf) {
    isrLines.push(`- Pagos Provisionales Previos: -${fmtDypPesos(isr.pagosProvisionalesPrevios)}`);
  }

  const isrRetBancosTxt = (isr as typeof isr & { isrRetenidoBancos?: number }).isrRetenidoBancos ?? 0;
  const isrRetTercerosTxt = isrRetBancosTxt > 0 ? Math.max(0, isr.isrRetenidoPeriodo - isrRetBancosTxt) : isr.isrRetenidoPeriodo;
  isrLines.push(
    `- ISR Retenido por Terceros: -${fmtDypPesos(isrRetTercerosTxt)}`,
    ...(isrRetBancosTxt > 0 ? [`- ISR Retenido por Bancos / Sistema Financiero (Art. 54 LISR): -${fmtDypPesos(isrRetBancosTxt)}`] : []),
    `>> ISR A CARGO A ENTERAR: ${fmtDypPesos(isr.isrNetoAPagar)}`
  );

  const bd = workpaper.ivaBreakdown;
  const baseNoObjTxt = bd?.baseNoObjeto ?? 0;
  const hasBdBases = Boolean(bd && (bd.base16 > 0 || bd.base8 > 0 || bd.base0 > 0 || bd.baseExento > 0 || baseNoObjTxt > 0));
  const ivaBaseLines = bd && hasBdBases
    ? [
        `- Bases Actos Cobrados: 16% ${fmtDypPesos(bd.base16)} | 8% ${fmtDypPesos(bd.base8)} | 0% ${fmtDypPesos(bd.base0)} | Exento ${fmtDypPesos(bd.baseExento)}${baseNoObjTxt > 0 ? ` | No Objeto ${fmtDypPesos(baseNoObjTxt)}` : ''} (Prorrateo: ${(bd.prorationFactor * 100).toFixed(2)}%)`
      ]
    : [`- Actos Gravados Cobrados 16%: ${fmtDypPesos(iva.actosGravadosCobrado16)}`];

  const saldoFavorMes = iva.saldoFavorIvaMes ?? (iva.ivaNetoAPagar > 0 ? 0 : iva.saldoFavorIvaRemanente);
  const retDesgloseLines = (workpaper.retencionesDesglose ?? []).map(
    (r) => `  * [${r.satGroupCode}] ${r.name} (${r.tipo}): ${fmtDypPesos(r.amount)}`
  );

  const { retIsrPesos, retIvaPesos, totalRetPesos } = computeSatDypRetencionesRounded(workpaper);
  const totalPagarRounded =
    roundArt20Cff(cap.isrProvisionalAPagar) +
    roundArt20Cff(cap.ivaDefinitivoAPagar) +
    totalRetPesos;

  return [
    '=======================================================',
    'CÉDULA FISCAL DÍA 17 — SAT DECLARACIONES Y PAGOS (DyP)',
    `Empresa: ${workpaper.company.rfc} - ${workpaper.company.name}`,
    `Periodo: P${String(period).padStart(2, '0')}/${year} | Régimen: ${workpaper.company.regimenFiscal}`,
    '=======================================================',
    '',
    ...isrLines,
    '',
    '2. DETERMINACIÓN DEFINITIVA DE IVA (Art. 5 LIVA - Flujo de Efectivo):',
    ...ivaBaseLines,
    `- IVA Trasladado Cobrado: ${fmtDypPesos(iva.ivaTrasladadoCobrado)}`,
    `- IVA acreditable del periodo (incluye aplicaciones aprobadas): -${fmtDypPesos(iva.ivaAcreditablePagado)}`,
    ...((iva.ivaRetenidoEnteradoMesAnterior ?? 0) > 0
      ? [`  * Incluye IVA retenido con aplicación aprobada (Art. 5-IV LIVA): ${fmtDypPesos(iva.ivaRetenidoEnteradoMesAnterior ?? 0)}`]
      : []),
    ...(iva.ivaBrutoPorRevisar ?? []).map(r => 'REVISAR IVA 118/216 · '+r.uuid+' · '+fmtDypPesos(r.amount)),
    `- IVA Retenido Acreditable (por Clientes): -${fmtDypPesos(iva.ivaRetenidoAcreditable ?? 0)}`,
    `- Saldo a Favor de IVA Anterior Acreditado: -${fmtDypPesos(iva.saldoFavorIvaAcreditable)}`,
    `>> ${iva.ivaNetoAPagar > 0 ? 'IVA A CARGO A ENTERAR' : 'SALDO A FAVOR DE IVA DEL MES'}: ${fmtDypPesos(iva.ivaNetoAPagar > 0 ? iva.ivaNetoAPagar : saldoFavorMes)}`,
    ...(iva.ivaNetoAPagar === 0 && iva.saldoFavorIvaRemanente > saldoFavorMes
      ? [`- Saldo a Favor Remanente Acumulado (próximo mes): ${fmtDypPesos(iva.saldoFavorIvaRemanente)}`]
      : []),
    '',
    '3. RETENCIONES POR ENTERAR:',
    `- Retenciones de ISR por Enterar: ${fmtDypPesos(retIsrPesos)}`,
    `- Retenciones de IVA por Enterar: ${fmtDypPesos(retIvaPesos)}`,
    ...retDesgloseLines,
    '',
    '-------------------------------------------------------',
    `TOTAL ESTIMADO A ENTERAR LÍNEA DE CAPTURA SAT: ${fmtDypPesos(totalPagarRounded)}`,
    '======================================================='
  ].join('\n');
}
