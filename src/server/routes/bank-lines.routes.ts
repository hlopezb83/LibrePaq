import { Hono } from 'hono';
import { rejectNonStringBodyCompanyId, resolveRequestActor } from '../auth-actor';
import { getEffectiveCompanyRoleRepo } from '../repositories/workspace-members.repo';
import { createPolizaFromBankLineTransaction, unmatchBankLineTransaction } from '../db';
import { deleteBankStatementLineTransaction, manualMatchBankLineTransaction } from '../repositories/bank.repo';
import { upsertBankClosureBalanceRepo } from '../repositories/entity-ownership.repo';
import { counterLinesInput } from './accounting-import';
import { resolveYearAndPeriod } from '../validators';
import { authorizeEntityWrite, routeErr, resolveBodyCompany } from './route-helpers';
import { localBankAccountId } from '../repositories/local-bank-choice';

export function registrarOperacionesBancarias(bankRoutes: Hono) {
  bankRoutes.post('/bank-reconciliation/:lineId/create-poliza', async (c) => {
    try {
      const lineId = c.req.param('lineId');
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const nonStr = rejectNonStringBodyCompanyId(c, body);
      if (nonStr) return nonStr;
      const { denied, companyId } = authorizeEntityWrite(c, 'bank_statement_lines', lineId);
      if (denied) return denied;

      const actor = resolveRequestActor(c);
      const actorRole = getEffectiveCompanyRoleRepo(companyId, actor.userId, actor.userEmail).role;
      const parsed = counterLinesInput.safeParse(body.counterLines);
      if (!parsed.success) return c.json({ error: 'Contrapartidas bancarias inválidas.' }, 400);
      const res = createPolizaFromBankLineTransaction(lineId, {
        counterAccountCode: body.counterAccountCode ? String(body.counterAccountCode) : undefined,
        desglosarIva: body.desglosarIva !== undefined ? Boolean(body.desglosarIva) : true,
        counterLines: parsed.data,
        actorRole: actorRole ?? undefined,
        userId: actor.userId,
        userEmail: actor.userEmail
      });

      if (res.status === 'NOT_FOUND') {
        return c.json({ error: 'Línea bancaria no encontrada' }, 404);
      }
      if (res.status === 'ALREADY_MATCHED') {
        return c.json({ error: 'Esta línea bancaria ya está conciliada.' }, 409);
      }
      return c.json({
        createdPolizaId: res.createdPolizaId,
        reconciliation: res.reconciliation
      });
    } catch (err) {
      return routeErr(c, err);
    }
  });

  bankRoutes.post('/bank-reconciliation/:lineId/unmatch', (c) => {
    try {
      const lineId = c.req.param('lineId');
      const { denied } = authorizeEntityWrite(c, 'bank_statement_lines', lineId);
      if (denied) return denied;

      const res = unmatchBankLineTransaction(lineId, resolveRequestActor(c));
      if (!res.found) return c.json({ error: 'Línea bancaria no encontrada' }, 404);
      return c.json({
        unmatched: true,
        reconciliation: res.reconciliation
      });
    } catch (err) {
      return routeErr(c, err);
    }
  });

  bankRoutes.post('/bank-reconciliation/:lineId/manual-match', async (c) => {
    try {
      const lineId = c.req.param('lineId');
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const nonStr = rejectNonStringBodyCompanyId(c, body);
      if (nonStr) return nonStr;
      const { denied } = authorizeEntityWrite(c, 'bank_statement_lines', lineId);
      if (denied) return denied;

      const movementId = String(body.movementId ?? '').trim();
      if (!movementId) return c.json({ error: 'movementId es obligatorio.' }, 400);
      const res = manualMatchBankLineTransaction(lineId, movementId);
      return c.json(res);
    } catch (err) {
      return routeErr(c, err);
    }
  });

  bankRoutes.delete('/bank-reconciliation/:lineId', (c) => {
    try {
      const lineId = c.req.param('lineId');
      const { denied } = authorizeEntityWrite(c, 'bank_statement_lines', lineId);
      if (denied) return denied;

      const res = deleteBankStatementLineTransaction(lineId);
      if (!res.deleted) return c.json({ error: 'Línea bancaria no encontrada' }, 404);
      return c.json({ deleted: true, reconciliation: res.reconciliation });
    } catch (err) {
      return routeErr(c, err);
    }
  });

  bankRoutes.put('/bank-reconciliation/closure-balance', async (c) => {
    try {
      const body = (await c.req.json()) as Record<string, unknown>;
      const { err, company } = resolveBodyCompany(c, body);
      if (err) return err;

      const accountId = localBankAccountId(company.id, body.accountId);
      if (!accountId) return c.json({ error: 'Selecciona una cuenta bancaria de la empresa.' }, 400);
      const { year, period } = resolveYearAndPeriod(
        body.ejercicio !== undefined ? String(body.ejercicio) : undefined,
        body.periodo !== undefined ? String(body.periodo) : undefined,
        company
      );
      const rawBal = body.saldoBancoCierre;
      const saldo = rawBal === null || rawBal === undefined ? null : Number(rawBal);
      if (saldo !== null && !Number.isFinite(saldo)) {
        return c.json({ error: 'Saldo bancario de cierre inválido.' }, 400);
      }
      upsertBankClosureBalanceRepo(company.id, accountId, year, period, saldo);
      return c.json({ ok: true });
    } catch (err) {
      return routeErr(c, err);
    }
  });
}
