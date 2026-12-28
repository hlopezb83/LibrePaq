import { expect, test, spyOn } from 'bun:test';
import { db } from '../src/server/connection';
import { createCompanyRecord } from '../src/server/repositories/companies.repo';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { createPolizaTransaction } from '../src/server/repositories/polizas-write.repo';
import { polizasRoutes } from '../src/server/routes/polizas.routes';
import { consultarCruces, conRiesgo } from '../src/lib/aviso-cruces';
import * as client from '../src/lib/api/api-helpers';
import * as mode from '../src/lib/supabase';
import * as bankScope from '../src/server/repositories/bank-match-cleanup';

test('SQLite consulta el componente bancario entre pólizas y periodos sin tocar vínculos ni permisos', async () => {
  const actor = 'qa-' + crypto.randomUUID();
  const setup = () => createCompanyRecord({
    userId: actor, name: 'Ensayo', rfc: 'LPA' + crypto.randomUUID().slice(0, 6).toUpperCase() + 'AA1',
    regimenFiscal: '601', codigoPostal: '64000', currentYear: 2026, currentPeriod: 8, catalogPreset: 'SAT_STANDARD'
  });
  db.exec('SAVEPOINT aviso_cruces');
  try {
    const company = setup().id;
    const other = setup().id;
    const accounts = getAccounts(company).filter(a => a.isAffectable && a.currency !== 'USD');
    const bank = accounts.find(a => a.code.startsWith('102'))!;
    const customer = accounts.find(a => a.code.startsWith('105'))!;
    function entry(month: number) {
      return createPolizaTransaction({ companyId: company, ejercicio: 2026, periodo: month, tipo: 'INGRESO',
        fecha: '2026-0' + month + '-14', concepto: 'Ensayo', cfdiUuid: null, origin: 'MANUAL',
        movements: [{accountId: bank.id, cargo: 15, abono: 0}, {accountId: bank.id, cargo: 25, abono: 0},
          {accountId: customer.id, cargo: 0, abono: 40}] });
    }
    const a = entry(8), b = entry(9), free = entry(8);
    const direct = a.movements[0]!.id, first = a.movements[1]!.id, second = b.movements[1]!.id;
    const line = db.prepare(`INSERT INTO bank_statement_lines
      (id,company_id,account_id,fecha,ejercicio,periodo,referencia,descripcion,abono_banco,matched_movement_id)
      VALUES(?,?,?,'2026-08-14',2026,8,'QA','Prueba',?,?)`);
    line.run(actor + '1', company, bank.id, 15, direct);
    line.run(actor + '2', company, bank.id, 30, first);
    line.run(actor + '3', company, bank.id, 20, second);
    const link = db.prepare(`INSERT INTO bank_statement_matches
      (id,company_id,bank_line_id,movement_id,poliza_id,matched_amount) VALUES (?,?,?,?,?,?)`);
    link.run(actor + 'm1', company, actor + '2', first, a.id, 25);
    link.run(actor + 'm2', company, actor + '2', second, b.id, 5);
    link.run(actor + 'm3', company, actor + '3', second, b.id, 20);
    const path = '/polizas/' + a.id + '/bank-impact?companyId=';
    const request = (user: string, expected = user, co = company) => polizasRoutes.request(path + co,
      { headers: { 'X-User-Id': user, 'X-Expected-Actor': expected } });
    const writes = () => db.query('SELECT total_changes() AS n').get();
    const before = writes();
    db.exec('PRAGMA query_only = ON');
    expect((await request('otro')).status).toBe(403);
    expect((await request(actor, 'otro')).status).toBe(401);
    expect((await request(actor, actor, other)).status).toBe(404);
    const local = spyOn(mode, 'isCloudBackendActive').mockReturnValue(false);
    const route = spyOn(client, 'fetchWithTimeout').mockImplementation(async (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set('X-User-Id', actor);
      return polizasRoutes.request(String(url).replace(/^\/api/, ''), { headers });
    });
    try {
      const inspect = (journal: string) => consultarCruces({ actor, company, journal });
      const linked = await inspect(a.id);
      expect(linked).toMatchObject({ status: 'verified', individual: 1, grouped: 2, otherJournals: 1 });
      expect(conRiesgo(linked)).toBeTrue();
      expect(await inspect(a.id)).toEqual(linked);
      expect(conRiesgo(await inspect(free.id))).toBeFalse();
      const unavailable = spyOn(bankScope, 'bankMatchScopeForPoliza').mockImplementation(() => {
        throw new Error('Consulta interrumpida');
      });
      try {
        const response = await request(actor);
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({ error: 'No se pudieron verificar los cruces de la póliza.' });
      } finally { unavailable.mockRestore(); }
      expect(writes()).toEqual(before);
    } finally { local.mockRestore(); route.mockRestore(); }
  } finally {
    db.exec('PRAGMA query_only = OFF; ROLLBACK TO aviso_cruces; RELEASE aviso_cruces');
  }
});
