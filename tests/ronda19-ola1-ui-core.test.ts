import { readView } from './vistas-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatDecimalOnBlur, parseDecimalDraft, sanitizeDecimalInput } from '../src/lib/decimal-input';
import { toFriendlyErrorMessage } from '../src/lib/friendly-error';
import { Button, getButtonClasses } from '../src/components/ui/Button';
import { IconButton } from '../src/components/ui/IconButton';
import { CopyableChip } from '../src/components/ui/CopyableChip';
import { FormField, Input, Select } from '../src/components/ui/FormControls';
import { KpiCard } from '../src/components/ui/KpiCard';
import { SearchInput } from '../src/components/ui/SearchInput';
import { DropdownMenu } from '../src/components/ui/DropdownMenu';
import { ModalShell } from '../src/components/ui/ModalShell';
import { TabBar } from '../src/components/ui/TabBar';

function readSrc(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8');
}

describe('Ronda 19 Ola 1 — UI Primitives & Shared Helpers', () => {
  describe('1. decimal-input.ts', () => {
    it('sanitiza $, espacios, comas, múltiples puntos y limita a 2 decimales', () => {
      expect(sanitizeDecimalInput('$ 1,234.567')).toBe('1234.56');
      expect(sanitizeDecimalInput('  1,000,500.5 ')).toBe('1000500.5');
      expect(sanitizeDecimalInput('12.3.4')).toBe('12.34');
      expect(sanitizeDecimalInput('abc')).toBe('');
      expect(sanitizeDecimalInput('.5')).toBe('.5');
      expect(sanitizeDecimalInput('12.')).toBe('12.');
      expect(sanitizeDecimalInput('99.1234', 4)).toBe('99.1234');
    });

    it('parseDecimalDraft devuelve número finito o 0 si está vacío/incompleto', () => {
      expect(parseDecimalDraft('$ 1,234.56')).toBe(1234.56);
      expect(parseDecimalDraft('')).toBe(0);
      expect(parseDecimalDraft('.')).toBe(0);
      expect(parseDecimalDraft('.75')).toBe(0.75);
    });

    it('formatDecimalOnBlur formatea a 2 decimales o cadena vacía si no hay dígitos', () => {
      expect(formatDecimalOnBlur('$1,200')).toBe('1200.00');
      expect(formatDecimalOnBlur('1234.5')).toBe('1234.50');
      expect(formatDecimalOnBlur('.5')).toBe('0.50');
      expect(formatDecimalOnBlur('0')).toBe('0.00');
      expect(formatDecimalOnBlur('')).toBe('');
      expect(formatDecimalOnBlur('.')).toBe('');
    });
  });

  describe('2. friendly-error.ts', () => {
    it('traduce errores de red, timeout, JWT, RLS, PostgREST y códigos SQL sin exponer JSON/códigos', () => {
      const fallback = 'No se pudo completar la operación.';

      const netMsg = toFriendlyErrorMessage(new TypeError('Failed to fetch'), fallback);
      expect(netMsg).toContain('conexión');
      expect(netMsg).not.toContain('fetch');

      const timeoutMsg = toFriendlyErrorMessage({ name: 'AbortError', message: 'Request timed out' }, fallback);
      expect(timeoutMsg).toContain('tardó demasiado');

      const jwtMsg = toFriendlyErrorMessage({ code: 'PGRST301', message: 'JWT expired' }, fallback);
      expect(jwtMsg).toContain('sesión expiró');
      expect(jwtMsg).not.toContain('PGRST301');
      expect(jwtMsg).not.toContain('JWT');

      const rlsMsg = toFriendlyErrorMessage(
        { code: '42501', message: 'new row violates row-level security policy for table "polizas"' },
        fallback
      );
      expect(rlsMsg).toContain('permisos');
      expect(rlsMsg).not.toContain('42501');

      const dupMsg = toFriendlyErrorMessage({ code: '23505', message: 'duplicate key value' }, fallback);
      expect(dupMsg).toContain('Ya existe');

      const fkMsg = toFriendlyErrorMessage({ code: '23503', message: 'violates foreign key constraint' }, fallback);
      expect(fkMsg).toContain('vinculado');

      const notFoundMsg = toFriendlyErrorMessage({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, fallback);
      expect(notFoundMsg).toContain('No se encontró');
      expect(notFoundMsg).not.toContain('PGRST116');

      const jsonMsg = toFriendlyErrorMessage('{"error":"internal_failure","stack":"at foo.ts:12"}', fallback);
      expect(jsonMsg).toBe(fallback);

      const cleanMsg = toFriendlyErrorMessage(new Error('El RFC del receptor es obligatorio.'), fallback);
      expect(cleanMsg).toBe('El RFC del receptor es obligatorio.');
    });
  });

  describe('3. useCopyToClipboard.ts & CopyableChip.tsx', () => {
    it('useCopyToClipboard limpia timers previos y en unmount', () => {
      const src = readSrc('src/hooks/useCopyToClipboard.ts');
      expect(src).toContain('timerRef = useRef');
      expect(src).toContain('isMountedRef = useRef(true)');
      expect(src).toContain('clearTimeout(timerRef.current)');
    });

    it('CopyableChip renderiza botón accesible en superficie clara y oscura', () => {
      const lightHtml = renderToStaticMarkup(React.createElement(CopyableChip, { value: 'XAXX010101000' }));
      expect(lightHtml).toContain('aria-label="Copiar XAXX010101000"');
      expect(lightHtml).toContain('XAXX010101000');

      const darkHtml = renderToStaticMarkup(
        React.createElement(CopyableChip, { value: 'UUID-123', label: 'UUID-123', surface: 'dark' })
      );
      expect(darkHtml).toContain('bg-slate-800/90');
    });
  });

  describe('4. FormControls.tsx (UI-A01 & UI-M01)', () => {
    it('Select wrapper no usa overflow-hidden', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          Select,
          { 'aria-label': 'Moneda' },
          React.createElement('option', { value: 'MXN' }, 'MXN')
        )
      );
      expect(html).not.toContain('overflow-hidden');
    });

    it('FormField soporta surface="dark" con contraste WCAG AA', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          FormField,
          {
            label: 'RFC Emisor',
            htmlFor: 'rfc-dark',
            required: true,
            surface: 'dark',
            hint: '12 o 13 caracteres',
            children: React.createElement(Input, { id: 'rfc-dark', surface: 'dark' })
          }
        )
      );
      expect(html).toContain('text-slate-200');
      expect(html).toContain('text-red-400');
      expect(html).toContain('text-slate-300');
    });
  });

  describe('5. ModalShell.tsx (UI-A16 & UI-M02)', () => {
    it('asigna closedby según busy, role y deferClose y preserva foco previo', () => {
      const ref = { current: null };
      const anyHtml = renderToStaticMarkup(
        React.createElement(ModalShell, {
          dialogRef: ref,
          isOpen: false,
          onClose: () => {},
          title: 'Detalle',
          titleId: 'modal-title',
          children: 'Contenido'
        })
      );
      expect(anyHtml).toContain('closedby="any"');

      const alertHtml = renderToStaticMarkup(
        React.createElement(ModalShell, {
          dialogRef: ref,
          isOpen: false,
          onClose: () => {},
          title: 'Confirmar',
          titleId: 'modal-alert',
          role: 'alertdialog',
          children: '¿Continuar?'
        })
      );
      expect(alertHtml).toContain('closedby="closerequest"');

      const busyHtml = renderToStaticMarkup(
        React.createElement(ModalShell, {
          dialogRef: ref,
          isOpen: false,
          onClose: () => {},
          title: 'Guardando',
          titleId: 'modal-busy',
          busy: true,
          children: 'Espere'
        })
      );
      expect(busyHtml).toContain('closedby="none"');

      const src = readView('src/components/ui/ModalShell.tsx', 'DialogoBase');
      expect(src).toContain('previousFocusRef');
      expect(src).toContain('prev.focus()');
      expect(src).toContain("closedby={busy ? 'none' : role === 'alertdialog' || deferClose ? 'closerequest' : 'any'}");
    });
  });

  describe('6. DropdownMenu.tsx (UI-M01 & UI-M03)', () => {
    it('renderiza roles ARIA, aria-haspopup, aria-expanded, title en strings y whitespace-normal', () => {
      const html = renderToStaticMarkup(
        React.createElement(DropdownMenu, {
          triggerLabel: 'Acciones',
          popoverAriaLabel: 'Menú de póliza',
          items: [
            { id: 'pdf', label: 'Descargar comprobante PDF completo', onSelect: () => {} },
            { id: 'del', label: React.createElement('span', null, 'Eliminar'), tone: 'danger', onSelect: () => {} }
          ]
        })
      );
      expect(html).toContain('aria-haspopup="menu"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('role="menu"');
      expect(html).toContain('role="menuitem"');
      expect(html).toContain('title="Descargar comprobante PDF completo"');
      expect(html).toContain('whitespace-normal');
      expect(html).not.toContain('truncate');

      const src = readSrc('src/components/ui/DropdownMenu.tsx');
      expect(src).toContain("e.key === 'ArrowDown'");
      expect(src).toContain("e.key === 'ArrowUp'");
      expect(src).toContain("e.key === 'Home'");
      expect(src).toContain("e.key === 'End'");
    });
  });

  describe('7. Button.tsx & IconButton.tsx (UI-M01)', () => {
    it('dark primary usa bg-blue-700 hover:bg-blue-600', () => {
      expect(getButtonClasses('primary', 'md', '', 'dark')).toContain('bg-blue-700 hover:bg-blue-600');
      const btnHtml = renderToStaticMarkup(
        React.createElement(Button, { variant: 'primary', surface: 'dark' }, 'Guardar')
      );
      expect(btnHtml).toContain('bg-blue-700 hover:bg-blue-600');

      const iconBtnHtml = renderToStaticMarkup(
        React.createElement(IconButton, { ariaLabel: 'Guardar', variant: 'primary', surface: 'dark' })
      );
      expect(iconBtnHtml).toContain('bg-blue-700 hover:bg-blue-600');
    });
  });

  describe('8. KpiCard.tsx (UI-M01)', () => {
    it('omite aria-pressed cuando active es undefined y lo incluye cuando es booleano', () => {
      const undefinedHtml = renderToStaticMarkup(
        React.createElement(KpiCard, { label: 'Total', value: '$100.00', onClick: () => {} })
      );
      expect(undefinedHtml).not.toContain('aria-pressed');

      const trueHtml = renderToStaticMarkup(
        React.createElement(KpiCard, { label: 'Total', value: '$100.00', active: true, onClick: () => {} })
      );
      expect(trueHtml).toContain('aria-pressed="true"');

      const falseHtml = renderToStaticMarkup(
        React.createElement(KpiCard, { label: 'Total', value: '$100.00', active: false, onClick: () => {} })
      );
      expect(falseHtml).toContain('aria-pressed="false"');
    });
  });

  describe('9. SearchInput.tsx (UI-M01 & UI-B01)', () => {
    it('soporta surface="dark" y enfoca el input al limpiar', () => {
      const darkHtml = renderToStaticMarkup(
        React.createElement(SearchInput, {
          value: 'factura',
          onChange: () => {},
          surface: 'dark',
          placeholder: 'Buscar...'
        })
      );
      expect(darkHtml).toContain('bg-slate-900');
      expect(darkHtml).toContain('text-slate-100');

      const src = readSrc('src/components/ui/SearchInput.tsx');
      expect(src).toContain('inputRef.current?.focus()');
    });
  });

  describe('10. TabBar.tsx (UI-M02)', () => {
    it('llama scrollIntoView con inline/block nearest al cambiar tab activo', () => {
      const html = renderToStaticMarkup(
        React.createElement(TabBar, {
          tabs: [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' }
          ],
          activeId: 'a',
          onSelect: () => {},
          idPrefix: 'tab-',
          ariaLabel: 'Secciones'
        })
      );
      expect(html).toContain('role="tablist"');
      const src = readSrc('src/components/ui/TabBar.tsx');
      expect(src).toContain("scrollIntoView?.({ inline: 'nearest', block: 'nearest' })");
    });
  });
});
