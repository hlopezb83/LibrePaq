import crypto from 'node:crypto';
import type { Context } from 'hono';
import { db } from './connection';

export interface ResolvedActor {
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  verifiedByJwt: boolean;
  authError: string | null;
}

const verifiedActorCache = new WeakMap<Request, ResolvedActor>();

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function verifySupabaseHs256Jwt(
  token: string,
  secret: string
): { userId: string; userEmail: string | null; userName: string | null } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const header = decodeBase64UrlJson(headerB64);
  if (!header || header.alg !== 'HS256') return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();

  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  const payload = decodeBase64UrlJson(payloadB64);
  if (!payload) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || nowSec >= payload.exp) {
      return null;
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || nowSec < payload.nbf) {
      return null;
    }
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub) return null;

  const email =
    typeof payload.email === 'string' && payload.email.trim()
      ? payload.email.trim().toLowerCase()
      : null;
  const meta =
    payload.user_metadata && typeof payload.user_metadata === 'object'
      ? (payload.user_metadata as Record<string, unknown>)
      : null;
  const userName =
    meta && typeof meta.full_name === 'string' && meta.full_name.trim()
      ? meta.full_name.trim()
      : null;

  return { userId: sub, userEmail: email, userName };
}

function readBearerToken(c: Context): string {
  const authHeader = c.req.header('Authorization') || c.req.header('authorization') || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
}

export function resolveRequestActor(c: Context): ResolvedActor {
  const rawReq = c.req?.raw;
  if (rawReq) {
    const cached = verifiedActorCache.get(rawReq);
    if (cached) return cached;
  }

  const bearerToken = readBearerToken(c);
  const jwtSecret = (process.env.SUPABASE_JWT_SECRET || '').trim();
  const isDevOrTest = process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'development';

  const rawUserId = (c.req.header('X-User-Id') || c.req.header('x-user-id') || '').trim() || null;
  const rawUserEmail =
    (c.req.header('X-User-Email') || c.req.header('x-user-email') || '').trim().toLowerCase() ||
    null;
  const rawUserName =
    (c.req.header('X-User-Name') || c.req.header('x-user-name') || '').trim() || null;

  if (jwtSecret) {
    // P2-02: con SUPABASE_JWT_SECRET definido, jamás se confía en cabeceras X-User-* sin Bearer JWT válido.
    if (!bearerToken) {
      return {
        userId: null,
        userEmail: null,
        userName: null,
        verifiedByJwt: false,
        authError: 'Autenticación Bearer JWT requerida.'
      };
    }
    const verified = verifySupabaseHs256Jwt(bearerToken, jwtSecret);
    if (!verified) {
      return {
        userId: null,
        userEmail: null,
        userName: null,
        verifiedByJwt: false,
        authError: 'Token JWT inválido o expirado.'
      };
    }
    return {
      userId: verified.userId,
      userEmail: verified.userEmail,
      userName: verified.userName ?? rawUserName,
      verifiedByJwt: true,
      authError: null
    };
  }

  if (!isDevOrTest) {
    return {
      userId: null,
      userEmail: null,
      userName: null,
      verifiedByJwt: false,
      authError: bearerToken
        ? 'No se pudo verificar el token JWT fuera de desarrollo/pruebas.'
        : 'Autenticación Bearer JWT requerida fuera de desarrollo/pruebas.'
    };
  }

  return {
    userId: rawUserId,
    userEmail: rawUserEmail,
    userName: rawUserName,
    verifiedByJwt: false,
    authError: null
  };
}

export async function resolveRequestActorAsync(c: Context): Promise<ResolvedActor> {
  const syncActor = resolveRequestActor(c);
  if (!syncActor.authError || syncActor.verifiedByJwt) {
    return syncActor;
  }

  const isDevOrTest = process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'development';
  if (!isDevOrTest) {
    const bearerToken = readBearerToken(c);
    const jwtSecret = (process.env.SUPABASE_JWT_SECRET || '').trim();
    const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
    const supabaseKey = (
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
    ).trim();

    if (bearerToken && !jwtSecret && supabaseUrl && supabaseKey) {
      try {
        const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            apikey: supabaseKey
          }
        });
        if (res.ok) {
          const data = (await res.json()) as {
            id?: unknown;
            email?: unknown;
            user_metadata?: { full_name?: unknown };
          };
          if (typeof data.id === 'string' && data.id.trim()) {
            const verified: ResolvedActor = {
              userId: data.id.trim(),
              userEmail:
                typeof data.email === 'string' && data.email.trim()
                  ? data.email.trim().toLowerCase()
                  : null,
              userName:
                typeof data.user_metadata?.full_name === 'string' &&
                data.user_metadata.full_name.trim()
                  ? data.user_metadata.full_name.trim()
                  : null,
              verifiedByJwt: true,
              authError: null
            };
            if (c.req?.raw) {
              verifiedActorCache.set(c.req.raw, verified);
            }
            return verified;
          }
        }
      } catch {
        // Fall through to authError
      }
    }
  }

  return syncActor;
}

export function isUserSuspended(userId?: string | null, userEmail?: string | null): boolean {
  const uid = (userId || '').trim();
  const email = (userEmail || '').trim().toLowerCase();
  if (!uid && !email) return false;
  try {
    if (uid) {
      const byUid = db
        .query('SELECT status FROM admin_user_overrides WHERE user_id = ?')
        .get(uid) as { status?: string } | null;
      if (String(byUid?.status || '').trim().toUpperCase() === 'SUSPENDIDO') return true;
    }
    if (email) {
      const byEmail = db
        .query('SELECT status FROM admin_user_overrides WHERE lower(user_id) = ?')
        .get(email) as { status?: string } | null;
      if (String(byEmail?.status || '').trim().toUpperCase() === 'SUSPENDIDO') return true;
    }
  } catch {
    // admin_user_overrides table may not exist before initDatabase
  }
  return false;
}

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
