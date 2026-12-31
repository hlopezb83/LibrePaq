import { useEffect } from 'react';

export function isEditingText() {
  const active = document.activeElement as HTMLElement | null;
  const tag = active?.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || !!active?.isContentEditable;
}

export function isSearchShortcut(e: KeyboardEvent) {
  return !e.ctrlKey && !e.metaKey && (e.altKey ? e.key.toLowerCase() === 'f' : e.key === '/');
}

export function selectSearch(e: KeyboardEvent, id: string) {
  const input = document.getElementById(id) as HTMLInputElement | null;
  if (!input) return false;
  e.preventDefault();
  input.focus();
  input.select();
  return true;
}

export function useSearchShortcut(id: string, { f3 = false } = {}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const force = f3 && e.key === 'F3' && !e.altKey && !e.ctrlKey && !e.metaKey;
      if (force || (isSearchShortcut(e) && !isEditingText())) selectSearch(e, id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [id, f3]);
}
