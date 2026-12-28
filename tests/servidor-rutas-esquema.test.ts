import { maskEmailValue, maskEmailsInMetadata } from '../src/server/routes/workspace-members.routes';
import { PolizaMovementSchema } from '../src/server/validators';
import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { ensureBaseTables } from '../src/server/db-ddl';
import { seedInitialPolizasOnDb } from '../src/server/seeds/initial-polizas.seed';
import { adminRoutes } from '../src/server/routes/admin.routes';
import { bankRoutes } from '../src/server/routes/bank.routes';
import { cfdiRoutes } from '../src/server/routes/cfdi.routes';
import { companiesRoutes } from '../src/server/routes/companies.routes';
import { fiscalRoutes } from '../src/server/routes/fiscal.routes';
import { polizasRoutes } from '../src/server/routes/polizas.routes';
import { workspaceMembersRoutes } from '../src/server/routes/workspace-members.routes';

test('Conserva las rutas, métodos y orden de registro de los siete módulos de la API local',()=>{
  const routes = [
    adminRoutes, bankRoutes, cfdiRoutes, companiesRoutes, fiscalRoutes, polizasRoutes, workspaceMembersRoutes
  ].map(router=>router.routes.map(route=>route.method+' '+route.path));
  expect(routes).toEqual([
    [
      "GET /admin/broadcast/active",
      "ALL /admin/*",
      "GET /admin/metrics",
      "GET /admin/companies",
      "GET /admin/users",
      "GET /admin/sat-health",
      "GET /admin/companies/:id/detail",
      "DELETE /admin/companies/:id",
      "PATCH /admin/users/:id/status",
      "POST /admin/broadcast",
      "DELETE /admin/broadcast",
      "GET /admin/audit-logs",
      "POST /admin/audit-logs",
      "GET /admin/companies/paginated",
      "GET /admin/users/paginated",
      "GET /admin/audit-logs/paginated",
      "PATCH /admin/users/:id/role",
      "GET /admin/workspaces/:workspaceId/quota",
      "PUT /admin/workspaces/:workspaceId/quota",
      "GET /admin/alerts",
      "POST /admin/alerts/scan",
      "PATCH /admin/alerts/:id/status",
    ],
    [
      "GET /bank-reconciliation",
      "POST /bank-reconciliation/lines",
      "POST /bank-reconciliation/auto-match",
      "POST /bank-reconciliation/:lineId/create-poliza",
      "POST /bank-reconciliation/:lineId/unmatch",
      "POST /bank-reconciliation/:lineId/manual-match",
      "DELETE /bank-reconciliation/:lineId",
      "PUT /bank-reconciliation/closure-balance",
    ],
    [
      "GET /workspace/monitor",
      "GET /workspace/count",
      "GET /journal/index",
      "GET /journal/rows",
      "GET /vault/index",
      "GET /vault/rows",
      "GET /cfdis",
      "POST /cfdis/upload",
      "POST /cfdis/batch-upload",
      "POST /cfdis/batch-auto-poliza",
      "POST /cfdis/:id/auto-poliza",
      "DELETE /cfdis/:id",
      "GET /cfdis/:id/xml",
      "POST /cfdis/:id/verify-sat",
      "POST /companies/:companyId/cfdis/verify-sat-batch",
      "POST /cfdis/unlink-reversed",
    ],
    [
      "ALL /companies*",
      "GET /companies",
      "GET /companies/:id",
      "POST /companies",
      "PUT /companies/:id",
      "DELETE /companies/:id",
      "PATCH /companies/:id/period",
      "GET /companies/:id/backup",
      "POST /companies/restore",
    ],
    [
      "POST /fiscal-dossier", // Límite del cuerpo antes de interpretar el PDF
      "POST /fiscal-dossier",
      "POST /fiscal-dossier-team", // Mismo límite antes del control de titularidad
      "POST /fiscal-dossier-team",
      "GET /third-parties",
      "POST /third-parties",
      "DELETE /third-parties/:id",
      "GET /fiscal-workpaper/parameters",
      "PUT /fiscal-workpaper/parameters",
      "GET /period-locks",
      "POST /period-locks",
      "GET /fixed-assets",
      "POST /fixed-assets",
      "PUT /fixed-assets/:id",
      "POST /fixed-assets/:id/baja",
      "DELETE /fixed-assets/:id",
      "POST /fixed-assets/depreciation-poliza",
      "GET /fiscal-workpaper",
      "POST /fiscal-workpaper/provision-poliza",
      "POST /fiscal-workpaper/exchange-poliza",
      "GET /companies/:companyId/cxc-cxp",
      "GET /custom-inpc",
      "PUT /custom-inpc",
      "DELETE /custom-inpc",
    ],
    [
      "GET /polizas",
      "GET /polizas/:id/bank-impact",
      "POST /polizas",
      "PUT /polizas/:id",
      "DELETE /polizas/:id",
      "PATCH /polizas/:id/review-status",
      "POST /polizas/close-year",
      "POST /polizas/reclassify-account",
      "GET /poliza-templates",
      "POST /poliza-templates",
      "PUT /poliza-templates/:id",
      "DELETE /poliza-templates/:id",
      "GET /business-segments",
      "POST /business-segments",
      "PUT /business-segments/:id",
      "DELETE /business-segments/:id",
      "GET /reports/by-segment",
    ],
    [
      "ALL /*",
      "GET /workspaces/:workspaceId/members",
      "POST /workspaces/:workspaceId/members/invite",
      "PATCH /workspaces/:workspaceId/members/:memberId/role",
      "POST /workspaces/:workspaceId/members/:memberId/revoke",
      "PUT /workspaces/:workspaceId/members/:memberId/companies",
      "POST /workspaces/invites/accept",
      "GET /companies/:companyId/effective-role",
      "GET /companies/:companyId/audit-logs",
      "POST /companies/:companyId/audit-logs",
    ],
  ]);
});

