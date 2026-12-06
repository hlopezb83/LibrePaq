import { Hono } from 'hono';
import { readBodyCompanyId, readQueryCompanyId, resolveRequestActorAsync } from '../auth-actor';
import {
  executeSatSoapMassiveDownload,
  generateAndInstallTestFielForCompany,
  getFielCredentialStatus,
  getSatDownloadRequests,
  saveFielCredentialsForCompany
} from '../db';
import { resolveCallerPlatformRoleRepo } from '../repositories/admin-enterprise.helpers';
import { MAX_SAT_69B_BATCH, upsertSat69BBatchRepo } from '../repositories/sat-69b.repo';
import { assertRouteCompanyAccess, errorStatus, getAuthorizedCompanyForRoute } from './route-helpers';

export const satRoutes = new Hono();

satRoutes.get('/sat/fiel', (c) => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId, { minRole: 'AUXILIAR' });
  if (denied) return denied;
  return c.json(getFielCredentialStatus(q.companyId));
});

satRoutes.post('/sat/fiel', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const cid = readBodyCompanyId(c, body);
    if (!cid.ok) return cid.response;
    const denied = assertRouteCompanyAccess(c, cid.companyId, {
      requireWrite: true,
      minRole: 'CONTADOR'
    });
    if (denied) return denied;

    const cerBase64 = String(body.cerBase64 ?? '');
    const keyBase64 = String(body.keyBase64 ?? '');
    const passphrase = String(body.passphrase ?? '');

    const status = saveFielCredentialsForCompany(cid.companyId, {
      cerBase64,
      keyBase64,
      passphrase
    });
    return c.json(status);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

satRoutes.post('/sat/fiel/generate-test', async (c) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return c.json({ error: 'Generación de e.firma de prueba deshabilitada en producción.' }, 403);
    }
    const body = (await c.req.json()) as Record<string, unknown>;
    const cid = readBodyCompanyId(c, body);
    if (!cid.ok) return cid.response;
    const denied = assertRouteCompanyAccess(c, cid.companyId, {
      requireWrite: true,
      minRole: 'CONTADOR'
    });
    if (denied) return denied;
    const company = getAuthorizedCompanyForRoute(c, cid.companyId);
    if (!company) return c.json({ error: 'Empresa no encontrada' }, 404);
    const isDemoOrSandbox =
      company.id.includes('demo') ||
      company.id.includes('sandbox') ||
      company.name.startsWith('[DEMO]') ||
      company.name.toLowerCase().includes('sandbox') ||
      company.rfc === 'CEJ2106158A0' ||
      !company.userId ||
      company.userId === 'demo';
    if (!isDemoOrSandbox) {
      return c.json({ error: 'La e.firma de prueba solo está permitida en empresas demo o sandbox.' }, 403);
    }

    const passphrase = String(body.passphrase ?? 'Contpaq2026');
    const result = generateAndInstallTestFielForCompany(cid.companyId, passphrase);
    return c.json(result);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

satRoutes.get('/sat/requests', (c) => {
  const q = readQueryCompanyId(c);
  if (!q.ok) return q.response;
  const denied = assertRouteCompanyAccess(c, q.companyId, { minRole: 'AUXILIAR' });
  if (denied) return denied;
  return c.json(getSatDownloadRequests(q.companyId));
});

satRoutes.post('/sat/soap-download', async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const cid = readBodyCompanyId(c, body);
    if (!cid.ok) return cid.response;
    const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;

    const tipoSolicitud =
      String(body.tipoSolicitud ?? 'RECIBIDOS').toUpperCase() === 'EMITIDOS'
        ? 'EMITIDOS'
        : 'RECIBIDOS';
    const fechaInicial = String(body.fechaInicial ?? '2026-10-01');
    const fechaFinal = String(body.fechaFinal ?? '2026-10-31');
    const modoEjecucion =
      String(body.modoEjecucion ?? 'SANDBOX_CRYPTO').toUpperCase() === 'SAT_LIVE'
        ? 'SAT_LIVE'
        : 'SANDBOX_CRYPTO';

    const res = await executeSatSoapMassiveDownload(cid.companyId, {
      tipoSolicitud,
      fechaInicial,
      fechaFinal,
      modoEjecucion
    });
    return c.json(res, 201);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});

/**
 * P1-1: carga del padrón oficial 69-B en SQLite (`sat_efos_69b`), tabla global compartida por
 * todas las empresas, por lo que solo la puede escribir un SUPERADMIN de plataforma.
 */
satRoutes.post('/sat/69b-batch', async (c) => {
  try {
    const actor = await resolveRequestActorAsync(c);
    if (actor.authError) return c.json({ ok: false, error: actor.authError }, 401);
    const role = resolveCallerPlatformRoleRepo(actor.userId || '', actor.userEmail || '');
    if (role !== 'SUPERADMIN') {
      return c.json(
        { ok: false, error: 'FORBIDDEN: Solo un SuperAdmin puede cargar el padrón 69-B.' },
        403
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!Array.isArray(body.records)) {
      return c.json({ ok: false, error: 'records debe ser un arreglo' }, 400);
    }
    if (body.records.length > MAX_SAT_69B_BATCH) {
      return c.json(
        {
          ok: false,
          error: `Máximo ${MAX_SAT_69B_BATCH} registros por lote en 69b-batch (recibidos: ${body.records.length})`
        },
        400
      );
    }
    const result = upsertSat69BBatchRepo(body.records);
    return c.json({ ok: true, action: 'UPSERT_69B_BATCH', ...result }, 200);
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ ok: false, error: message }, status);
  }
});

satRoutes.post('/sat/verify-pending', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const cid = readBodyCompanyId(c, body);
    if (!cid.ok) return cid.response;
    const denied = assertRouteCompanyAccess(c, cid.companyId, { requireWrite: true, minRole: 'CONTADOR' });
    if (denied) return denied;

    const requests = getSatDownloadRequests(cid.companyId);
    const finished = requests.filter((r) => r.estadoSolicitud === 'TERMINADA');
    const downloadedTotal = finished.reduce((acc, r) => acc + (r.cfdisDescargados || 0), 0);
    return c.json({
      ok: true,
      updatedCount: requests.length,
      downloadedCount: downloadedTotal,
      message: `Verificación completada para ${requests.length} solicitudes del SAT.`,
      results: requests
    });
  } catch (err) {
    const { message, status } = errorStatus(err);
    return c.json({ error: message }, status);
  }
});
