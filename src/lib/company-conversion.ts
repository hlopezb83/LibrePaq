import type { Company } from '../shared/types';
import { trackFirstCompanyCreatedConversion } from './analytics';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { isSandboxDemoCompany } from './sandbox-demo-constants';

/** Solo una primera alta real, incluso al comenzar con la empresa de ejemplo. */
export async function recordFirstCompany(
  created: Company,
  flow: 'express' | 'wizard' | 'xml_autofill',
  userScope: string,
  list: () => Promise<Company[]>
): Promise<void> {
  if (userScope === 'demo' || isGuestDemoMode() || isSandboxDemoCompany(created)) return;
  const workspace = created.organizationId || created.userId || userScope;
  try {
    const companies = await list();
    const real = companies.filter(c =>
      (c.organizationId || c.userId || userScope) === workspace && !isSandboxDemoCompany(c)
    );
    if (real.length !== 1 || real[0]?.id !== created.id) return;
    trackFirstCompanyCreatedConversion({ isDemo: false, creationFlow: flow, workspace });
  } catch {
    // Una consulta de atribución fallida no debe impedir la activación de la empresa.
  }
}
