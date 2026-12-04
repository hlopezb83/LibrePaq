import { useCallback, useEffect, useState } from 'react';
import { isCompanyRegimen605, type Sueldos605ManualInputs } from '../shared/engine/sueldos-605.engine';
import type { Company } from '../shared/types';

const MODE_EVENT = 'librepaq-605-mode-changed';
const INPUTS_EVENT = 'librepaq-605-inputs-changed';

function getModeStorageKey(companyId: string): string {
  return `librepaq_force_full_erp_${companyId}`;
}

function getInputsStorageKey(companyId: string, ejercicio: number): string {
  return `librepaq_605_inputs_${companyId}_${ejercicio}`;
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

export const DEFAULT_SUELDOS_605_INPUTS: Sueldos605ManualInputs = {
  interesesHipotecariosD05: 0,
  interesesBancarios614: 0,
  isrRetenidoBancos614: 0,
  nivelColegiaturaD10: 'BACHILLERATO'
};

export function loadSueldos605ManualInputs(companyId: string, ejercicio: number): Sueldos605ManualInputs {
  if (!companyId || typeof localStorage === 'undefined') return DEFAULT_SUELDOS_605_INPUTS;
  try {
    const raw = localStorage.getItem(getInputsStorageKey(companyId, ejercicio));
    if (!raw) return DEFAULT_SUELDOS_605_INPUTS;
    const parsed = JSON.parse(raw) as Partial<Sueldos605ManualInputs>;
    return {
      interesesHipotecariosD05: Number(parsed.interesesHipotecariosD05 || 0),
      interesesBancarios614: Number(parsed.interesesBancarios614 || 0),
      isrRetenidoBancos614: Number(parsed.isrRetenidoBancos614 || 0),
      nivelColegiaturaD10: parsed.nivelColegiaturaD10 || 'BACHILLERATO'
    };
  } catch {
    return DEFAULT_SUELDOS_605_INPUTS;
  }
}

export function saveSueldos605ManualInputs(
  companyId: string,
  ejercicio: number,
  inputs: Sueldos605ManualInputs
): void {
  if (!companyId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getInputsStorageKey(companyId, ejercicio), JSON.stringify(inputs));
    window.dispatchEvent(new CustomEvent(INPUTS_EVENT, { detail: { companyId, ejercicio } }));
  } catch {
    // Ignore storage errors
  }
}

export function useSueldos605ManualInputs(companyId: string, ejercicio: number) {
  const [inputs, setInputs] = useState<Sueldos605ManualInputs>(() =>
    loadSueldos605ManualInputs(companyId, ejercicio)
  );

  useEffect(() => {
    setInputs(loadSueldos605ManualInputs(companyId, ejercicio));
  }, [companyId, ejercicio]);

  useEffect(() => {
    const handler = () => setInputs(loadSueldos605ManualInputs(companyId, ejercicio));
    window.addEventListener(INPUTS_EVENT, handler);
    return () => window.removeEventListener(INPUTS_EVENT, handler);
  }, [companyId, ejercicio]);

  const updateInputs = useCallback(
    (next: Sueldos605ManualInputs) => {
      saveSueldos605ManualInputs(companyId, ejercicio, next);
      setInputs(next);
    },
    [companyId, ejercicio]
  );

  return { inputs, updateInputs };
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
