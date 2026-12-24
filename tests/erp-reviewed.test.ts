import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { format, replica, bankRegistry } from '../scripts/ci/erp-reviewed.json';

const kinds = [
  'auth_hook', 'column_acl', 'columns', 'constraints', 'effective_columns', 'exec', 'function_owners',
  'functions', 'grants', 'indexes', 'owners', 'policies', 'schema_access', 'seq_acl', 'sequences',
  'storage', 'tables', 'triggers', 'views'
];
const other = '0'.repeat(32);
function manifest(side: 0 | 1, marker: boolean, guarded: boolean, drift = false) {
  return kinds.map(kind => {
    const entries: [string, string][] = [['control', drift && kind === 'grants' ? '1'.repeat(32) : other]];
    if (kind === 'functions') {
      for (const [name, pair] of Object.entries(format)) {
        const expected = guarded && name === bankRegistry.name ? bankRegistry.pair : pair;
        entries.push([name, expected[side]!]);
      }
      if (marker) entries.push([bankRegistry.marker, bankRegistry.digest]);
    }
    if (side === 0 && (kind === 'functions' || kind === 'exec' || kind === 'function_owners')) {
      for (const [name, digest] of Object.entries(replica)) entries.push([name, digest[kind]]);
    }
    return { kind, manifest: entries };
  });
}

test('el inventario sólo admite las dos versiones revisadas de reclasificación en su etapa', () => {
  const folder = mkdtempSync(join(tmpdir(), 'lp-inventario-'));
  const paths = [join(folder, 'replica.json'), join(folder, 'git.json')];
  const check = (left: boolean, right: boolean, guarded: boolean, drift = false) => {
    writeFileSync(paths[0]!, JSON.stringify(manifest(0, left, guarded)));
    writeFileSync(paths[1]!, JSON.stringify(manifest(1, right, guarded, drift)));
    const result = spawnSync('node', ['scripts/ci/erp-reviewed.mjs', ...paths], {
      cwd: join(import.meta.dir, '..'), windowsHide: true, encoding: 'utf8'
    });
    if (result.error) throw result.error;
    return result.status;
  };
  try {
    expect(check(false, false, false)).toBe(0);
    expect(check(true, true, true)).toBe(0);
    expect(check(true, true, false)).toBe(1);
    expect(check(false, false, true)).toBe(1);
    expect(check(true, false, true)).toBe(1);
    expect(check(true, true, true, true)).toBe(1);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 20000);
