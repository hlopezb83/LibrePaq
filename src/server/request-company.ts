import type { Context } from 'hono';

export function rejectNonStringBodyCompanyId(
  c: Context,
  body: Record<string, unknown>
): Response | null {
  if (body.companyId !== undefined && typeof body.companyId !== 'string') {
    return c.json({ error: 'companyId debe ser una cadena de texto válida.' }, 400);
  }
  return null;
}

export function readBodyCompanyId(
  c: Context,
  body: Record<string, unknown>
): { ok: true; companyId: string } | { ok: false; response: Response } {
  const nonStr = rejectNonStringBodyCompanyId(c, body);
  if (nonStr) return { ok: false, response: nonStr };
  const companyId = typeof body.companyId === 'string' ? body.companyId.trim() : '';
  if (!companyId) {
    return { ok: false, response: c.json({ error: 'companyId es requerido.' }, 400) };
  }
  return { ok: true, companyId };
}

export function readQueryCompanyId(
  c: Context
): { ok: true; companyId: string } | { ok: false; response: Response } {
  const companyId = (c.req.query('companyId') || c.req.query('company_id') || '').trim();
  if (!companyId) {
    return { ok: false, response: c.json({ error: 'companyId es requerido.' }, 400) };
  }
  return { ok: true, companyId };
}
