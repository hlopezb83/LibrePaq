import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repos = { lc: 'jfcaicedoobando-arch/librecarga', lp: 'hlopezb83/LibrePaq' };
const bootstrap = 'codex/puente-contable';
const stacked = ref => /^(?:codex\/ci-homologacion|codex\/deuda-0[1-6])$/.test(ref ?? '');
const sha = value => {
  assert.match(value, /^[0-9a-f]{40}$/);
  return value;
};

export function relevant(paths) {
  // Unknown paths and renames into docs still require compatibility.
  return paths.some(p => !/^(?:docs\/|\.github\/ISSUE_TEMPLATE\/|LICENSE$|[^/]+\.md$|src\/features\/(?:crm|pricing|cotizacion)\/|src\/views\/(?:LandingPageView|PrivacyView)\.tsx$)/i.test(p));
}

function changed(base, head) {
  try {
    const diff = execFileSync('git', ['diff', '--no-ext-diff', '--no-textconv', '--no-renames',
      '--name-only', '-z', sha(base), sha(head), '--'], { encoding: 'utf8' });
    return relevant(diff.split('\0').filter(Boolean));
  } catch { return true; }
}

export function companion(body, repo) {
  const lines = (body || '').split(/\r?\n/).filter(row => /^Puente-PR\s*:/i.test(row.trim()));
  if (!lines.length) return null;
  assert.equal(lines.length, 1, 'Se requiere una sola referencia Puente-PR');
  const parts = lines[0].trim().match(/^Puente-PR:\s*https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\s*$/i);
  assert.ok(parts && parts[1].toLowerCase() === repo.toLowerCase(), 'Referencia Puente-PR inválida');
  return Number(parts[2]);
}

export async function api(repo, path) {
  const response = await fetch('https://api.github.com/repos/' + repo + '/' + path, {
    headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(20000), redirect: 'error',
  });
  if (!response.ok) throw Error('No se pudo fijar la revisión de ' + repo + ' (HTTP ' + response.status + ')');
  return response.json();
}

// Durante la primera incorporación un main aún puede carecer por completo del puente.
// Sólo la pareja original y su push pueden usar la rama transitoria en ese caso.
export async function stableRevision(local, pr, isPush, get = api) {
  const peer = repos[local === 'lc' ? 'lp' : 'lc'];
  if (pr?.base.ref === bootstrap || stacked(pr?.base.ref)) return sha((await get(peer, 'commits/' + pr.base.ref)).sha);
  const main = sha((await get(peer, 'commits/main')).sha);
  const first = pr?.head.ref === bootstrap && pr.number === (local === 'lc' ? 648 : 8);
  if (!first && !isPush) return main;
  const marker = local === 'lc' ? 'supabase/migrations/20261227000001_librecarga.sql'
    : 'drizzle/migrations/0157_librepaq_integracion.sql';
  const history = await get(peer, 'commits?sha=' + main + '&per_page=1&path=' + marker);
  assert.ok(Array.isArray(history), 'Historial del puente inválido');
  return history.length ? main : sha((await get(peer, 'commits/' + bootstrap)).sha);
}

export async function resolvePlan(repository, event, commit, get = api, detect = changed) {
  const local = Object.keys(repos).find(k => repos[k].toLowerCase() === repository.toLowerCase());
  assert.ok(local, 'Repositorio inesperado');
  const other = local === 'lc' ? 'lp' : 'lc';
  const pr = event.pull_request;
  const current = sha(pr?.head.sha ?? commit);
  const target = pr?.base.ref === bootstrap || stacked(pr?.base.ref) ? pr.base.ref : 'main';
  const linked = companion(pr?.body, repos[other]);
  if (pr?.head.ref === 'codex/ci-homologacion' && target === bootstrap && !linked) throw Error('Falta el PR vinculado.');
  if (stacked(target) && /^codex\/deuda-0[1-7]$/.test(pr.head.ref)) {
    assert.ok(linked, 'Falta el PR vinculado de esta oleada.');
    assert.equal(pr.head.repo.full_name.toLowerCase(),repos[local].toLowerCase());
  }
  if (!linked && !detect(pr?.base.sha || event.before, commit)) return [];
  const row = (slot, peer) => ({ slot, [local]: current, [other]: sha(peer) });
  const stable = await stableRevision(local, pr, !pr && !!event.before, get);
  const rows = [row('stable', stable)];
  if (linked) {
    const peer = await get(repos[other], 'pulls/' + linked);
    assert.equal(peer.state, 'open');
    assert.equal(peer.base.ref, target);
    assert.equal(peer.head.repo.full_name.toLowerCase(), repos[other].toLowerCase());
    assert.equal(companion(peer.body, repos[local]), pr.number, 'Puente-PR no es recíproco');
    rows.push(row('paired', peer.head.sha));
  }
  return rows;
}

export async function fromEvent() {
  if (process.env.GITHUB_EVENT_NAME === 'schedule') return []; // La ejecución nocturna conjunta pertenece a LibreCarga.
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  return resolvePlan(process.env.GITHUB_REPOSITORY, event, process.env.GITHUB_SHA);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const plan = await fromEvent();
  appendFileSync(process.env.GITHUB_OUTPUT, 'matrix=' + JSON.stringify(plan) + '\n');
  console.log('Revisiones para el laboratorio', plan);
}
