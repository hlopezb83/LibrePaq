import { expect, spyOn, test } from 'bun:test';
import { db } from '../src/server/connection';
import { AccountingInvariantError } from '../src/shared/engine/invariants-and-math';
import * as members from '../src/server/repositories/workspace-members.repo';
import { accountingRulesRoutes } from '../src/server/routes/accounting-rules.routes';
import { accountsRoutes } from '../src/server/routes/accounts.routes';
import { annualTaxRoutes } from '../src/server/routes/annual-tax.routes';
import { bankRoutes } from '../src/server/routes/bank.routes';
import { bankN1Routes } from '../src/server/routes/bank-n1.routes';
import { cfdiRoutes } from '../src/server/routes/cfdi.routes';
import { companiesRoutes } from '../src/server/routes/companies.routes';
import { fiscalRoutes } from '../src/server/routes/fiscal.routes';
import { inventoryRoutes } from '../src/server/routes/inventory.routes';
import { polizasRoutes } from '../src/server/routes/polizas.routes';
import { reportsRoutes } from '../src/server/routes/reports.routes';
import { satRoutes } from '../src/server/routes/sat.routes';
import { workspaceMembersRoutes } from '../src/server/routes/workspace-members.routes';

const routes = [
  [accountingRulesRoutes, [
    'GET /companies/empresa/accounting-rules',
    'POST /companies/empresa/accounting-rules',
    'DELETE /companies/empresa/accounting-rules/regla'
  ]],
  [accountsRoutes, [
    'PUT /accounts/dato',
    'POST /accounts/batch-import'
  ]],
  [annualTaxRoutes, [
    'GET /companies/empresa/annual-tax',
    'GET /companies/empresa/annual-tax/losses',
    'POST /companies/empresa/annual-tax/losses'
  ]],
  [bankRoutes, [
    'POST /bank-reconciliation/linea/unmatch',
    'DELETE /bank-reconciliation/linea',
    'POST /bank-reconciliation/lines',
    'POST /bank-reconciliation/auto-match'
  ]],
  [bankN1Routes, [
    'POST /companies/empresa/bank-reconciliation/n-to-1',
    'POST /companies/empresa/bank-reconciliation/import-pdf-lines'
  ]],
  [cfdiRoutes, [
    'POST /cfdis/upload',
    'POST /cfdis/batch-upload',
    'DELETE /cfdis/dato',
    'POST /cfdis/dato/verify-sat',
    'POST /companies/empresa/cfdis/verify-sat-batch',
    'POST /cfdis/unlink-reversed'
  ]],
  [companiesRoutes, [
    'PUT /companies/dato',
    'PATCH /companies/dato/period',
    'GET /companies/dato/backup'
  ]],
  [fiscalRoutes, [
    'PUT /custom-inpc'
  ]],
  [inventoryRoutes, [
    'GET /companies/empresa/inventory-cost'
  ]],
  [polizasRoutes, [
    'PUT /polizas/dato',
    'DELETE /polizas/dato'
  ]],
  [reportsRoutes, [
    'GET /diot'
  ]],
  [satRoutes, [
    'POST /sat/fiel/generate-test',
    'POST /sat/soap-download',
    'POST /sat/verify-pending'
  ]],
  [workspaceMembersRoutes, [
    'POST /workspaces/despacho/members/invite',
    'PATCH /workspaces/despacho/members/miembro/role',
    'POST /workspaces/despacho/members/miembro/revoke',
    'PUT /workspaces/despacho/members/miembro/companies'
  ]]
] as const;

const failures = [
  [new Error('Lectura no disponible'), 400],
  [new AccountingInvariantError('PERIOD_LOCKED', 'Periodo cerrado'), 409],
  [new AccountingInvariantError('COMPANY_NOT_FOUND', 'Empresa ausente'), 404]
] as const;

for (const [router, paths] of routes) {
  for (const path of paths) {
    test(path + ' responde al error sin escribir ni ocultar su causa', async () => {
      const [method, url] = path.split(' ');
      const changes = db.prepare('SELECT total_changes() AS n');
      const before = changes.get();
      for (const [error, status] of failures) {
        // La membresía se consulta después del middleware de sesión del despacho.
        const fail = () => { throw error; };
        const read = router === workspaceMembersRoutes
          ? spyOn(members, 'isWorkspaceSocioRepo').mockImplementation(fail)
          : spyOn(db, 'query').mockImplementation(fail);
        try {
          const response = await router.request(url + '?companyId=empresa', {
            method, headers: { 'X-User-Id': 'operador-prueba', 'Content-Type': 'application/json' },
            body: method === 'GET' ? undefined : JSON.stringify({ companyId: 'empresa' })
          });
          expect(read).toHaveBeenCalled();
          expect(await response.json()).toEqual({ error: error.message });
          expect(response.status).toBe(path === 'POST /cfdis/upload' && status === 400 ? 409 : status);
          expect(changes.get()).toEqual(before);
        } finally { read.mockRestore(); }
      }
    });
  }
}
