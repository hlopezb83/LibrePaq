import { describe, expect, it } from 'bun:test';
import { unzipSync, strFromU8 } from 'fflate';
import { buildSatAnexo24Xml } from '../src/shared/sat-anexo24';
import {
  buildSatAnexo24CombinedMonthlyZip,
  filterBalanzaXmlClientSide,
  validateAnexo24XmlXsd
} from '../src/shared/sat-anexo24-zip';
import {
  extractThirdPartyDraft,
  resolvePadronDefaultAccounts
} from '../src/views/fiscal-bancos/usePadronProveedores';
import type { AccountWithBalance, Company, Poliza, ThirdPartyRecord } from '../src/shared/types';

const COMPANY: Company = {
  id: 'comp-1',
  name: 'Empresa Demo SA de CV',
  rfc: 'EDE200101XY9',
  regimenFiscal: '626',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z'
};

function makeAcc(overrides: Partial<AccountWithBalance>): AccountWithBalance {
  return {
    id: 'acc-1',
    companyId: 'comp-1',
    code: '102-01-001',
    name: 'Bancos Nacionales',
    parentCode: '102-00-000',
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 4,
    isAffectable: true,
    satGroupCode: '102.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 1000,
    periodCharges: 500,
    periodCredits: 200,
    finalBalance: 1300,
    ...overrides
  };
}

describe('P1-4: Anexo 24 XSD, missing satGroupCode, Mes 13 dates, N2 alignment, CT+BN ZIP', () => {
  it('flags missing satGroupCode in CT.xml instead of silently injecting 101.01', () => {
    const accounts: AccountWithBalance[] = [
      makeAcc({ id: 'a1', code: '102-01-001', satGroupCode: '' })
    ];
    const ct = buildSatAnexo24Xml(COMPANY, 2026, 10, 'catalogo', accounts);
    expect(ct.xml).toContain('CodAgrup=""');
    expect(ct.xml).not.toContain('CodAgrup="101.01"');
    expect(ct.warnings?.[0]).toContain('satGroupCode');

    const validation = validateAnexo24XmlXsd('catalogo', ct.xml);
    expect(validation.isValid).toBe(false);
    expect(validation.errors.some((e) => e.includes('CodAgrup'))).toBe(true);
  });

  it('validates that poliza Fecha matches root Anio/Mes (including Mes 13 / Dec cierre)', () => {
    const polizas: Poliza[] = [
      {
        id: 'p1',
        companyId: 'comp-1',
        tipo: 'DIARIO',
        folio: 1,
        fecha: '2026-11-30',
        ejercicio: 2026,
        periodo: 13,
        concepto: 'Póliza fuera de mes',
        cfdiUuid: null,
        origin: 'MANUAL',
        totalCargos: 100,
        totalAbonos: 100,
        isBalanced: true,
        createdAt: '2026-12-31T00:00:00Z',
        movements: [
          { id: 'm1', polizaId: 'p1', accountId: 'a1', accountCode: '102-01-001', accountName: 'Bancos', referencia: 'R1', concepto: 'C', cargo: 100, abono: 0, cfdiUuid: null },
          { id: 'm2', polizaId: 'p1', accountId: 'a2', accountCode: '201-01-001', accountName: 'Prov', referencia: 'R1', concepto: 'C', cargo: 0, abono: 100, cfdiUuid: null }
        ]
      }
    ];
    const pl = buildSatAnexo24Xml(COMPANY, 2026, 13, 'polizas', [makeAcc({})], polizas, {
      tipoSolicitud: 'AF',
      numOrden: 'ABC1234567/01'
    });
    expect(pl.xml).toContain('Mes="12"');
    const validation = validateAnexo24XmlXsd('polizas', pl.xml, { tipoSolicitud: 'AF', numOrden: 'ABC1234567/01' });
    expect(validation.isValid).toBe(false);
    expect(validation.errors.some((e) => e.includes('2026-11-30') && e.includes('2026-12'))).toBe(true);
  });

  it('aligns balanzaLevel=N2 filtering between server buildSatAnexo24Xml and client filterBalanzaXmlClientSide', () => {
    const accounts: AccountWithBalance[] = [
      makeAcc({ id: 'l1', code: '100-00-000', level: 1, isAffectable: false, satGroupCode: '100' }),
      makeAcc({ id: 'l2', code: '102-00-000', level: 2, isAffectable: false, satGroupCode: '102' }),
      makeAcc({ id: 'l3', code: '102-01-001', level: 3, isAffectable: true, satGroupCode: '102.01' }),
      makeAcc({ id: 'l4', code: '102-01-001-001', level: 4, isAffectable: true, satGroupCode: '102.01' })
    ];

    const serverAll = buildSatAnexo24Xml(COMPANY, 2026, 10, 'balanza', accounts);
    const serverN2 = buildSatAnexo24Xml(COMPANY, 2026, 10, 'balanza', accounts, [], { balanzaLevel: 'N2' });
    const clientN2 = filterBalanzaXmlClientSide(serverAll.xml, { balanzaLevel: 'N2' });

    expect(serverN2.xml).toContain('NumCta="102-00-000"');
    expect(serverN2.xml).toContain('NumCta="102-01-001"');
    expect(serverN2.xml).not.toContain('NumCta="102-01-001-001"');
    expect(clientN2).toBe(serverN2.xml);
  });

  it('packages combined CT + BN monthly ZIP with both XMLs', () => {
    const ct = buildSatAnexo24Xml(COMPANY, 2026, 10, 'catalogo', [makeAcc({})]);
    const bn = buildSatAnexo24Xml(COMPANY, 2026, 10, 'balanza', [makeAcc({})]);
    const zip = buildSatAnexo24CombinedMonthlyZip({
      company: COMPANY,
      year: 2026,
      period: 10,
      ctXml: ct.xml,
      bnXml: bn.xml
    });

    expect(zip.zipFilename).toBe('EDE200101XY9202610CT_BN.zip');
    const files = unzipSync(zip.zipBytes);
    expect(Object.keys(files).sort()).toEqual([
      'EDE200101XY9202610BN.xml',
      'EDE200101XY9202610CT.xml'
    ]);
    expect(strFromU8(files['EDE200101XY9202610CT.xml']!)).toBe(ct.xml);
    expect(strFromU8(files['EDE200101XY9202610BN.xml']!)).toBe(bn.xml);
  });
});

