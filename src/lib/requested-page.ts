// Adelanta únicamente el código de la ruta solicitada. Las consultas siguen dentro de la vista autorizada.
export async function preloadRequestedPage(path: string) {
  switch (path) {
    case '/': return import('../views/DashboardView');
    case '/add': return import('../views/AddCfdiView');
    case '/polizas': return import('../views/PolizasView');
    default: return undefined;
  }
}
