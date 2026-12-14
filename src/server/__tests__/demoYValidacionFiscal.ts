import { expect, test } from 'bun:test';
import { buildSampleCfdiXmlsForCompany } from '../../lib/sandbox-demo-seeder';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { buildSatAnexo24Xml } from '../../shared/sat-anexo24';
import type { Company, Poliza } from '../../shared/types';

export function probarDemoYValidacionFiscal(escenario: () => {
  company: Company;
  bankMxnId: string;
  expenseMxnId: string;
}) {
  test('Demo seeder CFDIs emit <CompNal> and <ComprNal> (zero <CompExt>) in Anexo 24', () => {
    const { company, bankMxnId, expenseMxnId } = escenario();
    const xmls = buildSampleCfdiXmlsForCompany(company.rfc, company.name, 2026, 12);
    const parsed = xmls.map((x) => parseCfdiXmlString(x));
    for (const c of parsed) {
      expect(c.uuid).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/i);
    }

    const firstUuid = parsed[0]?.uuid ?? '';
    const pol: Poliza = {
      id: 'pol_r3_1',
      companyId: company.id,
      tipo: 'DIARIO',
      folio: 1,
      fecha: '2026-12-05',
      concepto: 'Factura Demo',
      cfdiUuid: firstUuid,
      totalCargos: 52200,
      totalAbonos: 52200,
      ejercicio: 2026,
      periodo: 12,
      origin: 'ADD_AUTO',
      isBalanced: true,
      movements: [
        {
          id: 'm1',
          polizaId: 'pol_r3_1',
          accountId: bankMxnId,
          accountCode: '102-01-001',
          accountName: 'Bancos',
          referencia: '',
          concepto: 'Ingreso',
          cargo: 52200,
          abono: 0,
          cfdiUuid: firstUuid
        },
        {
          id: 'm2',
          polizaId: 'pol_r3_1',
          accountId: expenseMxnId,
          accountCode: '601-01-001',
          accountName: 'Gastos',
          referencia: '',
          concepto: 'Contraparte',
          cargo: 0,
          abono: 52200,
          cfdiUuid: firstUuid
        }
      ],
      createdAt: new Date().toISOString()
    };

    const cfdiMap = new Map(
      parsed.map((c) => [
        c.uuid.toUpperCase(),
        {
          uuid: c.uuid,
          rfcContraparte: c.receptorRfc,
          emisorRfc: c.emisorRfc,
          receptorRfc: c.receptorRfc,
          emisorNombre: c.emisorNombre,
          receptorNombre: c.receptorNombre,
          total: c.total,
          moneda: c.moneda,
          tipoCambio: c.tipoCambio,
          formaPago: c.formaPago,
          metodoPago: c.metodoPago
        }
      ])
    );

    const pl = buildSatAnexo24Xml(company, 2026, 12, 'polizas', [], [pol], { cfdiLookup: cfdiMap });
    const xf = buildSatAnexo24Xml(company, 2026, 12, 'auxiliar_folios', [], [pol], { cfdiLookup: cfdiMap });
    expect(pl.xml).toContain('<PLZ:CompNal');
    expect(pl.xml).not.toContain('<PLZ:CompExt');
    expect(xf.xml).toContain('<RepAux:ComprNal');
    expect(xf.xml).not.toContain('<RepAux:ComprExt');
  });

  test('Invalid UUID with Mexican RFC warns instead of emitting <CompExt>', () => {
    const { company, bankMxnId, expenseMxnId } = escenario();
    const badUuid = 'NOT-A-VALID-UUID';
    const pol: Poliza = {
      id: 'pol_r3_bad',
      companyId: company.id,
      tipo: 'DIARIO',
      folio: 2,
      fecha: '2026-12-10',
      concepto: 'CFDI UUID invalido',
      cfdiUuid: badUuid,
      totalCargos: 100,
      totalAbonos: 100,
      ejercicio: 2026,
      periodo: 12,
      origin: 'MANUAL',
      isBalanced: true,
      movements: [
        {
          id: 'mb1',
          polizaId: 'pol_r3_bad',
          accountId: expenseMxnId,
          accountCode: '601-01-001',
          accountName: 'Gastos',
          referencia: '',
          concepto: 'Gasto',
          cargo: 100,
          abono: 0,
          cfdiUuid: badUuid,
          rfcContraparte: 'SNM1908124L9'
        },
        {
          id: 'mb2',
          polizaId: 'pol_r3_bad',
          accountId: bankMxnId,
          accountCode: '102-01-001',
          accountName: 'Bancos',
          referencia: '',
          concepto: 'Pago',
          cargo: 0,
          abono: 100,
          cfdiUuid: null
        }
      ],
      createdAt: new Date().toISOString()
    };

    const pl = buildSatAnexo24Xml(company, 2026, 12, 'polizas', [], [pol]);
    const xf = buildSatAnexo24Xml(company, 2026, 12, 'auxiliar_folios', [], [pol]);
    expect(pl.xml).not.toContain('<PLZ:CompExt');
    expect(xf.xml).not.toContain('<RepAux:ComprExt');
    expect((pl.warnings ?? []).some((w) => w.includes('no tiene formato CFDI válido'))).toBe(true);
    expect((xf.warnings ?? []).some((w) => w.includes('no tiene formato CFDI válido'))).toBe(true);
  });
}
