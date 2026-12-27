import { useState } from 'react';
import { getButtonClasses } from './ui';

export function useListBlock(total: number, identity: string, limit = 50) {
  const [position, setPosition] = useState({ identity, page: 0 });
  const pages = Math.ceil(total / limit);
  const page = identity === position.identity ? Math.min(position.page, Math.max(0, pages - 1)) : 0;
  const start = page * limit;
  const end = Math.min(start + limit, total);
  return { total, pages, page, start, end, go: (next: number) => {
    if (next >= 0 && next < pages) setPosition({ identity, page: next });
  } };
}

export function ListBlocks({ block, label }: { block: ReturnType<typeof useListBlock>; label: string }) {
  if (block.pages < 2) return null;
  const css = getButtonClasses('secondary', 'sm', 'min-h-10');
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs font-medium text-slate-700">
      <button type="button" className={css} disabled={!block.page} onClick={() => block.go(block.page - 1)}>Anterior</button>
      <span aria-live="polite" className="font-mono tabular-nums">{block.start + 1}–{block.end} de {block.total}</span>
      <button type="button" className={css} disabled={block.page + 1 === block.pages} onClick={() => block.go(block.page + 1)}>Siguiente</button>
    </nav>
  );
}
