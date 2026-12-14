export function sourceDigest(support?: string) {
  if (support?.length !== 71) return null;
  return /^sha256:([\da-f]{64})$/.exec(support ?? '')?.[1] ?? null;
}
export async function sha256Hex(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, '0')).join('');
}