describe('Padrón defaults: dynamic account resolution for RESICO_SIMPLIFIED / CUSTOM catalogs', () => {
  it('resolves existing catalog accounts instead of missing 105-01-001 / 201-01-001', () => {
    const resicoAccounts: AccountWithBalance[] = [
      makeAcc({ id: 'c1', code: '105-10-001', name: 'Clientes RESICO', type: 'ACTIVO', satGroupCode: '105.01', isAffectable: true }),
      makeAcc({ id: 'p1', code: '201-10-001', name: 'Proveedores Nacionales', type: 'PASIVO', satGroupCode: '201.01', isAffectable: true }),
      makeAcc({ id: 'i1', code: '401-10-001', name: 'Ingresos por Servicios', type: 'INGRESOS', satGroupCode: '401.01', isAffectable: true }),
      makeAcc({ id: 'g1', code: '601-10-001', name: 'Gastos Generales', type: 'GASTOS', satGroupCode: '601.01', isAffectable: true })
    ];

    const provDefaults = resolvePadronDefaultAccounts(resicoAccounts, 'PROVEEDOR');
    expect(provDefaults.cuentaContrapartidaCode).toBe('201-10-001');
    expect(provDefaults.cuentaOperacionCode).toBe('601-10-001');

    const cliDefaults = resolvePadronDefaultAccounts(resicoAccounts, 'CLIENTE');
    expect(cliDefaults.cuentaContrapartidaCode).toBe('105-10-001');
    expect(cliDefaults.cuentaOperacionCode).toBe('401-10-001');

    const draft = extractThirdPartyDraft(
      {
        id: 'tp-1',
        companyId: 'comp-1',
        rfc: 'XAXX010101000',
        nombre: 'Cliente Genérico',
        rol: 'CLIENTE',
        cuentaOperacionCode: '',
        cuentaContrapartidaCode: '',
        tipoTerceroDiot: '04',
        tipoOperacionDiot: '03',
        tasaIvaDefault: 16,
        estatus69B: 'LIMPIO',
        updatedAt: '2026-01-01T00:00:00Z'
      } as ThirdPartyRecord,
      resicoAccounts
    );
    expect(draft.cuentaContrapartidaCode).toBe('105-10-001');
    expect(draft.cuentaOperacionCode).toBe('401-10-001');
  });
});
