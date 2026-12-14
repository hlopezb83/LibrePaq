import { readView } from './vistas-codigo';
import { readPolizaComponent } from './polizas-codigo';
import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MutateOptions, UseMutationResult } from '@tanstack/react-query';
import { DropdownMenu } from '../src/components/ui/DropdownMenu';
import { copyTextToClipboard } from '../src/hooks/useCopyToClipboard';
import { computeFloatingPopoverCoordinates } from '../src/hooks/useFloatingPopoverPosition';
import { wrapMutationWithLock } from '../src/hooks/useLockedMutation';
import {
  useLockedMutation as reexportedUseLockedMutation,
  wrapMutationWithLock as reexportedWrapMutationWithLock,
  type SubmitLock
} from '../src/hooks/useSubmitLock';
import { parseDraftNumber, sanitizeDecimalInput } from '../src/shared/number-input';
import {
  parseDraftNumber as reexportedParseDraftNumber,
  sanitizeDecimalInput as reexportedSanitizeDecimalInput
} from '../src/views/fiscal-bancos/usePapelDia17';

const readSrc = (relPath: string): string =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

function createSyncLock(): SubmitLock {
  let locked = false;
  return {
    isLocked: () => locked,
    tryAcquire: () => {
      if (locked) return false;
      locked = true;
      return true;
    },
    release: () => {
      locked = false;
    },
    runLocked: async <T>(fn: () => Promise<T> | T): Promise<T | undefined> => {
      if (locked) return undefined;
      locked = true;
      try {
        return await fn();
      } finally {
        locked = false;
      }
    }
  };
}

