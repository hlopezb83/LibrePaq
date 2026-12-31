import { useCallback, useEffect } from 'react';

/**
 * Registers a browser `beforeunload` confirmation prompt only while `enabled` is true
 * to prevent accidental tab close or page refresh with unsaved form data.
 */
export function useUnsavedChangesGuard(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [enabled]);
}

export function useDirtyChange(dirty: boolean, onDirtyChange?: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
}

export function useRequestClose(
  saving: boolean,
  dirty: boolean,
  setConfirm: (show: boolean) => void,
  onClose: () => void
) {
  return useCallback(() => {
    if (saving) return;
    setConfirm(dirty);
    if (!dirty) onClose();
  }, [saving, dirty, setConfirm, onClose]);
}
