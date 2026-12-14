export function isValidAnexo24AccountCode(code: string): boolean {
  return (
    /^[A-Za-z0-9]{1,8}(?:[.-][A-Za-z0-9]{1,8}){1,4}$/.test(code) ||
    /^[A-Za-z0-9]{2,20}$/.test(code)
  );
}

export function asArray<T>(val: T | T[] | undefined): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}
