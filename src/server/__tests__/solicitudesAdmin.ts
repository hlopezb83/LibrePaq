import { adminRoutes } from '../routes/admin.routes';

export const SUPER_HEADERS = { 'X-User-Email': 'hlopezb@gmail.com', 'X-User-Id': 'usr_owner_hlopez' };
export const JSON_HEADERS = { ...SUPER_HEADERS, 'Content-Type': 'application/json' };
export const jsonReq = (headers: Record<string, string>, method: string, body?: unknown): RequestInit => ({
  method,
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: body !== undefined ? JSON.stringify(body) : undefined
});

export async function reqJson<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await adminRoutes.request(path, init);
  return { status: res.status, body: (await res.json()) as T };
}
