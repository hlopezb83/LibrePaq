import { expect, test } from 'bun:test';
import { account, withBooks } from './repositorios-escenarios';
import { getPolizas, getPolizaById } from '../src/server/repositories/polizas-read';
import { createPolizaTransaction } from '../src/server/repositories/polizas-write.repo';
import { transitionPolizaReviewStatus } from '../src/server/repositories/polizas-review.repo';
import { collectPolizaCfdiUuidsRepo } from '../src/server/repositories/polizas-cfdi-links';
import { collectPolizaCfdiUuids } from '../src/lib/supabase/supabase-polizas-mappers';

for (const [mode, collect] of Object.entries({ sqlite: collectPolizaCfdiUuidsRepo, nube: collectPolizaCfdiUuids })) {
  test(mode + ' conserva la primera aparición en lista, cabecera y movimientos, incluso sin UUID principal', () => {
    expect(collect()).toEqual([]);
    const lines = [{ cfdiUuid: ' b ' }, {}, { cfdiUuid: null }, { cfdiUuid: 'd' }, { cfdiUuid: ' A' }];
    expect(collect(' c ', [' B', ' a ', 'B ', ''], lines)).toEqual(['B', 'A', 'C', 'D']);
    expect(collect(null, null, lines)).toEqual(['B', 'D', 'A']);
  });
}

test('La lista y el detalle devuelven partidas en orden, vínculos, centavos y datos de revisión', () => withBooks(company => {
  const companyId = company.id;
  const bank = account(company, '102').id;
  const cost = account(company, '601').id;
  const uuid = '11111111-2222-4333-8444-55555555555A';
  const values = [
    { accountId: cost, cargo: 0.1, abono: 0, referencia: '02', cfdiUuid: uuid },
    { accountId: cost, cargo: 0.2, abono: 0, referencia: '01' },
    { accountId: bank, cargo: 0, abono: 0.3, referencia: '00' }
  ];
  const entry = createPolizaTransaction({
    companyId, tipo: 'DIARIO', ejercicio: 2026, periodo: 10, fecha: '2026-10-08', concepto: 'Prueba centavos',
    origin: 'MANUAL', cfdiUuid: uuid.toLowerCase(), cfdiUuids: [uuid], movements: values,
    systemJobKey: 'prueba-centavos', reviewStatus: 'BORRADOR', actorRole: 'AUXILIAR'
  });
  const ids = { companyId, polizaId: entry.id };
  const list = () => getPolizas(companyId, 2026, 10);
  const detail = () => getPolizaById(entry.id, companyId);
  expect(list()).toEqual([entry]);
  expect(entry).toMatchObject({ companyId, reviewStatus: 'BORRADOR', totalCargos: 0.3, totalAbonos: 0.3,
    isBalanced: true, systemJobKey: 'prueba-centavos', cfdiUuid: uuid, cfdiUuids: [uuid], movements: values });
  expect(getPolizaById(entry.id, 'otra')).toBeNull();
  expect(getPolizas(companyId, 2026, 9)).toEqual([]);
  const reviewed = transitionPolizaReviewStatus({ ...ids, actorRole: 'AUXILIAR', actorLabel: 'Revisor', targetStatus: 'REVISADA' });
  expect(reviewed.reviewedBy).toBe('Revisor');
  expect(reviewed.reviewedAt).toBeTruthy();
  expect(reviewed.approvedAt).toBeNull();
  expect(() => transitionPolizaReviewStatus({ ...ids, actorRole: 'AUXILIAR', actorLabel: 'Revisor', targetStatus: 'APROBADA' }))
    .toThrow('CONTADOR');
  expect(detail()).toEqual(reviewed);
  const approved = transitionPolizaReviewStatus({ ...ids, actorRole: 'CONTADOR', actorLabel: 'Contador', targetStatus: 'APROBADA' });
  expect(approved).toEqual({ ...reviewed, reviewStatus: 'APROBADA', approvedBy: 'Contador', approvedAt: expect.any(String) });
  expect(list()).toEqual([approved]);
  expect(detail()).toEqual(approved);
  expect(getPolizas(companyId, 2026, 10, [entry.id])).toEqual([approved]);
  expect(getPolizas(companyId, 2026, 10, [])).toEqual([]);
}));
