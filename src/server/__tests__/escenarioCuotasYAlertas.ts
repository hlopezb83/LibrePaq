import { adminRoutes } from '../routes/admin.routes';

export const SUFFIX = crypto.randomUUID().slice(0, 8);
export const TEST_USER_ID = `usr_p5_${SUFFIX}`;
export const TEST_WS_ID = `ws_p5_${SUFFIX}`;
export const TEST_COMP_FIEL = `comp_p5_fiel_${SUFFIX}`;
export const TEST_COMP_NOFIEL = `comp_p5_nofiel_${SUFFIX}`;
export const TEST_SAT_IDS = [`sat_p5_1_${SUFFIX}`, `sat_p5_2_${SUFFIX}`, `sat_p5_3_${SUFFIX}`];
export const SUPER_HEADERS = { 'X-User-Email': 'hlopezb@gmail.com', 'X-User-Id': 'usr_owner_hlopez' };
export const JSON_HEADERS = { ...SUPER_HEADERS, 'Content-Type': 'application/json' };

export async function reqJson<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await adminRoutes.request(path, init);
  return { status: res.status, body: (await res.json()) as T };
}
