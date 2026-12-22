// Nunca abre una conexión. Acepta dos manifiestos sin datos de aplicación.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kinds = ['auth_hook','column_acl','columns','constraints','effective_columns','exec',
  'function_owners','functions','grants','indexes','owners','policies','schema_access','seq_acl','sequences',
  'storage','tables','triggers','views'];
const read = file => readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
function parse(file) {
  const data = JSON.parse(read(file));
  assert(Array.isArray(data));
  assert.deepEqual(data.map(row => row.kind).sort(), kinds, 'Manifiesto incompleto');
  return new Map(data.map(({kind, manifest}) => {
    assert(Array.isArray(manifest) && manifest.length);
    const items = new Map(manifest);
    assert.equal(items.size,manifest.length);
    for (const [name,hash] of items) {
      assert(typeof name === 'string' && name.length > 0);
      assert.match(hash,/^[a-f0-9]{32}$/);
    }
    return [kind,items];
  }));
}

const [left, right, extra] = process.argv.slice(2);
if (left === '--sql' && !right) {
  const source = read(new URL('./erp-catalog.sql',import.meta.url));
  const parts = source.split(') select md5(string_agg(');
  assert.equal(parts.length,2);
  console.log('BEGIN READ ONLY;\nSET LOCAL search_path=public;\n' + parts[0] +
    ') SELECT json_agg(q ORDER BY kind) FROM (SELECT kind, jsonb_agg(jsonb_build_array(k,md5(v)) ORDER BY k COLLATE "C") AS manifest FROM catalog GROUP BY kind) q;\nROLLBACK;');
} else {
  assert(left && right && !extra,'Uso --sql o dos archivos JSON');
  const a = parse(left), b = parse(right);
  const differences = [];
  for (const kind of kinds) {
    const x = a.get(kind), y = b.get(kind);
    for (const name of [...new Set([...x.keys(),...y.keys()])].sort()) {
      if (x.get(name) !== y.get(name)) {
        differences.push({kind,name,side:!x.has(name)?'right':!y.has(name)?'left':'changed'});
      }
    }
  }
  console.log(JSON.stringify(differences,null,2));
  if (differences.length) process.exitCode = 2;
}
