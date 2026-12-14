import { Hono } from 'hono';
import { resolveRequestActor } from '../auth-actor';
import { createFixedAssetRecord, deleteFixedAssetRecord, generateMonthlyDepreciationPoliza, getFixedAssetsResponse } from '../db';
import { getEntityCompanyIdRepo } from '../repositories/entity-ownership.repo';
import { retireFixedAssetRecord, updateFixedAssetRecord } from '../repositories/fixed-assets.repo';
import { resolveYearAndPeriod } from '../validators';
import { assertRouteCompanyAccess } from './route-helpers';
import { tryRecordCompanyAuditLog } from './audit-log-helper';
import type { FixedAssetCategory, VehicleCapType } from '../../shared/types';
import { resolveQueryCompany, resolveBodyCompany, routeErr } from './fiscal-context';

export function registrarActivosFijos(fiscalRoutes: Hono) {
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
      const companyId = getEntityCompanyIdRepo('fixed_assets', id);
      if (!companyId) return c.json({ error: 'Activo fijo no encontrado.' }, 404);
      const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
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
      const companyId = getEntityCompanyIdRepo('fixed_assets', id);
      if (!companyId) return c.json({ error: 'Activo fijo no encontrado.' }, 404);
      const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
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
      const companyId = getEntityCompanyIdRepo('fixed_assets', id);
      if (!companyId) return c.json({ error: 'Activo fijo no encontrado.' }, 404);
      const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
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
}
