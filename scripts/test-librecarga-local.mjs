// El fallback histórico de cierres espera PGRST202 al faltar una RPC en CI.
// Resolver esa ruta aquí permite ejecutar Bun sin apuntarlo a un proyecto remoto.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const server = createServer((_req, res) => {
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ code: 'PGRST202', message: 'Function not present in local test catalog' }));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const child = spawn('bun', ['test', ...(process.argv.includes('--coverage') ? ['--coverage','--coverage-reporter=lcov','--coverage-dir=reports/coverage'] : [])], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      LIBREPAQ_DB_PATH: ':memory:',
      // Mantener el nombre del proyecto de CI en la ruta para isCiMockSupabaseMode.
      VITE_SUPABASE_URL: 'http://127.0.0.1:' + server.address().port + '/ci-mock.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'ci-mock-anon-key-for-unit-tests-only',
    },
  });
  const [code] = await once(child, 'exit');
  process.exitCode = code ?? 1;
} finally {
  server.close();
}
