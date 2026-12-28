import { expect, test } from 'bun:test';
import { db } from '../src/server/connection';
import { batchGenerateAutoPolizasFromCfdiIds, generateAutoPolizaFromCfdiId, getCfdiById,
  getCfdiDocuments, insertParsedCfdiRecord } from '../src/server/repositories/cfdi.repo';
import { createPolizaTransaction, updatePolizaTransaction } from '../src/server/repositories/polizas-write.repo';
import { readVaultIndex } from '../src/server/repositories/vault-index';
import { monitorCounts, workspaceCount } from '../src/server/repositories/workspace-count';
import { defaultVaultQuery } from '../src/shared/vault-query';
import type { Company } from '../src/shared/types';
import { account, withBooks } from './repositorios-escenarios';

const original = 'AAAAAAAA-1111-4111-8111-111111111111';
const replacement = 'BBBBBBBB-2222-4222-8222-222222222222';
const invoice = 'CCCCCCCC-3333-4333-8333-333333333333';
const customer = 'CLI010101AA1';
const applied = `<p:DoctoRelacionado IdDocumento="${invoice}" NumParcialidad="1"/>`;

function receipt(company: Company, uuid: string, edit: (xml: string) => string = x => x) {
  const first = uuid === original;
  const total = first ? 123.45 : 123.42;
  const link = first ? '' : `<c:CfdiRelacionados TipoRelacion="04"><c:CfdiRelacionado UUID="${original.toLowerCase()}"/></c:CfdiRelacionados>`;
  const xmlRaw = edit(`<?xml version="1.0"?>
    <c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:p="http://www.sat.gob.mx/Pagos20"
      xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" TipoDeComprobante="P">
      ${link}<c:Emisor Rfc="${company.rfc}"/><c:Receptor Rfc="${customer}"/>
      <c:Complemento><p:Pagos><p:Pago FechaPago="2026-08-14T12:00:00" MonedaP="MXN" FormaDePagoP="03" Monto="${total}">
        ${applied}</p:Pago></p:Pagos><t:TimbreFiscalDigital UUID="${uuid}"/></c:Complemento>
    </c:Comprobante>`);
  return insertParsedCfdiRecord(company, {
    uuid, serie: 'P', folio: first ? '21' : '187', fecha: first ? '2026-08-19' : '2026-12-28',
    fechaPago: '2026-08-14', tipoComprobante: 'P', emisorRfc: company.rfc, emisorNombre: company.name,
    receptorRfc: customer, receptorNombre: 'Cliente', conceptoPrincipal: 'Pago', claveProdServ: '84111506',
    moneda: 'MXN', tipoCambio: 1, subtotal: total, descuento: 0, ivaTrasladado: 0, isrRetenido: 0, ivaRetenido: 0,
    total, metodoPago: 'PUE', formaPago: '03', usoCfdi: 'CP01', uuidRelacionado: invoice, xmlRaw
  });
}

function journal(company: Company, cfdiUuid: string) {
  return {
    companyId: company.id, ejercicio: 2026, periodo: 8, tipo: 'INGRESO' as const, fecha: '2026-08-14',
    concepto: 'Pago', cfdiUuid, origin: 'MANUAL' as const,
    movements: [
      { accountId: account(company, '102').id, referencia: 'Pago', cargo: 123.42, abono: 0 },
      { accountId: account(company, '105').id, referencia: 'Pago', cargo: 0, abono: 123.42 }
    ]
  };
}

test('SQLite reconoce cambios de monto y fecha de emisión en ambas rutas de Bóveda sin cambiar el SAT', () => {
  withBooks(company => {
    const old = receipt(company, original);
    const next = receipt(company, replacement);
    const filter = defaultVaultQuery(2026, 8);
    for (const search of ['P187', 'P-187', replacement.toLowerCase()]) {
      const year = { ...filter, month: 12, scope: 'ALL' as const, search };
      expect(readVaultIndex(company.id, year).ids).toEqual([next.id]);
      expect(readVaultIndex(company.id, { ...year, sort: 'fecha' }).ids).toEqual([next.id]);
      expect(readVaultIndex(company.id, { ...year, scope: 'CURRENT' }).ids).toEqual([]);
      expect(readVaultIndex(company.id, { ...filter, search }).ids).toEqual([next.id]);
    }
    const small = readVaultIndex(company.id, filter);
    expect(small.pending).toEqual([next.id]);
    expect(small.first?.find(d => d.id === old.id)).toMatchObject({
      statusSat: 'VIGENTE', polizaId: null, repSustituto: { uuid: replacement, folio: 'P187', polizaId: null }
    });
    const paged = readVaultIndex(company.id, { ...filter, sort: 'total', tab: 'PENDING' });
    expect(paged.first).toBeUndefined();
    expect(paged.ids).toEqual([next.id]);
    expect(paged.pending).toEqual([next.id]);
    expect(workspaceCount(company.id, 'pending', 2026, 8, '')).toBe(1);
    expect(workspaceCount(company.id, 'pending', 2026, 12, '')).toBe(0);
    expect(monitorCounts(company.id)).toEqual({ total: 2, pending: 1 });
    const saved = createPolizaTransaction(journal(company, replacement));
    expect(getCfdiDocuments(company.id, { ids: [old.id] })[0]?.repSustituto)
      .toMatchObject({ polizaId: saved.id, polizaFolio: 'INGRESO-1' });
    expect(monitorCounts(company.id)).toEqual({ total: 2, pending: 0 });
    withBooks(other => {
      receipt(other, original);
      expect(getCfdiDocuments(other.id)[0]?.repSustituto).toBeUndefined();
    });
  });
});