describe('Ola 4 — Paso 4.3: Consolidación de Micro-Utilidades y Hooks UI', () => {
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator
    });
  });

  it('1. sanitizeDecimalInput y parseDraftNumber en src/shared/number-input.ts son puros y conservan re-export en usePapelDia17.ts', () => {
    expect(sanitizeDecimalInput('abc12.34.56xyz')).toBe('12.3456');
    expect(sanitizeDecimalInput('...5')).toBe('.5');
    expect(sanitizeDecimalInput('100.')).toBe('100.');
    expect(sanitizeDecimalInput('-99')).toBe('99');
    expect(reexportedSanitizeDecimalInput('0.1234')).toBe('0.1234');

    expect(parseDraftNumber('')).toBe(0);
    expect(parseDraftNumber('   ')).toBe(0);
    expect(parseDraftNumber('.')).toBe(0);
    expect(parseDraftNumber('-10')).toBe(0);
    expect(parseDraftNumber('0.2567')).toBe(0.2567);
    expect(parseDraftNumber('1.5', 1)).toBe(1);
    expect(reexportedParseDraftNumber('2.5', 2)).toBe(2);

    const pureSrc = readSrc('src/shared/number-input.ts');
    expect(pureSrc).not.toMatch(/from\s+['"]react['"]/);
    expect(pureSrc).not.toContain('window.');
    expect(pureSrc).not.toContain('document.');
  });

  it('2. useLockedMutation / wrapMutationWithLock bloquean llamadas concurrentes síncronas en mutate y mutateAsync', async () => {
    expect(typeof reexportedUseLockedMutation).toBe('function');
    expect(reexportedWrapMutationWithLock).toBe(wrapMutationWithLock);

    const lock = createSyncLock();
    const calls: string[] = [];
    const settlers: Array<() => void> = [];
    const asyncResolvers: Array<(val: string) => void> = [];

    const fakeMutation = {
      isPending: false,
      mutate: (
        vars: string,
        options?: MutateOptions<string, Error, string, unknown>
      ) => {
        calls.push(`mutate:${vars}`);
        settlers.push(() => {
          options?.onSettled?.(vars, null, vars, undefined, {} as never);
        });
      },
      mutateAsync: (vars: string) => {
        calls.push(`async:${vars}`);
        return new Promise<string>((resolvePromise) => {
          asyncResolvers.push(resolvePromise);
        });
      }
    } as unknown as UseMutationResult<string, Error, string, unknown>;

    const locked = wrapMutationWithLock(fakeMutation, lock);

    locked.mutate('uno');
    locked.mutate('dos');
    expect(calls).toEqual(['mutate:uno']);
    expect(lock.isLocked()).toBe(true);

    settlers.shift()?.();
    expect(lock.isLocked()).toBe(false);

    locked.mutate('tres');
    expect(calls).toEqual(['mutate:uno', 'mutate:tres']);
    settlers.shift()?.();
    expect(lock.isLocked()).toBe(false);

    const firstPromise = locked.mutateAsync('a1');
    const secondPromise = locked.mutateAsync('a2');
    expect(calls).toEqual(['mutate:uno', 'mutate:tres', 'async:a1']);
    expect(await secondPromise).toBeUndefined();

    asyncResolvers.shift()?.('ok-a1');
    expect(await firstPromise).toBe('ok-a1');
    expect(lock.isLocked()).toBe(false);

    const satSrc = readSrc('src/views/cfdi/sat-soap/useSatSoapFielManager.ts');
    expect(satSrc).not.toContain('function withVoidSubmitLock');
    expect(satSrc).toContain('useLockedMutation');

    const polMutSrc = readPolizaComponent('src/views/polizas/usePolizasMutations.ts');
    expect(polMutSrc).not.toContain('function lockMutation');
    expect(polMutSrc).toContain('wrapMutationWithLock');

    const nominaSrc = readSrc('src/views/fiscal-bancos/NominaImssTab.tsx');
    expect(nominaSrc).toContain('useLockedMutation');
    expect(nominaSrc).toContain('wrapMutationWithLock');
    expect(nominaSrc).not.toContain('polizaLock.release()');
  });

  it('3. useFloatingPopoverPosition calcula coordenadas y unifica DropdownMenu & WhatsAppSupportButton', () => {
    const belowCoords = computeFloatingPopoverCoordinates({
      triggerRect: { left: 100, right: 220, top: 80, bottom: 110 },
      viewportWidth: 1024,
      viewportHeight: 768,
      popoverWidth: 200,
      popoverHeight: 150,
      placement: 'bottom-start',
      offset: 4,
      viewportPadding: 12
    });
    expect(belowCoords).toEqual({ left: 100, top: 114 });

    const flippedAboveCoords = computeFloatingPopoverCoordinates({
      triggerRect: { left: 900, right: 1000, top: 700, bottom: 730 },
      viewportWidth: 1024,
      viewportHeight: 768,
      popoverWidth: 200,
      popoverHeight: 150,
      placement: 'bottom-start',
      offset: 4,
      viewportPadding: 12
    });
    expect(flippedAboveCoords).toEqual({ left: 812, top: 546 });

    const topEndCoords = computeFloatingPopoverCoordinates({
      triggerRect: { left: 950, right: 1000, top: 700, bottom: 740 },
      viewportWidth: 1024,
      viewportHeight: 768,
      popoverWidth: 320,
      popoverHeight: 300,
      placement: 'top-end',
      offset: 8,
      viewportPadding: 12
    });
    expect(topEndCoords).toEqual({ left: 680, top: 392 });

    const topEndFlippedBelow = computeFloatingPopoverCoordinates({
      triggerRect: { left: 10, right: 90, top: 20, bottom: 50 },
      viewportWidth: 1024,
      viewportHeight: 768,
      popoverWidth: 320,
      popoverHeight: 300,
      placement: 'top-end',
      offset: 8,
      viewportPadding: 12
    });
    expect(topEndFlippedBelow).toEqual({ left: 12, top: 58 });

    const menuHtml = renderToStaticMarkup(
      createElement(DropdownMenu, {
        triggerLabel: 'Acciones',
        items: [{ id: '1', label: 'Ver', onSelect: () => {} }]
      })
    );
    expect(menuHtml).toContain('popover="auto"');
    expect(menuHtml).toContain('aria-haspopup="menu"');

    const dropdownSrc = readSrc('src/components/ui/DropdownMenu.tsx');
    const waSrc = readView('src/components/WhatsAppSupportButton.tsx', 'ContactoSoporte');
    expect(dropdownSrc).toContain('useFloatingPopoverPosition');
    expect(waSrc).toContain('useFloatingPopoverPosition');
    expect(waSrc).not.toContain('supportsAnchor');
  });

  it('4. copyTextToClipboard / useCopyToClipboard unifican portapapeles y eliminan ledgerAccountId', async () => {
    const copied: string[] = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        clipboard: {
          writeText: async (text: string) => {
            copied.push(text);
          }
        }
      }
    });
    expect(await copyTextToClipboard('FOLIO-SAT-123')).toBe(true);
    expect(copied).toEqual(['FOLIO-SAT-123']);

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        clipboard: {
          writeText: async () => {
            throw new Error('denied');
          }
        }
      }
    });
    expect(await copyTextToClipboard('FOLIO-SAT-123')).toBe(false);

    const polizasMgrSrc = readPolizaComponent('src/views/polizas/usePolizasManager.ts');
    expect(polizasMgrSrc).not.toContain('ledgerAccountId');
    expect(polizasMgrSrc).not.toContain('setLedgerAccountId');
    expect(polizasMgrSrc).toContain('useCopyToClipboard');

    const clipboardConsumers = [
      'src/views/polizas/usePolizasManager.ts',
      'src/views/cfdi/useAddCfdiManager.ts',
      'src/views/fiscal-bancos/DiotDeclaracionTab.tsx',
      'src/views/cfdi/sat-soap/SatCelebrationSuccessCard.tsx',
      'src/views/cfdi/sat-soap/SatRequestsHistoryCard.tsx',
      'src/views/reportes/DeclaracionAnualDypCard.tsx'
    ];
    for (const file of clipboardConsumers) {
      const src = file.startsWith('src/views/polizas/') ? readPolizaComponent(file) : readSrc(file);
      expect(src).toContain('useCopyToClipboard');
      expect(src).not.toContain('navigator.clipboard');
    }
  });

  it('5. EstadoResultados12ColView usa useToast() y todos los archivos modificados cumplen <= 350 líneas y 0 any', () => {
    const er12Src = readSrc('src/views/reportes/EstadoResultados12ColView.tsx');
    expect(er12Src).toContain('useToast()');
    expect(er12Src).not.toMatch(/import\s*\{\s*toast\s*\}\s*from\s*['"]\.\.\/\.\.\/context\/ToastContext['"]/);

    const touchedSrcFiles = [
      'src/hooks/useLockedMutation.ts',
      'src/hooks/useFloatingPopoverPosition.ts',
      'src/shared/number-input.ts',
      'src/hooks/useSubmitLock.ts',
      'src/hooks/useCopyToClipboard.ts',
      'src/components/ui/DropdownMenu.tsx',
      'src/components/WhatsAppSupportButton.tsx',
      'src/views/cfdi/sat-soap/useSatSoapFielManager.ts',
      'src/views/cfdi/sat-soap/SatCelebrationSuccessCard.tsx',
      'src/views/cfdi/sat-soap/SatRequestsHistoryCard.tsx',
      'src/views/polizas/usePolizasMutations.ts',
      'src/views/polizas/usePolizasManager.ts',
      'src/views/cfdi/useAddCfdiManager.ts',
      'src/views/fiscal-bancos/NominaImssTab.tsx',
      'src/views/fiscal-bancos/DiotDeclaracionTab.tsx',
      'src/views/fiscal-bancos/usePapelDia17.ts',
      'src/views/reportes/DeclaracionAnualDypCard.tsx',
      'src/views/reportes/EstadoResultados12ColView.tsx'
    ];
    for (const file of touchedSrcFiles) {
      const src = readSrc(file);
      const lines = src.split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      expect(src).not.toMatch(/:\s*any\b/);
      expect(src).not.toMatch(/\bas\s+any\b/);
    }
  });
});
