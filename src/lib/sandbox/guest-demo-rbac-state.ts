import { CANONICAL_DEMO_COMPANY_ID } from '../sandbox-demo-constants';
import type { CompanyAuditLogRecord, WorkspaceMemberRecord } from '../../shared/types/despacho-rbac.types';

const demoMembersByWs = new Map<string, WorkspaceMemberRecord[]>();

const demoAuditLogsByCompany = new Map<string, CompanyAuditLogRecord[]>();

export function resetGuestDemoRbacState(): void {
  demoMembersByWs.clear();
  demoAuditLogsByCompany.clear();
}

export function ensureDemoMembers(workspaceId: string): WorkspaceMemberRecord[] {
  const existing = demoMembersByWs.get(workspaceId);
  if (existing) return existing;
  const now = new Date().toISOString();
  const initial: WorkspaceMemberRecord[] = [
    {
      id: 'mem_demo_1',
      workspaceId,
      userId: 'usr_demo_contador',
      email: 'contador.fiscal@despacho-demo.mx',
      role: 'CONTADOR',
      status: 'ACTIVO',
      invitedBy: 'demo@librepaq.com',
      createdAt: now,
      updatedAt: now,
      companyAccess: []
    },
    {
      id: 'mem_demo_2',
      workspaceId,
      userId: 'usr_demo_auxiliar',
      email: 'auxiliar.polizas@despacho-demo.mx',
      role: 'AUXILIAR',
      status: 'ACTIVO',
      invitedBy: 'demo@librepaq.com',
      createdAt: now,
      updatedAt: now,
      companyAccess: [
        {
          id: 'cma_demo_1',
          companyId: CANONICAL_DEMO_COMPANY_ID,
          memberId: 'mem_demo_2',
          userId: 'usr_demo_auxiliar',
          roleOverride: null,
          createdAt: now
        }
      ]
    }
  ];
  demoMembersByWs.set(workspaceId, initial);
  return initial;
}

export function ensureDemoAuditLogs(companyId: string): CompanyAuditLogRecord[] {
  const existing = demoAuditLogsByCompany.get(companyId);
  if (existing) return existing;
  const now = Date.now();
  const initial: CompanyAuditLogRecord[] = [
    {
      id: 'aud_demo_1',
      companyId,
      actorUserId: 'usr_guest_demo',
      actorEmail: 'demo@librepaq.com',
      action: 'COMPANY_CREATE',
      entityType: 'company',
      entityId: companyId,
      metadata: { source: 'sandbox_demo', preset: 'SAT_STANDARD' },
      createdAt: new Date(now - 3600_000).toISOString()
    },
    {
      id: 'aud_demo_2',
      companyId,
      actorUserId: 'usr_demo_contador',
      actorEmail: 'contador.fiscal@despacho-demo.mx',
      action: 'CREATE_POLIZA',
      entityType: 'poliza',
      entityId: 'pol_demo_open_1',
      metadata: { tipo: 'DIARIO', folio: 1 },
      createdAt: new Date(now - 1800_000).toISOString()
    }
  ];
  demoAuditLogsByCompany.set(companyId, initial);
  return initial;
}
