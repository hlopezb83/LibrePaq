import type { Database } from 'bun:sqlite';
import { sembrarGastos } from './initial-expenses.seed';

function prepararPolizas(db: Database) {
  const insertPoliza = db.prepare(`
    INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid, origin, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertMov = db.prepare(`
    INSERT INTO poliza_movements (id, poliza_id, account_id, account_code, account_name, referencia, concepto, cargo, abono, cfdi_uuid)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  return { insertPoliza, insertMov };
}

export type AsientosPreparados = ReturnType<typeof prepararPolizas>;

export function seedInitialPolizasOnDb(db: Database, c1Id: string, now: string): void {
  const { insertPoliza, insertMov } = prepararPolizas(db);
  insertPoliza.run(
    'pol_01',
    c1Id,
    'INGRESO',
    1,
    '2026-10-03',
    2026,
    10,
    'Cobro Factura FAC-1041 Licenciamiento Software Contable - Corporativo Alfa',
    '8A4F92E1-10B4-4C7A-9E12-718293A4B5C1',
    'ADD_AUTO',
    now
  );
  insertMov.run(
    'mov_01_1',
    'pol_01',
    `${c1Id}_102-01-001`,
    '102-01-001',
    'BBVA Empresarial MXN Cta 01948271',
    'FAC-1041',
    'Depósito SPEI Corporativo Alfa',
    371200,
    0,
    '8A4F92E1-10B4-4C7A-9E12-718293A4B5C1'
  );
  insertMov.run(
    'mov_01_2',
    'pol_01',
    `${c1Id}_401-01-001`,
    '401-01-001',
    'Ventas y Servicios de Software / SaaS Tasa 16%',
    'FAC-1041',
    'Licenciamiento Anual Software Contable LibrePaq',
    0,
    320000,
    '8A4F92E1-10B4-4C7A-9E12-718293A4B5C1'
  );
  insertMov.run(
    'mov_01_3',
    'pol_01',
    `${c1Id}_208-01-001`,
    '208-01-001',
    'IVA Trasladado Cobrado 16%',
    'FAC-1041',
    'IVA 16% Cobrado FAC-1041',
    0,
    51200,
    '8A4F92E1-10B4-4C7A-9E12-718293A4B5C1'
  );

  insertPoliza.run(
    'pol_02',
    c1Id,
    'EGRESO',
    1,
    '2026-10-07',
    2026,
    10,
    'Pago Infraestructura Cloud AWS México Octubre 2026 (AWS-99201)',
    '3C91D8A4-55E2-4F19-8B20-901234F5E6D2',
    'ADD_AUTO',
    now
  );
  insertMov.run(
    'mov_02_1',
    'pol_02',
    `${c1Id}_501-01-001`,
    '501-01-001',
    'Costo de Infraestructura Cloud y Servidores',
    'AWS-99201',
    'Servicios EC2, RDS y S3 Octubre 2026',
    68000,
    0,
    '3C91D8A4-55E2-4F19-8B20-901234F5E6D2'
  );
  insertMov.run(
    'mov_02_2',
    'pol_02',
    `${c1Id}_118-01-001`,
    '118-01-001',
    'IVA Acreditable Pagado 16%',
    'AWS-99201',
    'IVA Acreditable 16% AWS-99201',
    10880,
    0,
    '3C91D8A4-55E2-4F19-8B20-901234F5E6D2'
  );
  insertMov.run(
    'mov_02_3',
    'pol_02',
    `${c1Id}_102-01-001`,
    '102-01-001',
    'BBVA Empresarial MXN Cta 01948271',
    'AWS-99201',
    'Transferencia pago AWS México',
    0,
    78880,
    '3C91D8A4-55E2-4F19-8B20-901234F5E6D2'
  );
  sembrarGastos({ insertPoliza, insertMov }, c1Id, now);
}
