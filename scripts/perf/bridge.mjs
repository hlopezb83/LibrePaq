import { existsSync } from 'node:fs';

// El puente es una dependencia local opcional del laboratorio de Supabase.
export async function loadBridge(part) {
  if (!['config', 'docker', 'fixtures', 'services'].includes(part)) {
    throw new Error('Módulo de prueba desconocido.');
  }
  const url = new URL('../../../LibreCarga/scripts/puente/local-' + part + '.mjs', import.meta.url);
  if (!existsSync(url)) {
    throw new Error('Esta prueba necesita la copia local de LibreCarga junto a LibrePaq. Consulta docs/rendimiento/README.md.');
  }
  return import(url.href);
}
