import type { BankDocument } from '../src/lib/librecarga/recepcion-bancaria';
import type { Poliza } from '../src/shared/types';
import { SAMPLE_ACCOUNT, SAMPLE_RECON } from './fiscal-bancos-datos';
import { makeCfdi } from './cfdi-escenarios';

const account = { ...SAMPLE_ACCOUNT, name: 'Banco de prueba •1234', code: '102-01-005' };
const company = account.companyId;
const id = '12345678-1111-4222-8111-111111111111';
const digest = 'a'.repeat(64);
const bankId = '12345678-2222-4222-8111-111111111111';
export const scope = { actor: 'tester', company, account: account.id, year: 2026, month: 10 };
export const receipt: BankDocument = {
  company, bankId, bank: 'BBVA', last4: '1234', hasMapping: true, accountId: account.id, accountCode: account.code,
  canImport: false, integrated: true, posted: 0, id, version: 3, status: 'verified', currency: 'MXN',
  support: 'sha256:' + digest, objectName: bankId + '/' + id + '/' + digest + '.pdf', count: 3,
  opening: 0, closing: 910, from: '2026-10-01', to: '2026-10-31', receivedAt: '2026-11-01T00:00:00Z',
};
const line = { ...SAMPLE_RECON.statementLines[0]!, referencia: '00001234', descripcion: 'SPEI ENVIADO' };
export const data = { ...SAMPLE_RECON, account, bookMovements: [],
  summary: { ...SAMPLE_RECON.summary, saldoFinalLibros: 0, movimientosPendientesBanco: 5, movimientosPendientesLibros: 0 },
  statementLines: [
    { ...line, id: 'old1', referencia: '001', periodo: 9, fecha: '2026-09-01', cargoBanco: 12 },
    { ...line, id: 'old2', referencia: '002', periodo: 9, fecha: '2026-09-02', cargoBanco: 0, abonoBanco: 12 },
    { ...line, id: 'in1', referencia: '003', fecha: '2026-10-01', cargoBanco: 0, abonoBanco: 960 },
    { ...line, id: 'in2', referencia: '004', fecha: '2026-10-03', cargoBanco: 0, abonoBanco: 200 },
    line,
  ] };
export const source = data.statementLines.slice(2).map((row, i) => ({
  id: '12345678-3333-4222-8111-11111111111' + i, date: row.fecha, amount: row.abonoBanco - row.cargoBanco,
  reference: row.referencia, description: row.descripcion, page: i + 1,
}));
export const invoice = makeCfdi({ serie: '', folio: 'F123', fecha: line.fecha,
  emisorNombre: 'Servicios Litoral', total: 250, polizaId: 'egreso' });
export const entry: Poliza = {
  companyId: company, id: 'egreso', ejercicio: 2026, periodo: 10, folio: 9, tipo: 'EGRESO', fecha: line.fecha,
  concepto: 'Pago', cfdiUuid: invoice.uuid, origin: 'ADD_AUTO', reviewStatus: 'APROBADA', createdAt: line.fecha,
  isBalanced: true, totalAbonos: 250, totalCargos: 250,
  movements: [0, 1].map(i => ({ polizaId: 'egreso', id: 'm' + i, cfdiUuid: invoice.uuid,
    accountCode: '999-99-999', accountName: 'Pendientes', accountId: 'tmp', referencia: 'F123',
    concepto: 'Servicio', cargo: i ? 0 : 250, abono: i ? 250 : 0 })),
};
