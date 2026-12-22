import { reportFailure } from './puente-diagnostico.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

async function run(script, ...args) {
  const child = spawn(process.execPath, ['scripts/puente/' + script, ...args], { stdio: 'inherit' });
  const [code, signal] = await once(child, 'exit');
  if (code !== 0) throw Error(script + ' falló (' + (signal ?? code) + ')');
}

// El laboratorio publica cada etapa mediante un reemplazo atómico del informe.
// apps.mjs vuelve a verificar la red privada antes de compilar ambos sitios.
export async function prepareLab(out, execute = run) {
  if (existsSync(out)) throw Error('El directorio de evidencia debe ser nuevo');
  const report = join(out, 'resultado.json');
  let finished = false;
  async function build() {
    for (;;) {
      if (existsSync(report) && JSON.parse(readFileSync(report, 'utf8')).etapas[0].estado === 'aprobado') {
        return execute('browser/apps.mjs', '--build', 'lc', 'lp');
      }
      if (finished) throw Error('Falta la plataforma local del puente');
      await sleep(250);
    }
  }
  const api = execute('local-evidence.mjs', '--run', '--out', out).finally(() => { finished = true; });
  const results = await Promise.allSettled([api, build()]);
  if (results[0].status === 'rejected') reportFailure(report);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await prepareLab('evidencia-puente');
  // Recién después de las 30 etapas, preparar la bienvenida de los perfiles ficticios.
  const local = await import(pathToFileURL(resolve('scripts/puente/local-docker.mjs')));
  local.assertLocalDocker();
  const name=local.containerName('lp','db');
  const scope=local.docker(['inspect','--format',
    '{{index .Config.Labels "dev.librecarga.puente-contable"}} {{.HostConfig.NetworkMode}}',name]).stdout.trim();
  if (name!=='pc-lp-db' || scope!=='local-v1 pc-puente-interno' ||
    local.docker(['network','inspect','--format','{{.Internal}}',local.net]).stdout.trim()!=='true')
    throw Error('El laboratorio del puente debe estar aislado');
  try {
    local.sql('lp',readFileSync(new URL('./puente-usuarios.sql',import.meta.url),'utf8'));
  } catch {
    throw Error('Puente · No se pudo preparar la bienvenida de las cuentas ficticias');
  }
}
