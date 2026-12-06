import { Hono, type Context } from 'hono';
import { readBodyCompanyId, readQueryCompanyId, resolveRequestActor } from '../auth-actor';
import {
  createFixedAssetRecord,
  db,
  deleteFixedAssetRecord,
  generateExchangeFluctuationPoliza,
  generateMonthlyDepreciationPoliza,
  generateTaxProvisionPoliza,
  getCxcCxpAgingRepo,
  getFiscalWorkpaperReport,
  getFixedAssetsResponse,
  getPeriodLock,
  setPeriodLock
} from '../db';
import {
  deleteCustomInpcEntrySqlite,
  listCustomInpcEntriesSqlite,
  retireFixedAssetRecord,
  updateFixedAssetRecord,
  upsertCustomInpcEntrySqlite
} from '../repositories/fixed-assets.repo';
import { resolveYearAndPeriod } from '../validators';
import { fiscalParamsTpRoutes } from './fiscal-params-tp.routes';
import { assertRouteCompanyAccess, errorStatus, getAuthorizedCompanyForRoute } from './route-helpers';
import { tryRecordCompanyAuditLog } from './audit-log-helper';
import type { FixedAssetCategory, VehicleCapType } from '../../shared/types';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';

export const fiscalRoutes = new Hono();
fiscalRoutes.route('/', fiscalParamsTpRoutes);

function resolveQueryCompany(c: Context) {
  const q = readQueryCompanyId(c);
  if (!q.ok) return { err: q.response, company: null };
  const denied = assertRouteCompanyAccess(c, q.companyId);
  if (denied) return { err: denied, company: null };
  const company = getAuthorizedCompanyForRoute(c, q.companyId);
  return company ? { err: null, company } : { err: c.json({ error: 'Empresa no encontrada' }, 404), company: null };
}

function resolveBodyCompany(c: Context, body: Record<string, unknown>, minRole?: DespachoRole) {
  const cid = readBodyCompanyId(c, body);
  if (!cid.ok) return { err: cid.response, company: null };
  const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole });
  if (denied) return { err: denied, company: null };
  const company = getAuthorizedCompanyForRoute(c, cid.companyId);
  return company ? { err: null, company } : { err: c.json({ error: 'Empresa no encontrada' }, 404), company: null };
}

function routeErr(c: Context, err: unknown) {
  const { message, status } = errorStatus(err);
  return c.json({ error: message }, status);
}

// Period Locks
fiscalRoutes.get('/period-locks', (c) => {
  const { err, company } = resolveQueryCompany(c);
  if (err || !company) return err!;
  const { year, period } = resolveYearAndPeriod(c.req.query('year'), c.req.query('period'), company);
  return c.json(getPeriodLock(company.id, year, period));
});

fiscalRoutes.post('/period-locks', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const ejercicio = Number(body.ejercicio ?? company.currentYear);
    const periodo = Number(body.periodo ?? company.currentPeriod);
    if (!Number.isInteger(ejercicio) || ejercicio < 2000 || ejercicio > 2100 || !Number.isInteger(periodo) || periodo < 1 || periodo > 13) {
      return c.json({ error: 'Ejercicio (2000–2100) o periodo (1–13) inválido.' }, 400);
    }
    const lockRes = setPeriodLock(company.id, ejercicio, periodo, Boolean(body.isLocked), String(body.notes ?? ''));
    tryRecordCompanyAuditLog(c, company.id, Boolean(body.isLocked) ? 'LOCK_PERIOD' : 'UNLOCK_PERIOD', 'period_lock', `${ejercicio}-${periodo}`, { ejercicio, periodo, isLocked: Boolean(body.isLocked) });
    return c.json(lockRes);
  } catch (err) {
    return routeErr(c, err);
  }
});

// Fixed Assets (Activos Fijos)
fiscalRoutes.get('/fixed-assets', (c) => {
  const { err, company } = resolveQueryCompany(c);
  if (err || !company) return err!;
  const year = c.req.query('year') ? Number(c.req.query('year')) : undefined;
  const period = c.req.query('period') ? Number(c.req.query('period')) : undefined;
  return c.json(getFixedAssetsResponse(company.id, year, period));
});

