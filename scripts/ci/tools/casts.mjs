import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

function unwrapped(node) {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)
    || ts.isSatisfiesExpression(node)) node = node.expression;
  return node;
}

const assertion = node => ts.isAsExpression(node) || ts.isTypeAssertionExpression(node);
function risk(type, src) {
  if (ts.isParenthesizedTypeNode(type) || ts.isTypeOperatorNode(type)) return risk(type.type, src);
  if (type.kind === ts.SyntaxKind.AnyKeyword || type.kind === ts.SyntaxKind.NeverKeyword) return 'forzado';
  if (ts.isArrayTypeNode(type) || (ts.isTypeReferenceNode(type)
    && ['Array', 'ReadonlyArray'].includes(type.typeName.getText(src)))) return 'arreglo';
  if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) {
    return type.types.map(t => risk(t, src)).find(Boolean);
  }
}

export function casts(file, code) {
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const hits = [];
  function visit(n) {
    if (assertion(n)) {
      const before = unwrapped(n.expression);
      const parse = ts.isCallExpression(before) && unwrapped(before.expression).getText(src).replace(/\s/g, '') === 'JSON.parse';
      const reason = parse ? 'JSON sin validar' : assertion(before) ? 'encadenado' : risk(n.type, src);
      if (reason) hits.push(file + ':' + (1 + src.getLineAndCharacterOfPosition(n.getStart(src)).line) + ' ' + reason);
    }
    ts.forEachChild(n, visit);
  }
  visit(src);
  return hits;
}

export function audit() {
  const files = execFileSync('git', ['ls-files', '-z', 'src', 'server.ts', 'supabase/functions'],
    {encoding:'utf8'}).split('\0').filter(f => /\.[cm]?tsx?$/.test(f)
    && !/(?:__tests__\/|\.(?:test|spec)\.[cm]?tsx?$|_test\.ts$|\.d\.ts$|\/fixtures\/)/.test(f));
  if (!files.length) throw Error('No se encontró código de aplicación');
  const hits = files.flatMap(file => casts(file, readFileSync(file, 'utf8')));
  console.log(files.length, 'archivos revisados,', hits.length, 'conversiones de riesgo');
  if (hits.length) {
    console.error(hits.join('\n'));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) audit();