test('Instalación y actualización en memoria preservan el esquema de referencia y los asientos semilla',()=>{
  const db=new Database(':memory:');
  try {
    ensureBaseTables(db);
    const schema=()=>db.query("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
    const clean=schema();
    ensureBaseTables(db);
    expect(schema()).toEqual(clean);
    seedInitialPolizasOnDb(db,'demo','2026-10-10T12:00:00Z');
    const ledgers=db.query('SELECT * FROM polizas ORDER BY id').all();
    const lines=db.query('SELECT * FROM poliza_movements ORDER BY id').all();
    expect(ledgers.length).toBe(4);
    expect(lines.length).toBe(12);
    expect(db.query('SELECT poliza_id FROM poliza_movements GROUP BY poliza_id HAVING round(sum(cargo-abono),2)<>0').all()).toEqual([]);
    const totals = db.query(
      'SELECT poliza_id, round(sum(cargo)*100) AS cents FROM poliza_movements GROUP BY poliza_id ORDER BY poliza_id'
    ).all();
    expect(totals).toEqual([
      { poliza_id:'pol_01', cents:37120000 },
      { poliza_id:'pol_02', cents:7888000 },
      { poliza_id:'pol_03', cents:5220000 },
      { poliza_id:'pol_04', cents:9500000 },
    ]);
  } finally {db.close();}
});

test('Bitácora de cuentas de consulta enmascara direcciones en campos y listas anidadas',()=>{
  const address='ana@example.invalid';
  const masked='a***@e***.invalid';
  expect(maskEmailValue(address)).toBe(masked);
  expect(maskEmailValue('no asignado')).toBe('***');
  expect(maskEmailsInMetadata({correo:address,evento:[{nota:'Alta de '+address,total:3}]}))
    .toEqual({correo:masked,evento:[{nota:'Alta de '+masked,total:3}]});
});

test('El contrato de partida no admite cargo o abono negativo',()=>{
  const row={accountId:' 123 ',cargo:102.01};
  expect(PolizaMovementSchema.parse(row)).toMatchObject({accountId:'123',cargo:102.01,abono:0});
  expect(PolizaMovementSchema.safeParse({...row,cargo:-0.01}).success).toBe(false);
  expect(PolizaMovementSchema.safeParse({...row,abono:-0.01}).success).toBe(false);
});