test('SQLite rechaza sustituciones aparentes, XML inválido y sustitutos cancelados', () => {
  withBooks(company => {
    const old = receipt(company, original);
    const next = receipt(company, replacement);
    const raw = next.xmlRaw;
    const lookup = () => getCfdiDocuments(company.id, { ids: [old.id] })[0]?.repSustituto;
    for (const xml of [
      raw.replace('TipoRelacion="04"', 'TipoRelacion="01"'), raw.replace(customer, 'OTR010101AA1'),
      raw.replace(company.rfc, 'OTR010101AA1'), raw.replace(replacement, crypto.randomUUID()),
      raw.replace('2026-08-14', '2026-08-15'), raw.replace('MonedaP="MXN"', 'MonedaP="USD"'),
      raw.replace(invoice, crypto.randomUUID()), raw.replace('NumParcialidad="1"', 'NumParcialidad="2"'),
      raw.replace(applied, applied + applied), raw.replace('</c:Comprobante>', ''),
      raw.replace('<c:CfdiRelacionados', '<c:Addenda><c:CfdiRelacionados').replace('</c:CfdiRelacionados>', '</c:CfdiRelacionados></c:Addenda>')
    ]) {
      db.prepare('UPDATE cfdi_documents SET xml_raw=? WHERE id=?').run(xml, next.id);
      expect(lookup()).toBeUndefined();
    }
    db.prepare("UPDATE cfdi_documents SET xml_raw=?,status_sat='CANCELADO' WHERE id=?").run(raw, next.id);
    expect(lookup()).toBeUndefined();
    db.prepare("UPDATE cfdi_documents SET status_sat='VIGENTE',tipo_cambio_invalido=1 WHERE id=?").run(next.id);
    expect(lookup()).toBeUndefined();
    db.prepare('UPDATE cfdi_documents SET tipo_cambio_invalido=0 WHERE id=?').run(next.id);
    expect(lookup()?.uuid).toBe(replacement);
    receipt(company, crypto.randomUUID().toUpperCase());
    expect(lookup()).toEqual({ uuid: '', folio: 'Varios REP por revisar', polizaId: null });
    expect(() => createPolizaTransaction(journal(company, replacement))).toThrow(/varios REP/);
  });
});

test('SQLite excluye el original de lotes y rechaza nuevos vínculos por cabecera o partida', () => {
  withBooks(company => {
    const old = receipt(company, original);
    const next = receipt(company, replacement);
    for (const groupingMode of ['BY_DAY', 'PER_CFDI'] as const) {
      const result = batchGenerateAutoPolizasFromCfdiIds([old.id], { groupingMode });
      expect(result).toMatchObject({ skipped: 1, created: 0, failed: 0 });
    }
    const input = journal(company, original);
    expect(() => createPolizaTransaction(input)).toThrow(/REP sustituto/);
    // Una validación rechazada no deja un cursor abierto para la siguiente consulta.
    const index = readVaultIndex(company.id, defaultVaultQuery(2026, 8));
    expect(index.pending).toEqual([next.id]);
    expect(index.first?.find(d => d.id === old.id)?.repSustituto?.uuid).toBe(replacement);
    expect(() => createPolizaTransaction({ ...input, cfdiUuid: null,
      movements: input.movements.map(m => ({ ...m, cfdiUuid: original })) })).toThrow(/REP sustituto/);
    expect(() => generateAutoPolizaFromCfdiId(old.id, { counterAccountCode: account(company, '102').code }))
      .toThrow(/REP sustituto/);
    expect(workspaceCount(company.id, 'journals', 2026, 8, '')).toBe(0);
  });
});

test('SQLite permite renovar el soporte en la misma póliza, nunca en otra con el original asociado', () => {
  withBooks(company => {
    const old = receipt(company, original);
    const existing = createPolizaTransaction(journal(company, original));
    const next = receipt(company, replacement);
    expect(() => createPolizaTransaction(journal(company, replacement))).toThrow(/REP sustituto/);
    expect(getCfdiById(old.id)?.polizaId).toBe(existing.id);
    expect(getCfdiById(next.id)?.polizaId).toBeNull();
    expect(updatePolizaTransaction(existing.id, journal(company, original))).toBe(true);
    const both = journal(company, original);
    expect(() => updatePolizaTransaction(existing.id, { ...both, cfdiUuids: [original, replacement] }))
      .toThrow(/REP sustituto/);
    expect(() => updatePolizaTransaction(existing.id, { ...both,
      movements: both.movements.map(m => ({ ...m, cfdiUuid: replacement.toLowerCase() })) }))
      .toThrow(/REP sustituto/);
    expect(getCfdiById(old.id)?.polizaId).toBe(existing.id);
    expect(getCfdiById(next.id)?.polizaId).toBeNull();
    expect(updatePolizaTransaction(existing.id, journal(company, replacement))).toBe(true);
    expect(getCfdiById(old.id)?.polizaId).toBeNull();
    expect(getCfdiById(next.id)?.polizaId).toBe(existing.id);
    expect(updatePolizaTransaction(existing.id, journal(company, replacement))).toBe(true);
    expect(() => createPolizaTransaction(journal(company, replacement))).toThrow(/REP sustituto/);
    expect(workspaceCount(company.id, 'journals', 2026, 8, '')).toBe(1);
    const other = createPolizaTransaction(journal(company, invoice));
    expect(() => updatePolizaTransaction(other.id, journal(company, replacement))).toThrow(/REP sustituto/);
    expect(db.query('SELECT cfdi_uuid FROM poliza_cfdis WHERE poliza_id=?').all(other.id))
      .toEqual([{ cfdi_uuid: invoice }]);
    expect(() => updatePolizaTransaction(existing.id, journal(company, original))).toThrow(/REP sustituto/);
    expect(getCfdiById(next.id)?.polizaId).toBe(existing.id);
  });
});
