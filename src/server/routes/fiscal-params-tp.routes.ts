import { Hono, type Context } from 'hono';
import { readBodyCompanyId, readQueryCompanyId, resolveRequestActor } from '../auth-actor';
import { getTaxParameters, saveTaxParameters, syncThirdPartiesFromCfdis } from '../db';
import { getEntityCompanyIdRepo } from '../repositories/entity-ownership.repo';
import { deleteThirdPartyRecord, upsertThirdPartyRecord as upsertTpDirect } from '../repositories/third-parties.repo';
import { assertRouteCompanyAccess, errorStatus, getAuthorizedCompanyForRoute } from './route-helpers';
import type { Efos69BStatus } from '../../shared/types';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';

export const fiscalParamsTpRoutes = new Hono();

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

// Third Parties (Padrón Fiscal y 69-B)
fiscalParamsTpRoutes.get('/third-parties', (c) => {
  const { err, company } = resolveQueryCompany(c);
  if (err || !company) return err!;
  return c.json(syncThirdPartiesFromCfdis(company.id, resolveRequestActor(c)));
});

fiscalParamsTpRoutes.post('/third-parties', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const rfc = String(body.rfc ?? '').trim().toUpperCase();
    const nombre = String(body.nombre ?? '').trim();
    if (!rfc || !nombre) return c.json({ error: 'RFC y Razón Social son obligatorios.' }, 400);
    const rolRaw = String(body.rol ?? 'PROVEEDOR').toUpperCase();
    const rol = (['PROVEEDOR', 'CLIENTE', 'AMBOS'].includes(rolRaw) ? rolRaw : 'PROVEEDOR') as 'PROVEEDOR' | 'CLIENTE' | 'AMBOS';
    const rawTercero = String(body.tipoTerceroDiot ?? '04');
    const tipoTerceroDiot = (['04', '05', '15'].includes(rawTercero) ? rawTercero : '04') as '04' | '05' | '15';
    const opDiotRaw = String(body.tipoOperacionDiot ?? '85');
    const tipoOperacionDiot = (['02', '03', '06', '07', '08', '85', '87'].includes(opDiotRaw) ? opDiotRaw : '85') as '02' | '03' | '06' | '07' | '08' | '85' | '87';
    const tasaNum = Number(body.tasaIvaDefault ?? 16);
    const tasaIvaDefault = (tasaNum === 8 ? 8 : tasaNum === 0 ? 0 : 16) as 16 | 8 | 0;
    const efosRaw = String(body.estatus69B ?? 'LIMPIO').toUpperCase();
    const estatus69B = (['LIMPIO', 'PRESUNTO_EFOS', 'DEFINITIVO_EFOS', 'DESVIRTUADO'].includes(efosRaw) ? efosRaw : 'LIMPIO') as Efos69BStatus;

    const rawArt5 = body.art5IvaClassification;
    const normArt5 = typeof rawArt5 === 'string' ? rawArt5.trim().toUpperCase() : '';
    const art5IvaClassification =
      normArt5 === 'GRAVADO' || normArt5 === 'EXENTO' || normArt5 === 'MIXTO'
        ? (normArt5 as 'GRAVADO' | 'EXENTO' | 'MIXTO')
        : rawArt5 === null || rawArt5 === ''
          ? null
          : undefined;

    return c.json(upsertTpDirect(company.id, {
      id: typeof body.id === 'string' ? body.id : undefined,
      rfc,
      nombre,
      rol,
      cuentaOperacionCode: String(body.cuentaOperacionCode ?? '601-01-003'),
      cuentaContrapartidaCode: String(body.cuentaContrapartidaCode ?? (rol === 'CLIENTE' ? '105-01-001' : '201-01-001')),
      tipoTerceroDiot,
      tipoOperacionDiot,
      tasaIvaDefault,
      estatus69B,
      idFiscal: body.idFiscal ? String(body.idFiscal) : null,
      pais: body.pais ? String(body.pais) : null,
      jurisdiccionFiscal: body.jurisdiccionFiscal ? String(body.jurisdiccionFiscal) : null,
      regionFronteriza: String(body.regionFronteriza ?? 'NORTE').toUpperCase() === 'SUR' ? 'SUR' : 'NORTE',
      deductiblePct: body.deductiblePct !== undefined ? Number(body.deductiblePct) : 100,
      ...(art5IvaClassification !== undefined ? { art5IvaClassification } : {})
    }));
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalParamsTpRoutes.delete('/third-parties/:id', (c) => {
  try {
    const id = c.req.param('id');
    const companyId = getEntityCompanyIdRepo('third_parties', id);
    if (!companyId) return c.json({ error: 'Tercero no encontrado.' }, 404);
    const denied = assertRouteCompanyAccess(c, companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;
    return deleteThirdPartyRecord(companyId, id) ? c.json({ deleted: true }) : c.json({ error: 'Tercero no encontrado.' }, 404);
  } catch (err) {
    return routeErr(c, err);
  }
});

// Fiscal Workpaper Parameters
fiscalParamsTpRoutes.get('/fiscal-workpaper/parameters', (c) => {
  try {
    const { err, company } = resolveQueryCompany(c);
    if (err || !company) return err!;
    const ejercicio = Number(c.req.query('year') ?? company.currentYear);
    const periodRaw = c.req.query('period');
    const periodo = periodRaw !== undefined ? Number(periodRaw) : 0;
    const { userId, userEmail } = resolveRequestActor(c);
    return c.json(getTaxParameters(company.id, ejercicio, Number.isFinite(periodo) ? periodo : 0, userId, userEmail));
  } catch (err) {
    return routeErr(c, err);
  }
});

fiscalParamsTpRoutes.put('/fiscal-workpaper/parameters', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const { err, company } = resolveBodyCompany(c, body, 'CONTADOR');
    if (err || !company) return err!;
    const ejercicio = Number(body.ejercicio ?? body.year ?? company.currentYear);
    const rawPeriodo = body.periodo ?? body.period;
    const periodo = rawPeriodo !== undefined ? Number(rawPeriodo) : 0;
    const { userId, userEmail } = resolveRequestActor(c);
    return c.json(saveTaxParameters(company.id, ejercicio, {
      periodo: Number.isFinite(periodo) ? periodo : 0,
      coeficienteUtilidad: body.coeficienteUtilidad !== undefined ? Number(body.coeficienteUtilidad) : undefined,
      perdidasFiscalesPendientes: body.perdidasFiscalesPendientes !== undefined ? Number(body.perdidasFiscalesPendientes) : undefined,
      pagosProvisionalesAnteriores: body.pagosProvisionalesAnteriores !== undefined ? Number(body.pagosProvisionalesAnteriores) : undefined,
      saldoFavorIvaAnterior: body.saldoFavorIvaAnterior !== undefined ? Number(body.saldoFavorIvaAnterior) : undefined,
      tipoCambioDofCierre: body.tipoCambioDofCierre !== undefined ? Number(body.tipoCambioDofCierre) : undefined,
      ptuPagadaEjercicio: body.ptuPagadaEjercicio !== undefined ? Number(body.ptuPagadaEjercicio) : undefined,
      overridePagosAnteriores: body.overridePagosAnteriores !== undefined ? Boolean(body.overridePagosAnteriores) : undefined,
      overrideSaldoFavorIva: body.overrideSaldoFavorIva !== undefined ? Boolean(body.overrideSaldoFavorIva) : undefined,
      overridePerdidasFiscales: body.overridePerdidasFiscales !== undefined ? Boolean(body.overridePerdidasFiscales) : undefined,
      ivaRetenidoEnteradoMesAnterior:
        body.ivaRetenidoEnteradoMesAnterior !== undefined ? Number(body.ivaRetenidoEnteradoMesAnterior) : undefined,
      overrideIvaRetenidoEnterado:
        body.overrideIvaRetenidoEnterado !== undefined ? Boolean(body.overrideIvaRetenidoEnterado) : undefined
    }, userId, userEmail));
  } catch (err) {
    return routeErr(c, err);
  }
});
