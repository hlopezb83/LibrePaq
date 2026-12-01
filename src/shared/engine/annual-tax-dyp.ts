import type { AnnualTaxRegimeType, AnnualTaxSummaryResponse } from '../types/annual-tax.types';
import { roundArt20Cff } from './sat-dyp-formatter';

export interface AnnualSatDypCasilla {
  id: string;
  label: string;
  satValue: number;
  exactValue: number;
  highlight?: boolean;
}

const REGIME_TITLES: Record<AnnualTaxRegimeType, string> = {
  PM_GENERAL: 'Declaración Anual Personas Morales — Régimen General (601)',
  PM_RESICO: 'Declaración Anual Personas Morales — RESICO (626)',
  PF_ART152: 'Declaración Anual Personas Físicas — Act. Empresarial / Profesional (612)',
  PF_RESICO: 'Declaración Anual Personas Físicas — RESICO (626)'
};

function fmtDypPesos(val: number): string {
  return roundArt20Cff(val).toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
}

function fmtExactMxn(val: number): string {
  return val.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

/**
 * Construye las casillas redondeadas en pesos enteros (Art. 20 CFF) para capturar
 * la Declaración Anual en el portal DyP del SAT según el régimen del contribuyente.
 */
export function buildAnnualSatDypCasillas(summary: AnnualTaxSummaryResponse): AnnualSatDypCasilla[] {
  const { determination: d, reconciliation: r } = summary;
  const isPf = d.tipoRegimenAnual === 'PF_ART152' || d.tipoRegimenAnual === 'PF_RESICO';
  const rows: AnnualSatDypCasilla[] = [
    {
      id: 'ingresos-nominales',
      label: d.tipoRegimenAnual === 'PF_RESICO' ? 'Ingresos efectivamente cobrados del ejercicio' : 'Ingresos acumulables / nominales del ejercicio',
      satValue: roundArt20Cff(d.ingresosNominales),
      exactValue: d.ingresosNominales
    }
  ];

  if (d.tipoRegimenAnual !== 'PF_RESICO') {
    rows.push({
      id: 'utilidad-fiscal',
      label: isPf ? 'Utilidad fiscal gravable' : 'Utilidad fiscal del ejercicio',
      satValue: roundArt20Cff(r.utilidadFiscal),
      exactValue: r.utilidadFiscal
    });
    if (r.perdidasFiscalesAplicadas > 0) {
      rows.push({
        id: 'perdidas-aplicadas',
        label: 'Pérdidas fiscales de ejercicios anteriores aplicadas',
        satValue: roundArt20Cff(r.perdidasFiscalesAplicadas),
        exactValue: r.perdidasFiscalesAplicadas
      });
    }
    if (d.tipoRegimenAnual === 'PF_ART152' && (r.deduccionesPersonalesAplicadas ?? 0) > 0) {
      rows.push({
        id: 'deducciones-personales',
        label: 'Deducciones personales aplicadas (Art. 151 LISR)',
        satValue: roundArt20Cff(r.deduccionesPersonalesAplicadas ?? 0),
        exactValue: r.deduccionesPersonalesAplicadas ?? 0
      });
    }
    rows.push({
      id: 'resultado-fiscal',
      label: isPf ? 'Base gravable del ejercicio' : 'Resultado fiscal del ejercicio',
      satValue: roundArt20Cff(r.resultadoFiscal),
      exactValue: r.resultadoFiscal
    });
  }

  rows.push(
    {
      id: 'isr-causado',
      label: 'ISR del ejercicio causado',
      satValue: roundArt20Cff(d.isrAnualCausado),
      exactValue: d.isrAnualCausado
    },
    {
      id: 'pagos-provisionales',
      label: 'Pagos provisionales efectuados con anterioridad',
      satValue: roundArt20Cff(d.pagosProvisionalesEfectuados),
      exactValue: d.pagosProvisionalesEfectuados
    },
    {
      id: 'isr-retenido',
      label: 'ISR retenido al contribuyente acreditable',
      satValue: roundArt20Cff(d.isrRetenidoAcreditable),
      exactValue: d.isrRetenidoAcreditable
    }
  );

  if (d.isrACargo > 0 || d.isrAFavor === 0) {
    rows.push({
      id: 'isr-a-cargo',
      label: 'ISR a cargo en Declaración Anual (Art. 20 CFF)',
      satValue: roundArt20Cff(d.isrACargo),
      exactValue: d.isrACargo,
      highlight: true
    });
  } else {
    rows.push({
      id: 'isr-a-favor',
      label: 'ISR a favor en Declaración Anual (Art. 20 CFF)',
      satValue: roundArt20Cff(d.isrAFavor),
      exactValue: d.isrAFavor,
      highlight: true
    });
  }

  if (!isPf && d.ptuPorPagar10Pct > 0) {
    rows.push({
      id: 'ptu-por-pagar',
      label: 'PTU generada en el ejercicio (10% Art. 123 CPEUM)',
      satValue: roundArt20Cff(d.ptuPorPagar10Pct),
      exactValue: d.ptuPorPagar10Pct
    });
  }

  return rows;
}

/**
 * Formatea la guía de captura anual DyP SAT en texto plano para copiar al portapapeles.
 */
export function formatAnnualSatDypWorkpaperText(summary: AnnualTaxSummaryResponse): string {
  const casillas = buildAnnualSatDypCasillas(summary);
  const lines = [
    `LIBREPAQ PRO — GUÍA DYP ANUAL SAT (ART. 20 CFF)`,
    `Contribuyente: ${summary.company.name} (${summary.company.rfc})`,
    `Régimen: ${REGIME_TITLES[summary.determination.tipoRegimenAnual]} | Ejercicio: ${summary.ejercicio}`,
    `----------------------------------------------------------------`,
    ...casillas.map(
      (c) => `${c.label}: ${fmtDypPesos(c.satValue)} (papel exacto: ${fmtExactMxn(c.exactValue)})`
    )
  ];
  return lines.join('\n');
}
