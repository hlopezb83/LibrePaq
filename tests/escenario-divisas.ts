import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import type { AccountWithBalance, Company, FiscalWorkpaperResponse } from '../src/shared/types';

export function cuentasDeDivisas(companyId: string): AccountWithBalance[] {
  return BASE_COMPANY_ACCOUNTS.map((a, idx) => ({
    ...a,
    id: `acc-${idx}-${a.code}`,
    companyId,
    initialBalance: a.initialBalance ?? 0,
    initialBalanceComputed: a.initialBalance ?? 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: a.initialBalance ?? 0
  }));
}

export function papelDeDivisas(
  empresa: Pick<Company, 'id' | 'name' | 'rfc'>,
  diffMxn: number,
  saldoUsd: number,
  tipoDiferencia: 'UTILIDAD_CAMBIARIA' | 'PERDIDA_CAMBIARIA'
): FiscalWorkpaperResponse {
  return {
    company: {
      ...empresa,
      regimenFiscal: '601',
      codigoPostal: '06600',
      maskFormat: 'XXX-XX-XXX',
      currentYear: 2026,
      currentPeriod: 10,
      createdAt: '2026-01-01T00:00:00Z'
    },
    ejercicio: 2026,
    periodo: 10,
    parameters: {
      companyId: empresa.id,
      ejercicio: 2026,
      coeficienteUtilidad: 0.2,
      perdidasFiscalesPendientes: 0,
      pagosProvisionalesAnteriores: 0,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: 20
    },
    isrProvisional: {
      regimenClave: '601',
      esResico: false,
      ingresosPeriodo: 10000,
      ingresosAcumuladosEjercicio: 10000,
      deduccionesAutorizadasPeriodo: 0,
      coeficienteUtilidadAplicado: 0.2,
      utilidadFiscalEstimada: 2000,
      perdidasFiscalesAplicadas: 0,
      baseGravableIsr: 2000,
      tasaIsrPct: 30,
      isrCausado: 600,
      pagosProvisionalesPrevios: 0,
      isrRetenidoPeriodo: 0,
      isrNetoAPagar: 600
    },
    ivaDefinitivo: {
      actosGravadosCobrado16: 10000,
      ivaTrasladadoCobrado: 1600,
      ivaAcreditablePagado: 0,
      ivaRetenidoPorPagar: 0,
      saldoFavorIvaAcreditable: 0,
      ivaNetoAPagar: 1600,
      saldoFavorIvaRemanente: 0
    },
    fluctuacionCambiaria: {
      cfdisUsdCount: 2,
      saldoMonedaExtranjeraUsd: saldoUsd,
      tipoCambioPromedioRegistro: 19,
      tipoCambioDofCierre: 20,
      valuacionLibrosMxn: saldoUsd * 19,
      valuacionCierreDofMxn: saldoUsd * 20,
      diferenciaCambiariaMxn: diffMxn,
      tipoDiferencia
    },
    resumenLineaCapturaSat: {
      isrProvisionalAPagar: 600,
      ivaDefinitivoAPagar: 1600,
      retencionesIsrPorEnterar: 0,
      retencionesIvaPorEnterar: 0,
      totalEstimadoDia17: 2200
    }
  };
}
