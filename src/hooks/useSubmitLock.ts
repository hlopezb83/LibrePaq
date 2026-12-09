import { useCallback, useMemo, useRef } from 'react';

export interface SubmitLock {
  isLocked: () => boolean;
  tryAcquire: () => boolean;
  release: () => void;
  runLocked: <T>(fn: () => Promise<T> | T) => Promise<T | undefined>;
}

/**
 * Candado síncrono basado en `useRef<boolean>` para prevenir doble envío
 * (doble clic rápido o tecla Enter repetida) antes de que React re-renderice `isPending`.
 */
export function useSubmitLock(): SubmitLock {
  const lockedRef = useRef(false);

  const isLocked = useCallback(() => lockedRef.current, []);

  const tryAcquire = useCallback(() => {
    if (lockedRef.current) return false;
    lockedRef.current = true;
    return true;
  }, []);

  const release = useCallback(() => {
    lockedRef.current = false;
  }, []);

  const runLocked = useCallback(
    async <T>(fn: () => Promise<T> | T): Promise<T | undefined> => {
      if (!tryAcquire()) return undefined;
      try {
        return await fn();
      } finally {
        release();
      }
    },
    [tryAcquire, release]
  );

  return useMemo(
    () => ({ isLocked, tryAcquire, release, runLocked }),
    [isLocked, tryAcquire, release, runLocked]
  );
}

export {
  useLockedMutation,
  wrapMutationWithLock,
  type LockedMutationResult
} from './useLockedMutation';
