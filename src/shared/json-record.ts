export function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function decodeRecord(text: string): Record<string, unknown> | null {
  const value: unknown = JSON.parse(text);
  return isJsonRecord(value) ? value : null;
}
