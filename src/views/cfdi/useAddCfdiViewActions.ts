import { useEffect } from 'react';
import type React from 'react';

export function useAddCfdiKeyboardShortcuts(params: {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  isReadOnlyClient: boolean;
  setIsSimulatorOpen: (open: boolean) => void;
}) {
  const { fileInputRef, isReadOnlyClient, setIsSimulatorOpen } = params;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'F3' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const searchInput = document.getElementById('add-search') as HTMLInputElement | null;
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
          searchInput.select();
        }
        return;
      }
      const el = document.activeElement as HTMLElement | null;
      const tag = (el?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || el?.isContentEditable) return;

      if (e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        document.getElementById('add-search')?.focus();
      } else if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'u' && !isReadOnlyClient) {
          e.preventDefault();
          fileInputRef.current?.click();
        } else if (key === 's' && !isReadOnlyClient) {
          e.preventDefault();
          setIsSimulatorOpen(true);
        } else if (key === 'f') {
          e.preventDefault();
          document.getElementById('add-search')?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fileInputRef, isReadOnlyClient, setIsSimulatorOpen]);
}

export function useAddCfdiEscapeSelection(params: {
  selectedCount: number;
  isAnyBatchPending: boolean;
  clearSelection: () => void;
}) {
  const { selectedCount, isAnyBatchPending, clearSelection } = params;

  useEffect(() => {
    if (selectedCount === 0) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('dialog[open]')) return;
      if (isAnyBatchPending) return;
      clearSelection();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [selectedCount, isAnyBatchPending, clearSelection]);
}

export function useSoapPanelUrlSync(params: {
  isReadOnlyClient: boolean;
  setShowSoapFielPanel: (show: boolean) => void;
}) {
  const { isReadOnlyClient, setShowSoapFielPanel } = params;
  useEffect(() => {
    if (isReadOnlyClient) {
      setShowSoapFielPanel(false);
      return;
    }
    if (
      typeof window !== 'undefined' &&
      (window.location.search.includes('sat=open') || window.location.search.includes('openSat=true'))
    ) {
      setShowSoapFielPanel(true);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          document.getElementById('sat-soap-fiel-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
    }
  }, [isReadOnlyClient, setShowSoapFielPanel]);
}
