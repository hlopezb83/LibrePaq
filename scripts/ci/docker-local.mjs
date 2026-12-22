// Un contexto explícito prevalece sobre DOCKER_HOST, igual que en la CLI.
// Sólo sockets locales. Un host remoto no debe provocar un segundo intento.
export function isLocalDocker(readContext, env = process.env) {
  const endpoint = !env.DOCKER_CONTEXT && env.DOCKER_HOST || readContext();
  return /^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i.test(endpoint);
}
