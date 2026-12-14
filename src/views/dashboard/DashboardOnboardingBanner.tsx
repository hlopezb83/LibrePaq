import { useState } from 'react';
import { InicioDelExpediente } from './InicioDelExpediente';

export interface DashboardOnboardingBannerProps {
  companyName?: string;
  companyRfc?: string;
  regimenFiscal?: string;
  mesActualNombre: string;
  companyYear: number;
  totalPolizasPeriodo: number;
  ingresosPeriodo: number;
  accountsCount?: number;
  pendingCfdisCount?: number;
  isPeriodLocked?: boolean;
  isReadOnly?: boolean;
}

export function usePrimerosPasos({
  companyName = 'Nueva Empresa',
  companyRfc = '',
  regimenFiscal = '',
  mesActualNombre,
  companyYear,
  totalPolizasPeriodo,
  ingresosPeriodo,
  accountsCount = 84,
  pendingCfdisCount = 0,
  isPeriodLocked = false,
  isReadOnly = false
}: DashboardOnboardingBannerProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);

  if (totalPolizasPeriodo > 0 || ingresosPeriodo > 0) return null;

  const isWriteSuppressed = isPeriodLocked || isReadOnly;
  const step1Done = true;
  const step2Done = pendingCfdisCount > 0;
  const step3Done = totalPolizasPeriodo > 0;
  const step4Done = false;
  const completedSteps = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;
  const progressPercent = Math.round((completedSteps / 4) * 100);
  const focusRing =
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

  return {
    companyName, companyRfc, regimenFiscal, mesActualNombre, companyYear, accountsCount,
    pendingCfdisCount, isCollapsed, setIsCollapsed, isWriteSuppressed, step2Done,
    completedSteps, progressPercent, focusRing
  };
}

export function DashboardOnboardingBanner(props: DashboardOnboardingBannerProps) {
  const estado = usePrimerosPasos(props);
  return estado && <InicioDelExpediente {...estado} />;
}
