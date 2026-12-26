#!/usr/bin/env bash
set -euo pipefail

# Sólo el workflow de main tiene permiso de escritura de paquetes.
[[ "$GITHUB_REF" == refs/heads/main && "$GITHUB_ACTIONS" == true ]]
export REGISTRY_AUTH_FILE="$DOCKER_CONFIG/config.json"
test -s "$REGISTRY_AUTH_FILE"
plan="$(node --input-type=module <<'NODE'
import { pin, selection } from './scripts/ci/image-lock.mjs';
for (const tag of Object.values(selection('both'))) {
  const { origin, mirror, digest } = pin(tag);
  if (!mirror) throw Error('Repositorio desconocido');
  console.log(origin, mirror, mirror.split('@')[0] + ':sha-' + digest.slice(7));
}
NODE
)"
while read -r origin mirror target; do
  expected="${mirror##*@sha256:}"
  verify() {
    local actual
    actual="$(skopeo inspect --raw "docker://$mirror" | sha256sum)" || return 1
    [[ "${actual%% *}" == "$expected" ]]
  }
  echo "Verificando $origin"
  if ! verify 2>/dev/null; then
    skopeo copy --retry-times 5 --preserve-digests "docker://$origin" "docker://$target"
    verify
  fi
done <<< "$plan"
