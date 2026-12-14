import { useCallback, useEffect, useState } from 'react';
import { isCompanyRegimen605 } from '../shared/engine/sueldos-605.engine';
import type { Company } from '../shared/types';
export { DEFAULT_SUELDOS_605_INPUTS, normalizeSueldos605ManualInputs, loadSueldos605ManualInputs, saveSueldos605ManualInputs, hydrateSueldos605ManualInputs, persistSueldos605ManualInputs, useSueldos605ManualInputs } from './regime-605-inputs';

const MODE_EVENT = 'librepaq-605-mode-changed';

function getModeStorageKey(companyId: string): string {
  return `librepaq_force_full_erp_${companyId}`;
}

export function getForceFullErpForCompany(companyId?: string | null): boolean {
  if (!companyId || typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(getModeStorageKey(companyId)) === 'true';
  } catch {
    return false;
  }
}

export function setForceFullErpForCompany(companyId: string, forceFull: boolean): void {
  if (!companyId || typeof localStorage === 'undefined') return;
  try {
    if (forceFull) {
      localStorage.setItem(getModeStorageKey(companyId), 'true');
    } else {
      localStorage.removeItem(getModeStorageKey(companyId));
    }
    window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: { companyId } }));
  } catch {
    // Ignore storage errors
  }
}

export function usePersonal605Mode(company?: Pick<Company, 'id' | 'rfc' | 'regimenFiscal'> | null) {
  const companyId = company?.id || '';
  const isRegimen605 = isCompanyRegimen605(company);
  const [forceFullErp, setForceState] = useState<boolean>(() => getForceFullErpForCompany(companyId));

  useEffect(() => {
    setForceState(getForceFullErpForCompany(companyId));
  }, [companyId]);

  useEffect(() => {
    const handler = () => setForceState(getForceFullErpForCompany(companyId));
    window.addEventListener(MODE_EVENT, handler);
    return () => window.removeEventListener(MODE_EVENT, handler);
  }, [companyId]);

  const setForceFullErp = useCallback(
    (next: boolean) => {
      if (!companyId) return;
      setForceFullErpForCompany(companyId, next);
      setForceState(next);
    },
    [companyId]
  );

  return {
    isRegimen605,
    forceFullErp,
    isPersonal605Active: isRegimen605 && !forceFullErp,
    setForceFullErp
  };
}

const BLOCKED_605_PREFIXES = ['/polizas', '/cuentas', '/fiscal-bancos'];

export function usePersonal605RouteGuard(params: {
  isPersonal605Active: boolean;
  isOwner: boolean;
  currentPath: string;
  onRedirect: () => void;
}) {
  const { isPersonal605Active, isOwner, currentPath, onRedirect } = params;
  useEffect(() => {
    if (isPersonal605Active && !isOwner && BLOCKED_605_PREFIXES.some((p) => currentPath.startsWith(p))) {
      onRedirect();
    }
  }, [isPersonal605Active, isOwner, currentPath, onRedirect]);
}
