import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  Button,
  DropdownMenu,
  IconButton,
  InlineConfirm,
  Input,
  Kbd,
  LoadingState,
  ModalShell,
  SearchInput,
  SectionCard,
  Select,
  StatusBadge,
  TableShell,
  Textarea
} from '../index';

function readProjectFile(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8');
}

describe('Ronda 15 — Ola 1: Caché HTML, Escape ModalShell/SearchInput y Primitivos UI', () => {
  it('firebase.json aplica no-cache/no-store/must-revalidate en /index.html y ** antes de /assets/**', () => {
    const raw = readProjectFile('firebase.json');
    const config = JSON.parse(raw) as {
      hosting: { headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> };
    };
    const headers = config.hosting.headers;
    const indexRule = headers.find((h) => h.source === '/index.html');
    const wildcardIdx = headers.findIndex((h) => h.source === '**');
    const assetsIdx = headers.findIndex((h) => h.source === '/assets/**');
    const faviconIdx = headers.findIndex((h) => h.source === '/favicon.svg');

    expect(indexRule?.headers.some((h) => h.key === 'Cache-Control' && h.value === 'no-cache, no-store, must-revalidate')).toBe(true);
    expect(wildcardIdx).toBeGreaterThanOrEqual(0);
    expect(assetsIdx).toBeGreaterThan(wildcardIdx);
    expect(faviconIdx).toBeGreaterThan(wildcardIdx);
    expect(headers[assetsIdx]?.headers.some((h) => h.key === 'Cache-Control' && h.value === 'public, max-age=31536000, immutable')).toBe(true);
    expect(headers[faviconIdx]?.headers.some((h) => h.key === 'Cache-Control' && h.value.includes('max-age=86400'))).toBe(true);
  });

  it('SearchInput limpia texto en 1er Escape y burbujea cuando está vacío; ModalShell maneja Escape y descriptionId externo', () => {
    let clearedValue: string | null = null;
    const filledTree = SearchInput({
      value: 'poliza',
      onChange: (next) => {
        clearedValue = next;
      }
    }) as React.ReactElement<{ children: React.ReactNode[] }>;

    const findInput = (node: React.ReactNode): React.ReactElement<React.InputHTMLAttributes<HTMLInputElement>> | null => {
      if (!node || typeof node !== 'object' || !('type' in node)) return null;
      const el = node as React.ReactElement<{ children?: React.ReactNode }>;
      if (el.type === 'input') return el as React.ReactElement<React.InputHTMLAttributes<HTMLInputElement>>;
      const children = el.props?.children;
      if (Array.isArray(children)) {
        for (const child of children) {
          const found = findInput(child);
          if (found) return found;
        }
      }
      return findInput(children);
    };

    const filledInput = findInput(filledTree);
    expect(filledInput?.props.type).toBe('search');

    let prevented = false;
    let stopped = false;
    filledInput?.props.onKeyDown?.({
      key: 'Escape',
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {
        stopped = true;
      }
    } as unknown as React.KeyboardEvent<HTMLInputElement>);

    expect(prevented).toBe(true);
    expect(stopped).toBe(true);
    expect(clearedValue as string | null).toBe('');

    const emptyTree = SearchInput({ value: '', onChange: () => {} });
    const emptyInput = findInput(emptyTree);
    let emptyPrevented = false;
    let emptyStopped = false;
    emptyInput?.props.onKeyDown?.({
      key: 'Escape',
      preventDefault: () => {
        emptyPrevented = true;
      },
      stopPropagation: () => {
        emptyStopped = true;
      }
    } as unknown as React.KeyboardEvent<HTMLInputElement>);

    expect(emptyPrevented).toBe(false);
    expect(emptyStopped).toBe(false);

    const dialogRef = { current: null } as React.RefObject<HTMLDialogElement | null>;
    const modalHtml = renderToStaticMarkup(
      <ModalShell
        dialogRef={dialogRef}
        isOpen={false}
        onClose={() => {}}
        title="Buscar póliza"
        titleId="search-modal-title"
        descriptionId="external-desc-id"
      >
        <SearchInput value="" onChange={() => {}} placeholder="Buscar..." />
      </ModalShell>
    );
    expect(modalHtml).toContain('aria-describedby="external-desc-id"');
    expect(modalHtml).toContain('flex-wrap items-center justify-end gap-2 shrink-0 ml-auto max-w-full');

    const modalSrc = readProjectFile('src/components/ui/ModalShell.tsx');
    expect(modalSrc).toContain("e.key !== 'Escape' || e.defaultPrevented || busy");
    expect(modalSrc).toContain("e.currentTarget.querySelector('[popover]:popover-open')");
    expect(modalSrc).toContain('handledByCancelRef.current = true;');
  });

  it('LoadingState renderiza SectionCard con role="status", aria-live="polite" y aria-busy="true"', () => {
    const html = renderToStaticMarkup(
      <LoadingState title="Cargando pólizas..." description="Consultando el ejercicio 2026." />
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Cargando pólizas...');
    expect(html).toContain('Consultando el ejercicio 2026.');
    expect(html).toContain('animate-spin');
  });

  it('Button variant="warning" + hover dark AA y InlineConfirm sin overrides !', () => {
    const warnBtn = renderToStaticMarkup(<Button variant="warning">Advertencia</Button>);
    expect(warnBtn).toContain('bg-amber-700');
    expect(warnBtn).toContain('hover:bg-amber-800');

    const darkPrimaryBtn = renderToStaticMarkup(
      <Button variant="primary" surface="dark">
        Guardar
      </Button>
    );
    expect(darkPrimaryBtn).toContain('hover:bg-blue-600');
    expect(darkPrimaryBtn).not.toContain('hover:bg-blue-500');

    const darkPrimaryIconBtn = renderToStaticMarkup(
      <IconButton ariaLabel="Guardar" variant="primary" surface="dark" />
    );
    expect(darkPrimaryIconBtn).toContain('hover:bg-blue-600');
    expect(darkPrimaryIconBtn).not.toContain('hover:bg-blue-500');

    const confirmHtml = renderToStaticMarkup(
      <InlineConfirm tone="warning" message="¿Continuar?" onConfirm={() => {}} onCancel={() => {}} />
    );
    expect(confirmHtml).toContain('bg-amber-700');
    expect(confirmHtml).not.toContain('bg-amber-700!');
  });

  it('TableShell soporta scrollContainerRef, Kbd soporta tone="primary" y FormControls suprimen doble flecha', () => {
    const scrollRef = { current: null } as React.RefObject<HTMLDivElement | null>;
    const tableHtml = renderToStaticMarkup(
      <TableShell caption="Balanza" scrollContainerRef={scrollRef}>
        <tbody>
          <tr>
            <td>Activo</td>
          </tr>
        </tbody>
      </TableShell>
    );
    expect(tableHtml).toContain('erp-table-region');

    const kbdHtml = renderToStaticMarkup(<Kbd tone="primary">Ctrl+K</Kbd>);
    expect(kbdHtml).toContain('text-blue-800 bg-blue-50 border-blue-200');
    expect(kbdHtml).toContain('Ctrl+K');

    const selectRef = { current: null } as React.RefObject<HTMLSelectElement | null>;
    const textareaRef = { current: null } as React.RefObject<HTMLTextAreaElement | null>;
    const controlsHtml = renderToStaticMarkup(
      <div>
        <Input surface="dark" aria-label="Dark input" />
        <Select ref={selectRef} surface="dark" aria-label="Dark select">
          <option value="1">Uno</option>
        </Select>
        <Textarea ref={textareaRef} surface="dark" aria-label="Dark textarea" />
      </div>
    );
    expect(controlsHtml).toContain('erp-select-control');
    expect(controlsHtml).toContain('dark-focus-ring');

    const css = readProjectFile('src/styles.css');
    expect(css).toContain('select.erp-select-control');
    expect(css).toContain('background-image: none;');

    const sectionHtml = renderToStaticMarkup(
      <SectionCard title="Resumen" actions={<Button>Acción</Button>}>
        <StatusBadge surface="dark" tone="emerald" shape="tag">
          CFDI 4.0
        </StatusBadge>
        <DropdownMenu
          disabled
          surface="dark"
          items={[{ id: 'a', label: 'Opción A', onSelect: () => {} }]}
        />
      </SectionCard>
    );
    expect(sectionHtml).toContain('max-w-full min-w-0');
    expect(sectionHtml).toContain('bg-emerald-950/80');
    expect(sectionHtml).toContain('disabled=""');
  });
});