fiscalRoutes.post('/fixed-assets', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const codigo = String(body.codigo ?? '').trim();
    const nombre = String(body.nombre ?? '').trim();
    if (!codigo || !nombre) return c.json({ error: 'Código y nombre del activo fijo son obligatorios.' }, 400);
    const inpcAdquisicion = body.inpcAdquisicion !== undefined ? Number(body.inpcAdquisicion) : 132.54;
    const inpcMedioPeriodo = body.inpcMedioPeriodo !== undefined ? Number(body.inpcMedioPeriodo) : 136.82;
    if (!Number.isFinite(inpcAdquisicion) || inpcAdquisicion <= 0 || !Number.isFinite(inpcMedioPeriodo) || inpcMedioPeriodo <= 0) {
      return c.json({ error: 'El INPC de adquisición y el INPC medio del periodo deben ser mayores a cero.' }, 400);
    }
    const montoOriginalInversion = Number(body.montoOriginalInversion ?? 50000);
    const tasaAnualPct = Number(body.tasaAnualPct ?? 30);
    if (!Number.isFinite(montoOriginalInversion) || montoOriginalInversion <= 0) {
      return c.json({ error: 'El monto original de inversión debe ser mayor a cero.' }, 400);
    }
    if (!Number.isFinite(tasaAnualPct) || tasaAnualPct <= 0 || tasaAnualPct > 100) {
      return c.json({ error: 'La tasa anual de depreciación debe estar entre 0.01% y 100%.' }, 400);
    }
    const catRaw = String(body.categoria ?? 'COMPUTO_30').toUpperCase();
    const categoria = (['COMPUTO_30', 'TRANSPORTE_25', 'MOBILIARIO_10', 'MAQUINARIA_10', 'EDIFICIOS_5'].includes(catRaw) ? catRaw : 'COMPUTO_30') as FixedAssetCategory;
    const res = createFixedAssetRecord(company.id, {
      codigo, nombre, categoria,
      fechaAdquisicion: String(body.fechaAdquisicion ?? '2026-01-15'),
      cfdiUuid: body.cfdiUuid ? String(body.cfdiUuid) : null,
      montoOriginalInversion,
      tasaAnualPct,
      mesesDepreciadosPrevios: Number(body.mesesDepreciadosPrevios ?? 0),
      inpcAdquisicion,
      inpcMedioPeriodo,
      cuentaActivoCode: body.cuentaActivoCode ? String(body.cuentaActivoCode) : '156-01-001',
      cuentaDepAcumCode: body.cuentaDepAcumCode ? String(body.cuentaDepAcumCode) : '171-01-001',
      cuentaGastoDepCode: body.cuentaGastoDepCode ? String(body.cuentaGastoDepCode) : '601-01-006',
      vehicleCapType: body.vehicleCapType ? (String(body.vehicleCapType) as VehicleCapType) : null
    } as Parameters<typeof createFixedAssetRecord>[1], resolveRequestActor(c));
    tryRecordCompanyAuditLog(c, company.id, 'CREATE_FIXED_ASSET', 'fixed_asset', codigo, { nombre, montoOriginalInversion });
    return c.json(res, 201);
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalRoutes.put('/fixed-assets/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const row = db.query('SELECT company_id FROM fixed_assets WHERE id = ?').get(id) as { company_id?: string } | null;
    if (!row?.company_id) return c.json({ error: 'Activo fijo no encontrado.' }, 404);
    const denied = assertRouteCompanyAccess(c, row.company_id, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const body = (await c.req.json()) as Record<string, unknown>;
    if (body.inpcAdquisicion !== undefined) {
      const val = Number(body.inpcAdquisicion);
      if (!Number.isFinite(val) || val <= 0) {
        return c.json({ error: 'El INPC de adquisición debe ser mayor a cero.' }, 400);
      }
    }
    if (body.inpcMedioPeriodo !== undefined) {
      const val = Number(body.inpcMedioPeriodo);
      if (!Number.isFinite(val) || val <= 0) {
        return c.json({ error: 'El INPC medio del periodo debe ser mayor a cero.' }, 400);
      }
    }
    const updated = updateFixedAssetRecord(id, body as Parameters<typeof updateFixedAssetRecord>[1], body.year ? Number(body.year) : undefined, body.period ? Number(body.period) : undefined, resolveRequestActor(c));
    return updated ? c.json(updated) : c.json({ error: 'Activo fijo no encontrado.' }, 404);
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalRoutes.post('/fixed-assets/:id/baja', async (c) => {
  try {
    const id = c.req.param('id');
    const row = db.query('SELECT company_id FROM fixed_assets WHERE id = ?').get(id) as { company_id?: string } | null;
    if (!row?.company_id) return c.json({ error: 'Activo fijo no encontrado.' }, 404);
    const denied = assertRouteCompanyAccess(c, row.company_id, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    const body = (await c.req.json()) as Record<string, unknown>;
    const precioVenta = body.precioVenta !== undefined ? Number(body.precioVenta) : 0;
    if (!Number.isFinite(precioVenta) || precioVenta < 0) {
      return c.json({ error: 'El precio de venta de la baja debe ser un número mayor o igual a cero.' }, 400);
    }
    const rawIvaNum = body.ivaRatePct !== undefined ? Number(body.ivaRatePct) : 16;
    const ivaRatePct = (String(body.ivaRatePct ?? '').trim().toUpperCase() === 'EXENTO' ? 'EXENTO' : rawIvaNum === 8 ? 8 : rawIvaNum === 0 ? 0 : 16) as 16 | 8 | 0 | 'EXENTO';
    const res = retireFixedAssetRecord(id, {
      fechaBaja: String(body.fechaBaja ?? ''),
      precioVenta,
      generatePoliza: body.generatePoliza !== false,
      cuentaCobroCode: body.cuentaCobroCode ? String(body.cuentaCobroCode) : undefined,
      ivaRatePct
    });
    return res ? c.json(res) : c.json({ error: 'Activo fijo no encontrado.' }, 404);
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalRoutes.delete('/fixed-assets/:id', (c) => {
  try {
    const id = c.req.param('id');
    const row = db.query('SELECT company_id FROM fixed_assets WHERE id = ?').get(id) as { company_id?: string } | null;
    if (!row?.company_id) return c.json({ error: 'Activo fijo no encontrado.' }, 404);
    const denied = assertRouteCompanyAccess(c, row.company_id, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    return deleteFixedAssetRecord(id, resolveRequestActor(c)) ? c.json({ deleted: true }) : c.json({ error: 'Activo fijo no encontrado.' }, 404);
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalRoutes.post('/fixed-assets/depreciation-poliza', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const rawYear = body.year ?? body.ejercicio ?? c.req.query('year');
    const rawPeriod = body.period ?? body.periodo ?? c.req.query('period');
    const { year, period } = resolveYearAndPeriod(rawYear !== undefined ? String(rawYear) : undefined, rawPeriod !== undefined ? String(rawPeriod) : undefined, company);
    const poliza = generateMonthlyDepreciationPoliza(company.id, year, period, resolveRequestActor(c));
    tryRecordCompanyAuditLog(c, company.id, 'DEPRECIATION_POLIZA', 'poliza', poliza.id, { year, period });
    return c.json(poliza, 201);
  } catch (err) {
    return routeErr(c, err);
  }
});

// Fiscal Workpaper (Día 17)
fiscalRoutes.get('/fiscal-workpaper', (c) => {
  try {
    const { err, company } = resolveQueryCompany(c);
    if (err || !company) return err!;
    const { userId, userEmail } = resolveRequestActor(c);
    const { year, period } = resolveYearAndPeriod(c.req.query('year'), c.req.query('period'), company);
    return c.json(getFiscalWorkpaperReport(company.id, year, period, userId, userEmail));
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalRoutes.post('/fiscal-workpaper/provision-poliza', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const { year, period } = resolveYearAndPeriod(body.year !== undefined ? String(body.year) : body.ejercicio !== undefined ? String(body.ejercicio) : undefined, body.period !== undefined ? String(body.period) : body.periodo !== undefined ? String(body.periodo) : undefined, company);
    return c.json(generateTaxProvisionPoliza(company.id, year, period), 201);
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalRoutes.post('/fiscal-workpaper/exchange-poliza', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const { year, period } = resolveYearAndPeriod(body.year !== undefined ? String(body.year) : body.ejercicio !== undefined ? String(body.ejercicio) : undefined, body.period !== undefined ? String(body.period) : body.periodo !== undefined ? String(body.periodo) : undefined, company);
    return c.json(generateExchangeFluctuationPoliza(company.id, year, period), 201);
  } catch (err) {
    return routeErr(c, err);
  }
});

// CxC / CxP Aging PPD
fiscalRoutes.get('/companies/:companyId/cxc-cxp', (c) => {
  try {
    const companyId = c.req.param('companyId');
    const denied = assertRouteCompanyAccess(c, companyId);
    if (denied) return denied;
    const { userId, userEmail } = resolveRequestActor(c);
    return c.json(getCxcCxpAgingRepo(companyId, c.req.query('asOf') || undefined, userId, userEmail));
  } catch (err) {
    return routeErr(c, err);
  }
});

// Custom INPC Entries
fiscalRoutes.get('/custom-inpc', (c) => {
  const { err, company } = resolveQueryCompany(c);
  if (err || !company) return err!;
  return c.json(listCustomInpcEntriesSqlite(company.id));
});

fiscalRoutes.put('/custom-inpc', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const year = Number(body.year);
    const month = Number(body.month);
    const inpcValue = Number(body.inpcValue);
    if (!Number.isInteger(year) || year < 2000 || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isFinite(inpcValue) || inpcValue <= 0) {
      return c.json({ error: 'Año, mes (1-12) y valor INPC positivo son obligatorios.' }, 400);
    }
    return c.json(upsertCustomInpcEntrySqlite({ companyId: company.id, year, month, inpcValue, source: String(body.source ?? 'MANUAL') }));
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

fiscalRoutes.delete('/custom-inpc', (c) => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId, { requireWrite: true, minRole: 'CONTADOR' });
  if (denied) return denied;
  const year = Number(c.req.query('year'));
  const month = Number(c.req.query('month'));
  return c.json({ deleted: deleteCustomInpcEntrySqlite(q.companyId, year, month) });
});
