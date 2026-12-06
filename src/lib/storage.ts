/** Helpers seguros para lectura/escritura en localStorage sin boilerplate try/catch repetido. */
export function readStorageItem(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function writeStorageItem(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

export function removeStorageItem(key: string): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}
