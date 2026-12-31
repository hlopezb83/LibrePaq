import { isEditingText, isSearchShortcut, selectSearch } from '../../hooks/useSearchShortcut';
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
        selectSearch(e, 'add-search');
        return;
      }
      if (isEditingText()) return;

      if (isSearchShortcut(e)) {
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

export function scrollToVaultSection(id: 'cfdi-table-wrapper' | 'sat-soap-fiel-section') {
  requestAnimationFrame(() => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

export function openSatDownload(setOpen: (show: boolean) => void) {
  setOpen(true);
  // El panel necesita un cuadro adicional para montarse antes de desplazar la página.
  requestAnimationFrame(() => scrollToVaultSection('sat-soap-fiel-section'));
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
      openSatDownload(setShowSoapFielPanel);
    }
  }, [isReadOnlyClient, setShowSoapFielPanel]);
}
