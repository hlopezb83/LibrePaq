import { isJsonRecord } from '../../shared/json-record';
export function isValidAnexo24AccountCode(code: string): boolean {
  return (
    /^[A-Za-z0-9]{1,8}(?:[.-][A-Za-z0-9]{1,8}){1,4}$/.test(code) ||
    /^[A-Za-z0-9]{2,20}$/.test(code)
  );
}

// Conserva el índice original para que el diagnóstico señale la fila incorrecta.
export function xmlNodes(value: unknown): Record<string, unknown>[] {
  if (value == null) return [];
  const nodes: unknown[] = Array.isArray(value) ? value : [value];
  return nodes.map(node => isJsonRecord(node) ? node : {});
}
