import { adminRoutes } from '../routes/admin.routes';

export const SUFFIX = crypto.randomUUID().slice(0, 8);
export const SUPPORT_ID = `usr_sup_${SUFFIX}`;
export const BILLING_ID = `usr_bil_${SUFFIX}`;
export const PROMOTED_SUPER_ID = `usr_psup_${SUFFIX}`;
export const REGULAR_ID = `usr_reg_${SUFFIX}`;
export const WS_ID = `ws_bug_${SUFFIX}`;
export const COMP_LOW = `comp_low_${SUFFIX}`;
export const COMP_HIGH = `comp_high_${SUFFIX}`;
export const COMP_DEMO = `comp_demo_${SUFFIX}`;
export const COMP_DEL = `comp_del_${SUFFIX}`;
export const SAT_IDS = [`sat_b1_${SUFFIX}`, `sat_b2_${SUFFIX}`, `sat_b3_${SUFFIX}`];

export const SUPER_HEADERS = { 'X-User-Email': 'hlopezb@gmail.com', 'X-User-Id': 'usr_owner_hlopez' };
export const jsonReq = (headers: Record<string, string>, method: string, body?: unknown): RequestInit => ({
  method,
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: body !== undefined ? JSON.stringify(body) : undefined
});

export async function reqJson<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await adminRoutes.request(path, init);
  return { status: res.status, body: (await res.json()) as T };
}
