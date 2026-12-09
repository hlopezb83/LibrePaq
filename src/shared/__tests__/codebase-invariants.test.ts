import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

function getAllSourceFiles(dir: string, fileList: string[] = []): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist' && entry.name !== '.git') {
        getAllSourceFiles(fullPath, fileList);
      }
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

describe('CI Architectural & Codebase Invariants', () => {
  const srcDir = path.resolve(process.cwd(), 'src');
  const allFiles = getAllSourceFiles(srcDir);

  test('Strict NASA Power of 10: strictly zero files exceed 350 lines in src/ and supabase/functions/', () => {
    const offendingFiles: { file: string; lines: number }[] = [];
    const edgeDir = path.resolve(process.cwd(), 'supabase', 'functions');
    const edgeFiles = fs.existsSync(edgeDir) ? getAllSourceFiles(edgeDir) : [];

    for (const file of [...allFiles, ...edgeFiles]) {
      const content = fs.readFileSync(file, 'utf8');
      const lineCount = content.split('\n').length;
      if (lineCount > 350) {
        offendingFiles.push({
          file: path.relative(process.cwd(), file),
          lines: lineCount
        });
      }
    }

    expect(offendingFiles).toEqual([]);
  });

  test('Client-Server Isolation: zero client files import from src/server/', () => {
    const clientFiles = allFiles.filter(
      (f) =>
        !f.includes(path.join('src', 'server')) &&
        !f.includes('__tests__') &&
        !f.endsWith('.d.ts')
    );

    const illegalImports: { file: string; importLine: string }[] = [];

    for (const file of clientFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split('\n');
      for (const line of lines) {
        if (
          (line.includes("from '") || line.includes('from "')) &&
          (line.includes('/server/') || line.includes('server/seeds') || line.includes('server/repositories'))
        ) {
          illegalImports.push({
            file: path.relative(process.cwd(), file),
            importLine: line.trim()
          });
        }
      }
    }

    expect(illegalImports).toEqual([]);
  });

  test('Strict Type Safety: zero ": any" or "as any" types in production non-test src/ files', () => {
    const businessFiles = allFiles.filter(
      (f) =>
        !f.includes('__tests__') &&
        !/\.test\.(ts|tsx)$/.test(f) &&
        !f.endsWith('.d.ts') &&
        !f.includes('vite-env') &&
        !f.includes('analytics.ts')
    );

    const anyMatches: { file: string; line: string }[] = [];

    for (const file of businessFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
        // Match explicit `: any` or `as any` not inside comments
        if (/:\s*any\b/.test(line) || /\bas\s+any\b/.test(line)) {
          anyMatches.push({
            file: path.relative(process.cwd(), file),
            line: trimmed
          });
        }
      }
    }

    expect(anyMatches).toEqual([]);
  });

  test('Client Secret Hygiene: zero files in src/ reference VITE_GEMINI_API_KEY', () => {
    const forbiddenVar = ['VITE', 'GEMINI', 'API', 'KEY'].join('_');
    const offendingFiles: string[] = [];

    for (const file of allFiles) {
      if (file.includes('__tests__')) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes(forbiddenVar)) {
        offendingFiles.push(path.relative(process.cwd(), file));
      }
    }

    expect(offendingFiles).toEqual([]);
  });

  test('UI-Data Boundary: zero files in src/views or src/components import from src/lib/supabase', () => {
    const uiFiles = allFiles.filter(
      (f) =>
        (f.includes(path.join('src', 'views')) || f.includes(path.join('src', 'components'))) &&
        !f.includes('__tests__')
    );
    const offending: { file: string; importLine: string }[] = [];
    for (const file of uiFiles) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      for (const line of lines) {
        if ((line.includes("from '") || line.includes('from "')) && line.includes('lib/supabase')) {
          offending.push({ file: path.relative(process.cwd(), file), importLine: line.trim() });
        }
      }
    }
    expect(offending).toEqual([]);
  });

  test('Context-Data Boundary: zero files in src/context import from src/lib/supabase', () => {
    const contextRoot = path.join(srcDir, 'context');
    const contextFiles = allFiles.filter(
      (f) => f.startsWith(contextRoot + path.sep) && !f.includes('__tests__') && !/\.test\.(ts|tsx)$/.test(f)
    );
    const offending: { file: string; importLine: string }[] = [];
    for (const file of contextFiles) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      for (const line of lines) {
        if ((line.includes("from '") || line.includes('from "')) && line.includes('lib/supabase')) {
          offending.push({ file: path.relative(process.cwd(), file), importLine: line.trim() });
        }
      }
    }
    expect(offending).toEqual([]);
  });

  test('Feature View Isolation: zero files in src/views/<A> import from sibling src/views/<B>', () => {
    const viewsRoot = path.join(srcDir, 'views');
    const viewFiles = allFiles.filter((f) => f.startsWith(viewsRoot + path.sep) && !f.includes('__tests__'));
    const crossImports: { file: string; importLine: string }[] = [];
    for (const file of viewFiles) {
      const rel = path.relative(viewsRoot, file);
      const featureDir = rel.split(path.sep)[0];
      if (!rel.includes(path.sep)) continue;
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      for (const line of lines) {
        const match = line.match(/from\s+['"]\.\.\/([a-z0-9-]+)\//i);
        if (match && match[1] && match[1] !== featureDir) {
          crossImports.push({ file: path.relative(process.cwd(), file), importLine: line.trim() });
        }
      }
    }
    expect(crossImports).toEqual([]);
  });

  test('Server Route-Repository Layering: zero files in src/server/routes call db directly', () => {
    const routesRoot = path.join(srcDir, 'server', 'routes');
    const routeFiles = allFiles.filter((f) => f.startsWith(routesRoot + path.sep) && !f.includes('__tests__'));
    const directDbUsages: { file: string; line: string }[] = [];
    for (const file of routeFiles) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      for (const line of lines) {
        if (/\bdb\.(query|prepare|transaction|exec)\b/.test(line)) {
          directDbUsages.push({ file: path.relative(process.cwd(), file), line: line.trim() });
        }
      }
    }
    expect(directDbUsages).toEqual([]);
  });
});
