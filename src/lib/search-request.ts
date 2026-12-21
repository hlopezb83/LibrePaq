// React Query aborta la espera al cambiar de filtro, empresa o sesión. Una
// búsqueda vacía (apertura o limpieza de filtros) no introduce demora.
export async function afterTyping<T>(search: string, signal: AbortSignal, load: () => Promise<T>) {
  signal.throwIfAborted();
  if (search.trim()) {
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', cancel);
        resolve();
      }, 160);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }
  signal.throwIfAborted();
  return load();
}
