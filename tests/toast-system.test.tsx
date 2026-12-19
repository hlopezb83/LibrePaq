import { describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { toast as sonnerToast } from 'sonner';
import {
  ToastProvider,
  bringToastPortalToFront,
  useOptionalToast,
  useToast,
  type ToastContextType
} from '../src/context/ToastContext';
import { SAFETY_BOUNDS } from '../src/shared/sat-constants';
import { extractXmlStringsFromFiles } from '../src/views/cfdi/cfdiXmlUploadHelpers';
import { exercise } from './fiscal-bancos-transiciones';

function readProjectFile(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8');
}

describe('Sistema de notificaciones Toast (auditoría ERP)', () => {
  test('1. styles.css define contraste AAA, tamaño mínimo de cierre y ocultación en @media print', () => {
    const css = readProjectFile('src/styles.css');

    expect(css).toContain('--success-text: #065f46;');
    expect(css).toContain('--error-text: #991b1b;');
    expect(css).toContain('--warning-text: #92400e;');
    expect(css).toContain('--info-text: #1e40af;');

    const closeBtnMatch = css.match(/\[data-sonner-toast\]\s+\[data-close-button\]\s*\{[^}]*\}/);
    expect(closeBtnMatch).not.toBeNull();
    expect(closeBtnMatch?.[0]).toContain('min-width: 24px');

    const printBlockMatch = css.match(/@media\s+print\s*\{[\s\S]*?\n\}/);
    expect(printBlockMatch).not.toBeNull();
    expect(printBlockMatch?.[0]).toContain('#toast-portal-popover');
    expect(printBlockMatch?.[0]).toContain('[data-sonner-toaster]');
    expect(printBlockMatch?.[0]).toContain('display: none !important');
  });

  test('2. ToastContext configura theme light, expand false, containerAriaLabel y offset top >= 64', () => {
    const src = readProjectFile('src/context/ToastContext.tsx');

    expect(src).toContain('theme="light"');
    expect(src).toContain('expand={false}');
    expect(src).toMatch(/containerAriaLabel="[^"]+"/);

    const offsetMatch = src.match(/offset=\{\{\s*top:\s*(\d+)/);
    expect(offsetMatch).not.toBeNull();
    const topOffset = Number(offsetMatch?.[1]);
    expect(topOffset).toBeGreaterThanOrEqual(64);
  });

  test('3. useNotificaciones ajusta defaults de enableCopyReport, etiqueta, duraciones e id personalizado', () => {
    const [ctx] = exercise(useToast, []);
    const successSpy = spyOn(sonnerToast, 'success').mockReturnValue('s1');
    const warningSpy = spyOn(sonnerToast, 'warning').mockReturnValue('w1');
    const infoSpy = spyOn(sonnerToast, 'info').mockReturnValue('i1');
    const errorSpy = spyOn(sonnerToast, 'error').mockReturnValue('e1');

    try {
      ctx!.error('Error simple', 'Verifica los campos');
      const simpleErrOpts = errorSpy.mock.calls.at(-1)?.[1];
      expect(simpleErrOpts?.duration).toBe(6000);
      expect(simpleErrOpts?.action).toBeUndefined();

      ctx!.error('Fallo técnico', {
        description: 'Error interno',
        reportData: { code: 'ERR_SYNC' }
      });
      const reportErrOpts = errorSpy.mock.calls.at(-1)?.[1];
      expect(reportErrOpts?.duration).toBe(8000);
      const action = reportErrOpts?.action;
      if (!action || typeof action !== 'object' || React.isValidElement(action) || !('label' in action)) {
        throw new Error('Se esperaba botón de acción para copiar diagnóstico');
      }
      expect(action.label).toBe('Copiar diagnóstico');
      expect(String(action.label)).not.toContain('📋');

      ctx!.showToast({ type: 'info', title: 'Aviso informativo' });
      expect(infoSpy.mock.calls.at(-1)?.[1]?.duration).toBe(4000);

      ctx!.info('Periodo actualizado', 'Abril 2026', { id: 'active-period', duration: 2500 });
      expect(infoSpy.mock.calls.at(-1)?.[1]?.id).toBe('active-period');
      expect(infoSpy.mock.calls.at(-1)?.[1]?.duration).toBe(2500);

      ctx!.success('Guardado', 'Cambios aplicados', { id: 'save-ok' });
      expect(successSpy.mock.calls.at(-1)?.[1]?.id).toBe('save-ok');

      ctx!.warning('Advertencia', 'Revisa el saldo', { id: 'warn-bal' });
      expect(warningSpy.mock.calls.at(-1)?.[1]?.id).toBe('warn-bal');
    } finally {
      for (const spy of [successSpy, warningSpy, infoSpy, errorSpy]) spy.mockRestore();
    }
  });

  test('4. copyErrorReport redacta RFC, email, JWT, CLABE, XML y query params antes de copiar al portapapeles', async () => {
    const [ctx] = exercise(useToast, []);
    const errorSpy = spyOn(sonnerToast, 'error').mockReturnValue('e-priv');
    const successSpy = spyOn(sonnerToast, 'success').mockReturnValue('s-priv');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const copies: string[] = [];

    const secretRfc = 'ABC123456T1A';
    const secretEmail = 'contador@empresa-privada.mx';
    const secretJwt = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJ0ZXN0LXVzZXIifQ', 'sigPlaceholder01'].join('.');
    const secretClabe = '012180001234567890';
    const secretXml = '<cfdi:Comprobante Version="4.0" Rfc="ABC123456T1A"><cfdi:Emisor/></cfdi:Comprobante>';
    const secretQuery = 'token=supersecreto123&rfc=ABC123456T1A';

    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          userAgent: 'TestAgent',
          clipboard: {
            writeText: async (text: string) => {
              copies.push(text);
            }
          }
        }
      });
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
          location: {
            href: `https://app.librepaq.mx/cfdi?${secretQuery}`
          }
        }
      });

      ctx!.error(
        `Error para ${secretRfc} (${secretEmail})`,
        `JWT ${secretJwt} CLABE ${secretClabe} XML ${secretXml}`,
        {
          reportData: {
            rfc: secretRfc,
            email: secretEmail,
            nested: {
              note: `clabe ${secretClabe} jwt ${secretJwt}`,
              payload: secretXml
            }
          }
        }
      );

      const action = errorSpy.mock.calls.at(-1)?.[1]?.action;
      if (!action || typeof action !== 'object' || React.isValidElement(action) || !('onClick' in action)) {
        throw new Error('Se esperaba acción de copiar diagnóstico');
      }
      Reflect.apply(action.onClick, undefined, [{}]);
      await Promise.resolve();
      await Promise.resolve();

      expect(copies).toHaveLength(1);
      const rawJson = copies[0]!;
      expect(rawJson).not.toContain(secretRfc);
      expect(rawJson).not.toContain(secretEmail);
      expect(rawJson).not.toContain(secretJwt);
      expect(rawJson).not.toContain(secretClabe);
      expect(rawJson).not.toContain('cfdi:Comprobante');
      expect(rawJson).not.toContain('supersecreto123');
      expect(rawJson).not.toContain('?token=');

      const parsed = JSON.parse(rawJson) as {
        title: string;
        message: string;
        url: string;
        reportData: { rfc: string; email: string; nested: { note: string; payload: string } };
      };
      expect(parsed.url).toBe('https://app.librepaq.mx/cfdi');
      expect(parsed.reportData.rfc).toBe('[REDACTED]');
      expect(parsed.reportData.email).toBe('[REDACTED]');
      expect(parsed.reportData.nested.note).toContain('[REDACTED_CLABE]');
      expect(parsed.reportData.nested.note).toContain('[REDACTED_JWT]');
      expect(parsed.reportData.nested.payload).toContain('[REDACTED_XML]');
    } finally {
      if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
      else Reflect.deleteProperty(globalThis, 'navigator');
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else Reflect.deleteProperty(globalThis, 'window');
      errorSpy.mockRestore();
      successSpy.mockRestore();
    }
  });

  test('5. bringToastPortalToFront promueve una sola vez por dialog[open], re-promueve en nuevo diálogo y omite sin diálogo', () => {
    const calls: string[] = [];
    let currentDialog: Element | null = {} as Element;
    const fakePopover = {
      matches: (sel: string) => sel === ':popover-open',
      hidePopover: () => calls.push('hide'),
      showPopover: () => calls.push('show')
    };
    const fakeDoc = {
      getElementById: (id: string) =>
        id === 'toast-portal-popover' ? (fakePopover as unknown as HTMLElement) : null,
      querySelector: (sel: string) => (sel === 'dialog[open]' ? currentDialog : null)
    };

    bringToastPortalToFront(fakeDoc);
    expect(calls).toEqual(['hide', 'show']);

    bringToastPortalToFront(fakeDoc);
    expect(calls).toEqual(['hide', 'show']);

    currentDialog = {} as Element;
    bringToastPortalToFront(fakeDoc);
    expect(calls).toEqual(['hide', 'show', 'hide', 'show']);

    const prevDialog = currentDialog;
    currentDialog = null;
    bringToastPortalToFront(fakeDoc);
    expect(calls).toEqual(['hide', 'show', 'hide', 'show']);

    currentDialog = prevDialog;
    bringToastPortalToFront(fakeDoc);
    expect(calls).toEqual(['hide', 'show', 'hide', 'show', 'hide', 'show']);
  });

  test('6. toast.promise invoca bringToastPortalToFront antes de delegar en sonnerToast.promise', () => {
    const [ctx] = exercise(useToast, []);
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const calls: string[] = [];
    const fakePopover = {
      matches: (sel: string) => sel === ':popover-open',
      hidePopover: () => calls.push('hide'),
      showPopover: () => calls.push('show')
    };
    const fakeDialog = {} as Element;
    const fakeDoc = {
      getElementById: (id: string) =>
        id === 'toast-portal-popover' ? (fakePopover as unknown as HTMLElement) : null,
      querySelector: (sel: string) => (sel === 'dialog[open]' ? fakeDialog : null)
    };
    const promiseSpy = spyOn(sonnerToast, 'promise').mockReturnValue('p-1' as unknown as ReturnType<typeof sonnerToast.promise>);

    try {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: fakeDoc
      });
      const inputPromise = Promise.resolve('ok');
      const data = { loading: 'Guardando...', success: 'Guardado', error: 'Error' };
      ctx!.promise(inputPromise, data);

      expect(calls).toEqual(['hide', 'show']);
      expect(promiseSpy).toHaveBeenCalledWith(inputPromise, data);
    } finally {
      if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
      else Reflect.deleteProperty(globalThis, 'document');
      promiseSpy.mockRestore();
    }
  });

  test('7. useOptionalToast devuelve null fuera de ToastProvider y el contexto dentro de ToastProvider', () => {
    let outsideValue: ToastContextType | null | undefined;
    let insideValue: ToastContextType | null | undefined;

    function Probe({ onRead }: { onRead: (val: ToastContextType | null) => void }) {
      const toastCtx = useOptionalToast();
      onRead(toastCtx);
      return React.createElement('span', null, toastCtx ? 'ok' : 'none');
    }

    renderToStaticMarkup(
      React.createElement(Probe, {
        onRead: (v) => {
          outsideValue = v;
        }
      })
    );
    expect(outsideValue).toBeNull();

    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(Probe, {
          onRead: (v) => {
            insideValue = v;
          }
        })
      )
    );
    expect(insideValue).not.toBeNull();
    expect(typeof insideValue?.success).toBe('function');
    expect(typeof insideValue?.error).toBe('function');
    expect(typeof insideValue?.warning).toBe('function');
    expect(typeof insideValue?.info).toBe('function');
  });

  test('8. extractXmlStringsFromFiles consolida múltiples archivos inválidos o sobredimensionados en un solo toast.warning', async () => {
    const bigXml = new File(['<xml/>'], 'factura-grande.xml', { type: 'text/xml' });
    Object.defineProperty(bigXml, 'size', { value: SAFETY_BOUNDS.MAX_XML_BYTES + 1 });

    const bigZip = new File(['pk'], 'lote-grande.zip', { type: 'application/zip' });
    Object.defineProperty(bigZip, 'size', { value: SAFETY_BOUNDS.MAX_ZIP_UNCOMPRESSED_BYTES + 1 });

    const corruptZip = new File(['no-es-un-zip-valido'], 'corrupto.zip', { type: 'application/zip' });
    const validXml = new File(['<cfdi:Comprobante/>'], 'valida.xml', { type: 'text/xml' });

    const warnings: Array<{ title: string; message?: string }> = [];
    const errors: Array<{ title: string; message?: string }> = [];
    const fakeToast: Pick<ToastContextType, 'error' | 'warning' | 'info'> = {
      warning: (title, messageOrOptions) => {
        warnings.push({
          title,
          message: typeof messageOrOptions === 'string' ? messageOrOptions : messageOrOptions?.description
        });
        return 'w';
      },
      error: (title, messageOrOptions) => {
        errors.push({
          title,
          message: typeof messageOrOptions === 'string' ? messageOrOptions : messageOrOptions?.description
        });
        return 'e';
      },
      info: () => 'i'
    };

    const xmls = await extractXmlStringsFromFiles([bigXml, bigZip, corruptZip, validXml], fakeToast);

    expect(xmls).toEqual(['<cfdi:Comprobante/>']);
    expect(errors).toHaveLength(0);
    expect(warnings).toHaveLength(1);
  });
});
