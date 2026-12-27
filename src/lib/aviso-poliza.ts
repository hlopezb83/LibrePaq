// Solo una señal de invalidación. Cada pestaña vuelve a leer con su propia sesión.
function canal(company: string) {
  try {
    if (typeof window.BroadcastChannel === 'function') return new window.BroadcastChannel('lp-polizas-' + company);
  } catch { /* La actualización manual sigue disponible. */ }
  return undefined;
}

export function avisarCambioPoliza(company: string) {
  const channel = canal(company);
  channel?.postMessage('guardada');
  channel?.close();
}

export function recibirCambioPoliza(company: string, refresh: () => void) {
  const channel = canal(company);
  if (channel) channel.onmessage = e => { if (e.data === 'guardada') refresh(); };
  return () => channel?.close();
}
