import { Hono } from 'hono';
import { z } from 'zod';
import { sueldos605ManualInputs } from '../../shared/accounting-json';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { resolveRequestActor } from '../auth-actor';
import {
  deleteFiscalLossRepo,
  getAnnualTaxSummaryRepo,
  listFiscalLossesRepo,
  saveAnnualTaxInputsRepo,
  upsertFiscalLossRepo
} from '../repositories/annual-tax.repo';
import { assertRouteCompanyAccess, errorStatus } from './route-helpers';

export const annualTaxRoutes = new Hono();

// El cliente histórico también envía decimales como texto. Number(null),
// Number(false) y Number('') convertirían una captura inválida en un pago de cero.
const decimal = z.union([z.number(), z.string().regex(/^-?\d+(?:\.\d+)?$/).transform(Number)]).pipe(z.number());
const amount = decimal.refine(value => Number.isSafeInteger(toCents(value))).optional();
const fiscalYear = decimal.pipe(z.int().min(2000).max(9999));
const annualInput = z.object({
  companyId: z.string().optional(), ejercicio: fiscalYear.optional(), year: fiscalYear.optional(),
  inpcCierreAnterior: decimal.optional(), inpcCierreActual: decimal.optional(),
  cucaInicial: amount, aportacionesCapital: amount, reduccionesCapital: amount, cufinInicial: amount,
  dividendosPagados: amount, ptuPagadaAnterior: amount, noDeduciblesManual: amount,
  deduccionesPersonales: amount, pagosProvisionalesEfectuados: amount,
  sueldos605Inputs: z.strictObject(sueldos605ManualInputs.shape).nullish()
});

annualTaxRoutes.get('/companies/:companyId/annual-tax', (c) => {
  try {
    const companyId = c.req.param('companyId');
    const denied = assertRouteCompanyAccess(c, companyId);
    if (denied) return denied;

    const { userId } = resolveRequestActor(c);
    const rawYear = c.req.query('year') ?? c.req.query('ejercicio');
    const parsedYear = rawYear ? Number(rawYear) : undefined;
    const ejercicio =
      parsedYear && Number.isFinite(parsedYear) && parsedYear >= 2000
        ? Math.round(parsedYear)
        : undefined;

    return c.json(getAnnualTaxSummaryRepo(companyId, ejercicio, userId));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

annualTaxRoutes.post('/companies/:companyId/annual-tax', async (c) => {
  try {
    const companyId = c.req.param('companyId');
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;

    const { userId } = resolveRequestActor(c);
    const parsed = annualInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Revisa los datos del cierre fiscal.' }, 400);
    const { companyId: origin, ejercicio: year, year: alternate, ...input } = parsed.data;
    const ejercicio = fiscalYear.safeParse(year ?? alternate ?? c.req.query('year') ?? new Date().getFullYear()).data;
    if (!ejercicio || (origin !== undefined && origin !== companyId) || !Object.keys(input).length) {
      return c.json({ error: 'Verifica la empresa, el ejercicio y los datos del cierre fiscal.' }, 400);
    }
    saveAnnualTaxInputsRepo(companyId, ejercicio, input, userId);

    return c.json(getAnnualTaxSummaryRepo(companyId, ejercicio, userId));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

annualTaxRoutes.get('/companies/:companyId/annual-tax/losses', (c) => {
  try {
    const companyId = c.req.param('companyId');
    const denied = assertRouteCompanyAccess(c, companyId);
    if (denied) return denied;
    const { userId } = resolveRequestActor(c);
    return c.json(listFiscalLossesRepo(companyId, userId));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

annualTaxRoutes.post('/companies/:companyId/annual-tax/losses', async (c) => {
  try {
    const companyId = c.req.param('companyId');
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const { userId } = resolveRequestActor(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const originalAmount = Number(body.originalAmount ?? 0);
    const appliedAmount = Number(body.appliedAmount ?? 0);
    const remainingAmount =
      body.remainingAmount !== undefined && body.remainingAmount !== null
        ? Number(body.remainingAmount)
        : fromCents(Math.max(0, toCents(originalAmount - appliedAmount)));
    const rawYear = body.ejercicio ?? body.year ?? c.req.query('year');
    const ejercicio = rawYear !== undefined && Number.isFinite(Number(rawYear)) ? Math.round(Number(rawYear)) : undefined;
    const rows = upsertFiscalLossRepo(
      companyId,
      {
        id: body.id ? String(body.id) : undefined,
        lossYear: Number(body.lossYear),
        originalAmount,
        appliedAmount,
        remainingAmount,
        inpcFirstUpdateMonth:
          body.inpcFirstUpdateMonth !== undefined && body.inpcFirstUpdateMonth !== null
            ? Number(body.inpcFirstUpdateMonth)
            : null,
        inpcLastApplied:
          body.inpcLastApplied !== undefined && body.inpcLastApplied !== null
            ? Number(body.inpcLastApplied)
            : null,
        notes: body.notes ? String(body.notes) : ''
      },
      userId,
      ejercicio
    );
    return c.json(rows);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

annualTaxRoutes.delete('/companies/:companyId/annual-tax/losses/:lossId', (c) => {
  try {
    const companyId = c.req.param('companyId');
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const { userId } = resolveRequestActor(c);
    const rawYear = c.req.query('year') ?? c.req.query('ejercicio');
    const ejercicio = rawYear !== undefined && Number.isFinite(Number(rawYear)) ? Math.round(Number(rawYear)) : undefined;
    return c.json(deleteFiscalLossRepo(companyId, c.req.param('lossId'), userId, ejercicio));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});
