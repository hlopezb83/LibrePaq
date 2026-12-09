import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseCopyToClipboardOptions<K extends string = string> {
  defaultDurationMs?: number;
  onSuccess?: (text: string, key: K) => void;
  onError?: (text: string, key: K) => void;
}

/**
 * Escribe texto en el portapapeles de forma segura sin lanzar excepciones cuando
 * la Clipboard API no está disponible o el navegador rechaza el permiso.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copies text to the clipboard and manages a timed copied indicator (`copiedKey`)
 * with automatic timer cleanup on unmount or repeated copies.
 */
export function useCopyToClipboard<K extends string = string>(
  durationOrOptions: number | UseCopyToClipboardOptions<K> = 2000
) {
  const defaultDurationMs =
    typeof durationOrOptions === 'number'
      ? durationOrOptions
      : (durationOrOptions.defaultDurationMs ?? 2000);

  const [copiedKey, setCopiedKey] = useState<K | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const callbacksRef = useRef<Pick<UseCopyToClipboardOptions<K>, 'onSuccess' | 'onError'>>({});
  callbacksRef.current =
    typeof durationOrOptions === 'number'
      ? {}
      : { onSuccess: durationOrOptions.onSuccess, onError: durationOrOptions.onError };

  const reset = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setCopiedKey(null);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const copy = useCallback(
    async (
      text: string,
      key: K = 'default' as K,
      durationMs = defaultDurationMs
    ): Promise<boolean> => {
      const ok = await copyTextToClipboard(text);
      if (!ok) {
        if (isMountedRef.current) {
          callbacksRef.current.onError?.(text, key);
        }
        return false;
      }
      if (!isMountedRef.current) return true;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      setCopiedKey(key);
      callbacksRef.current.onSuccess?.(text, key);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (isMountedRef.current) {
          setCopiedKey(null);
        }
      }, durationMs);
      return true;
    },
    [defaultDurationMs]
  );

  return { copiedKey, isCopied: copiedKey !== null, copy, reset };
}
