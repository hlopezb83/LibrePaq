import React, { useEffect } from 'react';
import { useFloating, autoUpdate, offset, flip, shift, size } from '@floating-ui/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Account, AccountWithBalance } from '../../shared/types';

export function useListaDeCuentas(
  disabled:boolean, effectiveOpen:boolean, setIsOpen:(open:boolean)=>void,
  listRef:React.RefObject<HTMLDivElement|null>, filteredAccounts:(Account | AccountWithBalance)[],
  highlightedIndex:number, containerRef:React.RefObject<HTMLDivElement|null>,
  setQuery:(value:string)=>void, setIsTyping:(value:boolean)=>void, bankLabels?: ReadonlyMap<string, string>
) {
  const { refs, floatingStyles } = useFloating({
    strategy: 'fixed',
    open: effectiveOpen,
    onOpenChange: (nextOpen) => {
      if (!disabled) setIsOpen(nextOpen);
    },
    middleware: [
      offset(4),
      flip(),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ rects, availableHeight, elements }) {
          const maxW = typeof window !== 'undefined' ? Math.max(280, window.innerWidth - 32) : 360;
          Object.assign(elements.floating.style, {
            width: `${Math.min(Math.max(rects.reference.width, bankLabels ? 410 : 320), maxW)}px`
          });
          if (listRef.current) {
            const maxListH = Math.max(120, Math.min(240, availableHeight - 48));
            listRef.current.style.maxHeight = `${maxListH}px`;
          }
        }
      })
    ],
    whileElementsMounted: autoUpdate
  });

  const rowVirtualizer = useVirtualizer({
    count: effectiveOpen ? filteredAccounts.length : 0,
    getScrollElement: () => listRef.current,
    getItemKey: React.useCallback((index: number) => filteredAccounts[index]!.id, [filteredAccounts]),
    estimateSize: index => bankLabels?.has(filteredAccounts[index]!.id) ? 66 : 36,
    overscan: 6
  });

  useEffect(() => {
    if (!effectiveOpen || !listRef.current || filteredAccounts.length === 0) return;
    rowVirtualizer.scrollToIndex(highlightedIndex, { align: 'auto' });
  }, [highlightedIndex, effectiveOpen, filteredAccounts.length, rowVirtualizer]);

  useEffect(() => {
    if (!effectiveOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!refs.floating.current || !refs.floating.current.contains(target))
      ) {
        setIsOpen(false);
        setQuery('');
        setIsTyping(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [effectiveOpen, refs.floating]);
  return {refs, floatingStyles, rowVirtualizer};
}
