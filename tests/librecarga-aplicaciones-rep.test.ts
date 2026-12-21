import { expect, test } from 'bun:test';
import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { checkRepApplications } from '../src/lib/librecarga/rep';
import { cfdi, context, day, event, uuid } from './librecarga-fixtures';

const first = { idDocumento: uuid, numParcialidad: 1, impPagado: 100, impSaldoAnt: 116,
  impSaldoInsoluto: 16, pagoMoneda: 'MXN', monedaDr: 'MXN', fechaPago: day };
const second = { ...first, numParcialidad: 2, impPagado: 16, impSaldoAnt: 16, impSaldoInsoluto: 0 };
const app = { id: 'p-1', uuid, amount: 100, applied: 100, currency: 'MXN', rate: 1 };
const applications = [app, { ...app, id: 'p-2', amount: 16, applied: 16 }];
const p = event('rep', { applications });
const invoice = cfdi(event('sale'), { total: 116 });
const proof = (relatedDocs: typeof first[]) => cfdi(p, { tipoComprobante: 'P', relatedDocs });

test('dos parcialidades de la misma deuda se validan sin depender del orden del XML', () => {
  const wrong = { ...second, impSaldoAnt: 17, impSaldoInsoluto: 1 };
  for (const rows of [[second, first], [first, second]]) {
    expect(() => checkRepApplications(proof(rows), p, [invoice])).not.toThrow();
    expect(() => checkRepApplications(proof(rows.map(r => r === second ? wrong : r)), p, [invoice]))
      .toThrow('consecutivas');
  }
  expect(() => checkRepApplications(proof([first, second]), p, [{ ...invoice, total: 115 }])).toThrow('exceden');
  expect(() => checkRepApplications(proof([first, second]), p, [{ ...invoice, statusSat: 'CANCELADO' }])).toThrow('vigencia');
});

test('un identificador repetido bloquea pagos y REP aunque cuadren los importes', () => {
  const repeated = [app, { ...applications[1]!, id: ' P-1 ' }];
  const ctx = context();
  ctx.documents = [invoice];
  expect(() => build(event('receipt', { applications: repeated }), ctx)).toThrow('repetida');
  expect(() => checkRepApplications(proof([first, second]), event('rep', { applications: repeated }))).toThrow('repetida');
});

test('una transferencia con evidencia de aplicación no entra en cuentas por identificar', () => {
  const pending = event('payment', { support: 'mov', category: 'banco_sin_aplicacion', supplierBatch: { id: 'l', applications } });
  pending.source = 'bank:mov';
  expect(() => build(pending, context())).toThrow('sin aplicación');
});
