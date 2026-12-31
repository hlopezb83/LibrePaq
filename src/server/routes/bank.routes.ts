import { bankLines } from './accounting-import';
import { Hono } from 'hono';
import { addBankStatementLinesTransaction, autoMatchBankLinesTransaction, getBankReconciliation } from '../db';
import { routeErr, resolveQueryCompany, resolveBodyCompany, queryPeriod } from './route-helpers';
import { localBankAccountId } from '../repositories/local-bank-choice';
import { registrarOperacionesBancarias } from './bank-lines.routes';

export const bankRoutes = new Hono();

bankRoutes.get('/bank-reconciliation', (c) => {
  const { err, company } = resolveQueryCompany(c);
  if (err) return err;

  const { year, period } = queryPeriod(c, company);
  const accountId = localBankAccountId(company.id, c.req.query('accountId'));
  if (!accountId) return c.json({ error: 'Selecciona una cuenta bancaria de la empresa.' }, 400);
  const data = getBankReconciliation(company.id, accountId, year, period);
  if (!data) return c.json({ error: 'Cuenta bancaria no encontrada' }, 404);
  return c.json(data);
});

bankRoutes.post('/bank-reconciliation/lines', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body);
    if (err) return err;

    const accountId = localBankAccountId(company.id, body.accountId);
    if (!accountId) return c.json({ error: 'Selecciona una cuenta bancaria de la empresa.' }, 400);
    const lines = bankLines.safeParse(body.lines === undefined ? [body] : body.lines).data;
    if (!lines) return c.json({ error: 'Movimientos bancarios inválidos.' }, 400);

    const reconciliation = addBankStatementLinesTransaction(company, accountId, lines);
    return c.json(reconciliation, 201);
  } catch (err) {
    return routeErr(c, err);
  }
});

bankRoutes.post('/bank-reconciliation/auto-match', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body);
    if (err) return err;

    const accountId = localBankAccountId(company.id, body.accountId);
    if (!accountId) return c.json({ error: 'Selecciona una cuenta bancaria de la empresa.' }, 400);
    const year = body.year ? Number(body.year) : undefined;
    const period = body.period ? Number(body.period) : undefined;
    const res = autoMatchBankLinesTransaction(company, accountId, year, period);
    if (!res) return c.json({ error: 'Cuenta bancaria no encontrada' }, 404);
    return c.json(res);
  } catch (err) {
    return routeErr(c, err);
  }
});

registrarOperacionesBancarias(bankRoutes);
