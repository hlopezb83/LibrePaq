import { describe, expect, test } from 'bun:test';
import type { AccountWithBalance } from '../src/shared/types';
import { computeDashboardTrialBalanceSummary } from '../src/lib/services/dashboard.helpers';
import { parseAnexo24PolizasXmlGroups } from '../src/lib/services/poliza-anexo24-pl-parser';
import { parseContpaqiTxtGroups } from '../src/lib/services/poliza-import-formats';
import { buildPolizaImportPreview } from '../src/lib/services/poliza-import-parser';

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc_102',
    companyId: 'comp_m',
    code: '102-01-001',
    name: 'BBVA Operativa',
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 2,
    isAffectable: true,
    satGroupCode: '102.01',
    currency: 'MXN',
    initialBalance: 1000,
    initialBalanceComputed: 1000,
    periodCharges: 500,
    periodCredits: 0,
    finalBalance: 1500
  },
  {
    id: 'acc_301',
    companyId: 'comp_m',
    code: '301-01-001',
    name: 'Capital Social',
    parentCode: null,
    type: 'CAPITAL',
    nature: 'ACREEDORA',
    level: 2,
    isAffectable: true,
    satGroupCode: '301.01',
    currency: 'MXN',
    initialBalance: 1000,
    initialBalanceComputed: 1000,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 1000
  },
  {
    id: 'acc_401',
    companyId: 'comp_m',
    code: '401-01-001',
    name: 'Ingresos',
    parentCode: null,
    type: 'INGRESOS',
    nature: 'ACREEDORA',
    level: 2,
    isAffectable: true,
    satGroupCode: '401.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 500,
    finalBalance: 500
  }
];

describe('Sprint 3 — CONTPAQi Migration Parsers & Validation', () => {
  test('parseAnexo24PolizasXmlGroups parses PL.xml preserving CompNal UUIDs and Debe/Haber', () => {
    const plXml = `<?xml version="1.0" encoding="UTF-8"?>
<PLZ:Polizas xmlns:PLZ="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/PolizasPeriodo" Version="1.3" RFC="EPA2001019K2" Mes="10" Anio="2026" TipoSolicitud="AF" NumOrden="ABC1234567/01">
  <PLZ:Poliza NumUnIdenPol="I-12" Fecha="2026-10-15" Concepto="Cobro factura">
    <PLZ:Transaccion NumCta="102-01-001" DesCta="BBVA" Concepto="Depósito" Debe="500.00" Haber="0.00">
      <PLZ:CompNal UUID_CFDI="11111111-2222-4333-8444-555555555555" RFC="CLI900101AA1" MontoTotal="500.00"/>
    </PLZ:Transaccion>
    <PLZ:Transaccion NumCta="401-01-001" DesCta="Ingresos" Concepto="Venta" Debe="0.00" Haber="500.00"/>
  </PLZ:Poliza>
</PLZ:Polizas>`;

    const errors: string[] = [];
    const groups = parseAnexo24PolizasXmlGroups(plXml, errors);
    expect(errors).toHaveLength(0);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.tipo).toBe('INGRESO');
    expect(groups[0]!.folio).toBe('12');
    expect(groups[0]!.periodo).toBe(10);
    expect(groups[0]!.rows[0]!.uuid).toBe('11111111-2222-4333-8444-555555555555');

    const preview = buildPolizaImportPreview({
      fileName: 'EPA2001019K2202610PL.xml',
      textContent: plXml,
      affectableAccounts: sampleAccounts,
      lockedPeriods: new Set()
    });
    expect(preview.validCount).toBe(1);
    expect(preview.polizas[0]!.isBalanced).toBe(true);
    expect(preview.polizas[0]!.movements[0]!.cfdiUuid).toBe('11111111-2222-4333-8444-555555555555');
  });

  test('parseContpaqiTxtGroups attaches AD/UUID association lines to movements', () => {
    const txtLines = [
      'P\t20261020\t1\t5\tCobro cliente TXT',
      'M\t102-01-001\tREF-5\t0\t500.00\tBanco',
      'M\t401-01-001\tREF-5\t1\t500.00\tIngreso',
      'AD\taaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    ];
    const groups = parseContpaqiTxtGroups(txtLines);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rows[0]!.uuid).toBe('AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE');
  });

  test('computeDashboardTrialBalanceSummary validates balanced migrated accounts', () => {
    const summary = computeDashboardTrialBalanceSummary(sampleAccounts);
    expect(summary.isBalanced).toBe(true);
    expect(summary.difference).toBe(0);
    expect(summary.totalCargos).toBe(500);
    expect(summary.totalAbonos).toBe(500);
  });
});
