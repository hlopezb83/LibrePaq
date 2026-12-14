import type { FiscalWorkpaperResponse } from '../types';
import { roundArt20Cff, fmtDypPesos, computeSatDypRetencionesRounded } from './sat-dyp-rounding';
export { roundArt20Cff } from './sat-dyp-rounding';
export { formatSatDypWorkpaperText } from './sat-dyp-workpaper';

export interface SatDypCasillaItem {
  id: string;
  section: 'ISR' | 'IVA' | 'RETENCIONES' | 'TOTAL';
  label: string;
  satFieldHint: string;
  valuePesos: number;
  formatted: string;
}

/**
 * Genera el arreglo estructurado casilla por casilla para captura directa en SAT DyP
 * con todos los importes redondeados en pesos enteros conforme al Art. 20 CFF.
 */
export function buildSatDypCasillas(
  workpaper: FiscalWorkpaperResponse,
  year: number,
  period: number
): SatDypCasillaItem[] {
  const isr = workpaper.isrProvisional;
  const iva = workpaper.ivaDefinitivo;
  const cap = workpaper.resumenLineaCapturaSat;
  const isPersonaFisica = workpaper.company.rfc.trim().length === 13;
  const isResicoPf = isr.esResico && isPersonaFisica;
  const isResicoPm = isr.esResico && !isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isr.esResico;
  const dedAcum = isr.deduccionesAcumuladasEjercicio ?? isr.deduccionesAutorizadasPeriodo;
  const saldoFavorMes = iva.saldoFavorIvaMes ?? (iva.ivaNetoAPagar > 0 ? 0 : iva.saldoFavorIvaRemanente);

  const items: SatDypCasillaItem[] = [];
  const push = (id: string, section: SatDypCasillaItem['section'], label: string, satFieldHint: string, rawVal: number) => {
    const valuePesos = roundArt20Cff(rawVal);
    items.push({ id, section, label, satFieldHint, valuePesos, formatted: fmtDypPesos(rawVal) });
  };

  push('isr-ing-mes', 'ISR', 'Ingresos nominales / cobrados del periodo', 'DyP ISR · Ingresos del periodo', isr.ingresosPeriodo);
  if (!isResicoPf) {
    push('isr-ing-acum', 'ISR', 'Ingresos acumulados del ejercicio', 'DyP ISR · Total ingresos acumulados', isr.ingresosAcumuladosEjercicio);
  }
  if (isResicoPm || isPfGeneral) {
    push('isr-ded-mes', 'ISR', 'Deducciones autorizadas del periodo', 'DyP ISR · Deducciones del mes', isr.deduccionesAutorizadasPeriodo);
    push('isr-ded-acum', 'ISR', 'Deducciones autorizadas acumuladas', 'DyP ISR · Deducciones autorizadas', dedAcum);
  }
  if (!isr.esResico && !isPersonaFisica) {
    const cuVal = Number(isr.coeficienteUtilidadAplicado.toFixed(4));
    items.push({
      id: 'isr-cu',
      section: 'ISR',
      label: 'Coeficiente de Utilidad aplicado (Art. 14 LISR)',
      satFieldHint: 'DyP ISR · Coeficiente de utilidad',
      valuePesos: cuVal,
      formatted: cuVal.toFixed(4)
    });
  }
  if (!isResicoPf && (isr.ptuPagadaAplicada ?? 0) > 0) {
    push('isr-ptu', 'ISR', 'PTU pagada en el ejercicio disminuible', 'DyP ISR · PTU pagada', isr.ptuPagadaAplicada ?? 0);
  }
  if (!isResicoPf) {
    push(
      'isr-utilidad',
      'ISR',
      isResicoPm || isPfGeneral
        ? 'Utilidad fiscal del periodo (Ingresos - Deducciones)'
        : 'Utilidad fiscal estimada (Ingresos x C.U.)',
      'DyP ISR · Utilidad fiscal',
      isr.utilidadFiscalEstimada
    );
  }
  if (!isResicoPf) {
    push('isr-perdidas', 'ISR', 'Pérdidas fiscales de ejercicios anteriores', 'DyP ISR · Pérdidas por amortizar', isr.perdidasFiscalesAplicadas);
  }
  push('isr-base', 'ISR', 'Base gravable de ISR', 'DyP ISR · Base gravable', isr.baseGravableIsr);
  push('isr-causado', 'ISR', 'Impuesto causado', 'DyP ISR · Impuesto causado', isr.isrCausado);
  if (!isResicoPf) {
    push('isr-pagos-prev', 'ISR', 'Pagos provisionales efectuados con anterioridad', 'DyP ISR · Pagos provisionales anteriores', isr.pagosProvisionalesPrevios);
  }
  const isrRetBancos = (isr as typeof isr & { isrRetenidoBancos?: number }).isrRetenidoBancos ?? 0;
  const isrRetTerceros = isrRetBancos > 0 ? Math.max(0, isr.isrRetenidoPeriodo - isrRetBancos) : isr.isrRetenidoPeriodo;
  push('isr-ret-favor', 'ISR', 'ISR retenido por terceros acreditable', 'DyP ISR · ISR retenido', isrRetTerceros);
  if (isrRetBancos > 0) {
    push('isr-ret-bancos', 'ISR', 'ISR retenido por bancos / sistema financiero (Art. 54 LISR)', 'DyP ISR · ISR retenido sistema financiero', isrRetBancos);
  }
  push('isr-pagar', 'ISR', 'ISR a cargo (Día 17)', 'DyP ISR · Cantidad a pagar', isr.isrNetoAPagar);

  const bd = workpaper.ivaBreakdown;
  const baseNoObj = bd?.baseNoObjeto ?? 0;
  const hasBreakdownBases = Boolean(bd && (bd.base16 > 0 || bd.base8 > 0 || bd.base0 > 0 || bd.baseExento > 0 || baseNoObj > 0));
  if (bd && hasBreakdownBases) {
    push('iva-b16', 'IVA', 'Valor de actos gravados tasa 16%', 'DyP IVA · Actos 16%', bd.base16);
    if (bd.base16 > 0) push('iva-tras-16', 'IVA', 'IVA trasladado tasa 16%', 'DyP IVA · IVA 16%', bd.base16 * 0.16);
    if (bd.base8 > 0) {
      push('iva-b8', 'IVA', 'Valor de actos gravados tasa 8%', 'DyP IVA · Actos 8%', bd.base8);
      push('iva-tras-8', 'IVA', 'IVA trasladado tasa 8%', 'DyP IVA · IVA 8%', bd.base8 * 0.08);
    }
    if (bd.base0 > 0) push('iva-b0', 'IVA', 'Valor de actos gravados tasa 0%', 'DyP IVA · Actos 0%', bd.base0);
    if (bd.baseExento > 0) push('iva-bex', 'IVA', 'Valor de actos exentos', 'DyP IVA · Actos exentos', bd.baseExento);
    if (baseNoObj > 0) push('iva-bnoobj', 'IVA', 'Valor de actos no objeto (Art. 5-V LIVA)', 'DyP IVA · Actos no objeto', baseNoObj);
    const prorationVal = Number(bd.prorationFactor.toFixed(4));
    items.push({
      id: 'iva-prorrateo',
      section: 'IVA',
      label: 'Factor de prorrateo Art. 5 LIVA',
      satFieldHint: 'DyP IVA · Proporción acreditable',
      valuePesos: prorationVal,
      formatted: `${(prorationVal * 100).toFixed(2)}%`
    });
  } else {
    push('iva-b16', 'IVA', 'Valor de actos gravados tasa 16%', 'DyP IVA · Actos 16%', iva.actosGravadosCobrado16);
  }
  const ivaRetEnteradoAnt = iva.ivaRetenidoEnteradoMesAnterior ?? workpaper.parameters?.ivaRetenidoEnteradoMesAnterior ?? 0;
  push('iva-tras', 'IVA', 'IVA trasladado cobrado', 'DyP IVA · IVA a cargo', iva.ivaTrasladadoCobrado);
  push('iva-acred', 'IVA', 'IVA acreditable pagado', 'DyP IVA · IVA acreditable', iva.ivaAcreditablePagado);
  if (ivaRetEnteradoAnt > 0) {
    push('iva-acred-ret-ent', 'IVA', 'IVA retenido enterado mes anterior acreditable (Art. 5-IV LIVA)', 'DyP IVA · IVA ret. enterado M-1', ivaRetEnteradoAnt);
  }
  push('iva-ret-acred', 'IVA', 'IVA retenido por clientes acreditable', 'DyP IVA · IVA retenido', iva.ivaRetenidoAcreditable ?? 0);
  push('iva-favor-ant', 'IVA', 'Acreditamiento saldo a favor anterior', 'DyP IVA · Saldo a favor aplicado', iva.saldoFavorIvaAcreditable);
  if (iva.ivaNetoAPagar > 0) {
    push('iva-pagar', 'IVA', 'IVA definitivo a cargo', 'DyP IVA · Cantidad a pagar', iva.ivaNetoAPagar);
  } else {
    push('iva-favor-mes', 'IVA', 'Saldo a favor de IVA del periodo', 'DyP IVA · Saldo a favor del mes', saldoFavorMes);
    if (iva.saldoFavorIvaRemanente > saldoFavorMes) {
      push('iva-favor-rem', 'IVA', 'Saldo a favor remanente acumulado (próximo mes)', 'DyP IVA · Saldo a favor remanente', iva.saldoFavorIvaRemanente);
    }
  }

  const { retIsrPesos, retIvaPesos, totalRetPesos } = computeSatDypRetencionesRounded(workpaper);
  for (const r of workpaper.retencionesDesglose ?? []) {
    push(`ret-${r.code}-${r.satGroupCode}`, 'RETENCIONES', `${r.name} (${r.satGroupCode})`, `DyP Ret. ${r.tipo}`, r.amount);
  }
  push('ret-isr', 'RETENCIONES', 'Total Retenciones ISR por enterar', 'DyP · Retenciones ISR', retIsrPesos);
  push('ret-iva', 'RETENCIONES', 'Total Retenciones IVA por enterar', 'DyP · Retenciones IVA', retIvaPesos);

  const totalRounded =
    roundArt20Cff(cap.isrProvisionalAPagar) +
    roundArt20Cff(cap.ivaDefinitivoAPagar) +
    totalRetPesos;
  items.push({
    id: 'total-dia17',
    section: 'TOTAL',
    label: `Total Estimado Línea de Captura P${String(period).padStart(2, '0')}/${year}`,
    satFieldHint: 'SAT DyP · Suma de enteros Art. 20 CFF',
    valuePesos: totalRounded,
    formatted: fmtDypPesos(totalRounded)
  });

  return items;
}
