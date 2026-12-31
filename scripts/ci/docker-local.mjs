import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

// Un contexto explícito prevalece sobre DOCKER_HOST, igual que en la CLI.
// Sólo sockets locales. Un host remoto no debe provocar un segundo intento.
export function isLocalDocker(readContext, env = process.env) {
  const endpoint = !env.DOCKER_CONTEXT && env.DOCKER_HOST || readContext();
  return /^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i.test(endpoint);
}

export function localDocker() {
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true }).trim();
  assert.ok(isLocalDocker(() => docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}')), 'Se necesita Docker local');
  return docker;
}

// Cada llamada a psql usa una sesión nueva. El SQL viaja por stdin, sin archivos compartidos.
export async function connectPostgres(id, { quiet = false, timeout } = {}) {
  for (let n = 0; ; n++) {
    if (n === 90) throw Error('PostgreSQL local no arrancó en 90 segundos');
    if (spawnSync('docker', ['exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'supabase_admin'],
      { windowsHide: true }).status === 0) break;
    await sleep(1000);
  }
  return (input, db = 'postgres') => {
    const result = spawnSync('docker', ['exec', '-i', id, 'psql', '-U', 'supabase_admin', '-d', db,
      quiet ? '-XqAt' : '-XAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input, encoding: 'utf8', windowsHide: true, timeout });
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error(result.stdout.slice(-350) + '\n' + result.stderr.slice(-1600));
    return result.stdout.trim();
  };
}
