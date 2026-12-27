import { useEffect, useState } from 'react';

/** Verifica si una fila de conciliación coincide con la búsqueda (texto o monto sin comas/$). */
export function matchesConciliacionQuery(
  query: string,
  fields: ReadonlyArray<string | number | null | undefined>
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (/^=\s*\$?[\d,]+(?:\.\d{1,2})?$/.test(q)) {
    const value = Number(q.slice(1).replace(/[$,\s]/g, ''));
    return fields.some(f => typeof f === 'number' && f > 0 && f.toFixed(2) === value.toFixed(2));
  }
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(q);
  if (date) {
    const iso = date[3] + '-' + date[2]!.padStart(2, '0') + '-' + date[1]!.padStart(2, '0');
    const day = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(day.valueOf()) && day.toISOString().startsWith(iso) &&
      fields.some(field => typeof field === 'string' && (field === iso || field.startsWith(iso + 'T') || field.toLowerCase().includes(q)));
  }
  const qNumeric = q.replace(/[$,\s]/g, '');
  return fields.some((field) => {
    if (field === null || field === undefined) return false;
    if (typeof field === 'number') {
      if (field <= 0) return false;
      const raw = field.toFixed(2);
      const formatted = field.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return raw.includes(qNumeric) || formatted.toLowerCase().includes(q);
    }
    return field.toLowerCase().includes(q);
  });
}

/** Estado de búsqueda unificada y atajo de teclado `/` para enfocar el filtro de movimientos. */
export function useConciliacionSearch(
  companyId: string,
  effectiveBankId: string,
  year?: number,
  period?: number
) {
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setSearchQuery('');
  }, [companyId, effectiveBankId, year, period]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]')) return;
      const el = document.activeElement as HTMLElement | null;
      const tag = (el?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || el?.isContentEditable) return;
      const searchEl = document.getElementById('conciliacion-search') as HTMLInputElement | null;
      if (searchEl) {
        e.preventDefault();
        searchEl.focus();
        searchEl.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return { searchQuery, setSearchQuery };
}
