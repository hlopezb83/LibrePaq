import type { Context } from 'hono';
import { db } from './connection';
import { verifySupabaseHs256Jwt } from './auth-token';
export { rejectNonStringBodyCompanyId, readBodyCompanyId, readQueryCompanyId } from './request-company';

export interface ResolvedActor {
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  verifiedByJwt: boolean;
  authError: string | null;
}

const verifiedActorCache = new WeakMap<Request, ResolvedActor>();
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

export async function resolveActiveActor(c: Context) {
  const actor = await resolveRequestActorAsync(c);
  if (actor.authError) return { actor, denied: c.json({ error: actor.authError }, 401) };
  if (isUserSuspended(actor.userId, actor.userEmail)) {
    return { actor, denied: c.json({ error: 'USER_SUSPENDED: Tu cuenta ha sido suspendida por un administrador.' }, 403) };
  }
  return { actor, denied: null };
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
