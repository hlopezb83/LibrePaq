import type { Company } from '../shared/types';

export const SANDBOX_DEMO_RFC = 'CEJ2106158A0';
export const SANDBOX_DEMO_NAME = '[DEMO] Comercializadora Ejemplo S.A. de C.V.';
export const CANONICAL_DEMO_COMPANY_ID = 'comp_demo_canonical_cej2106158a0';

export const RESICO_DEMO_RFC = 'GARM880412H91';
export const RESICO_DEMO_NAME = '[DEMO] Consultoría y Servicios RESICO';
export const RESICO_DEMO_COMPANY_ID = 'comp_demo_resico_garm880412h91';

export const PF605_DEMO_RFC = 'MEMA900518K42';
export const PF605_DEMO_NAME = '[DEMO] Ana Sofía Mendoza (Anual 605)';
export const PF605_DEMO_COMPANY_ID = 'comp_demo_pf605_mema900518k42';

const DEMO_COMPANY_IDS = new Set([
  CANONICAL_DEMO_COMPANY_ID,
  RESICO_DEMO_COMPANY_ID,
  PF605_DEMO_COMPANY_ID
]);

const DEMO_RFCS = new Set([SANDBOX_DEMO_RFC, RESICO_DEMO_RFC, PF605_DEMO_RFC]);

export function isSandboxDemoCompany(company: Company | null | undefined): boolean {
  if (!company) return false;
  return (
    DEMO_COMPANY_IDS.has(company.id) ||
    DEMO_RFCS.has(company.rfc.toUpperCase()) ||
    company.name.startsWith('[DEMO]')
  );
}
