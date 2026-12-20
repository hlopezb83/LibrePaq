import { describe, expect, spyOn, test } from 'bun:test';
import * as tq from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { toast as sonnerToast } from 'sonner';
import { CompanyProvider } from '../src/context/CompanyContext';
import { ToastProvider, bringToastPortalToFront, useToast } from '../src/context/ToastContext';
import { company, fiscalClient } from './fiscal-bancos-escenarios';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';

type FakePortalEl = {
  id: string;
  dataset: Record<string, string>;
  attrs: Record<string, string>;
  setAttribute: (k: string, v: string) => void;
  showPopover: () => void;
  hidePopover: () => void;
  remove: () => void;
};

function createFakePortalDom() {
  const calls: string[] = [];
  let node: FakePortalEl | null = null;
  const fakeDoc = {
    getElementById: (id: string) => (id === 'toast-portal-popover' ? (node as unknown as HTMLElement | null) : null),
    createElement: (tag: string) => {
      calls.push(`create:${tag}`);
      const el: FakePortalEl = {
        id: '',
        dataset: {},
        attrs: {},
        setAttribute: (k: string, v: string) => {
          el.attrs[k] = v;
        },
        showPopover: () => calls.push('show'),
        hidePopover: () => calls.push('hide'),
        remove: () => {
          calls.push('remove');
          node = null;
        }
      };
      return el as unknown as HTMLElement;
    },
    body: {
      appendChild: (el: HTMLElement) => {
        node = el as unknown as FakePortalEl;
        calls.push('append');
        return el;
      }
    }
  };
  return { fakeDoc, calls, getNode: () => node };
}

function withGlobalProp<T>(key: string, descriptor: PropertyDescriptor | undefined, run: () => T): T {
  const prev = Object.getOwnPropertyDescriptor(globalThis, key);
  try {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
    return run();
  } finally {
    if (prev) Object.defineProperty(globalThis, key, prev);
    else Reflect.deleteProperty(globalThis, key);
  }
}

describe('Cobertura core de sistema Toast', () => {
  test('ToastProvider administra refcount en #toast-portal-popover y limpia al desmontar el último dueño', () => {
    const { fakeDoc, calls, getNode } = createFakePortalDom();
    const captured: React.EffectCallback[] = [];
    const effectSpy = spyOn(React, 'useEffect').mockImplementation((fn) => {
      captured.push(fn);
    });

    try {
      withGlobalProp('document', { configurable: true, value: fakeDoc }, () => {
        renderToStaticMarkup(React.createElement(ToastProvider, null, null));
        expect(captured.length).toBe(1);
        const cleanup1 = captured[0]!();
        expect(getNode()?.id).toBe('toast-portal-popover');
        expect(getNode()?.attrs.popover).toBe('manual');
        expect(getNode()?.dataset.toastCreated).toBe('true');
        expect(getNode()?.dataset.toastOwners).toBe('1');
        expect(calls).toEqual(['create:div', 'append', 'show']);

        // Segundo montaje reutiliza el mismo nodo y sube refcount a 2
        const cleanup2 = captured[0]!();
        expect(getNode()?.dataset.toastOwners).toBe('2');
        expect(calls).toEqual(['create:div', 'append', 'show', 'show']);

        // Al desmontar solo el segundo dueño, NO oculta ni elimina el popover
        if (typeof cleanup2 === 'function') cleanup2();
        expect(getNode()?.dataset.toastOwners).toBe('1');
        expect(calls).toEqual(['create:div', 'append', 'show', 'show']);

        // Al desmontar el último dueño, oculta y elimina el nodo creado
        if (typeof cleanup1 === 'function') cleanup1();
        expect(getNode()).toBeNull();
        expect(calls).toEqual(['create:div', 'append', 'show', 'show', 'hide', 'remove']);
      });

      // Sin document, el efecto retorna sin lanzar error
      withGlobalProp('document', undefined, () => {
        expect(() => captured[0]!()).not.toThrow();
      });
    } finally {
      effectSpy.mockRestore();
    }
  });

  test('useNotificaciones soporta objeto de opciones, errores de portapapeles y éxito al copiar', async () => {
    const [ctx] = exercise(useToast, []);
    const successSpy = spyOn(sonnerToast, 'success').mockReturnValue('s-id');
    const warningSpy = spyOn(sonnerToast, 'warning').mockReturnValue('w-id');
    const infoSpy = spyOn(sonnerToast, 'info').mockReturnValue('i-id');
    const errorSpy = spyOn(sonnerToast, 'error').mockReturnValue('e-id');

    const triggerCopyAction = (reportData?: unknown) => {
      ctx!.error('Fallo', { description: 'Detalle', reportData });
      const action = errorSpy.mock.calls.at(-1)?.[1]?.action;
      if (!action || typeof action !== 'object' || React.isValidElement(action) || !('onClick' in action)) {
        throw new Error('Falta botón Copiar diagnóstico');
      }
      Reflect.apply(action.onClick, undefined, [{}]);
    };

    try {
      // Objeto de opciones directo (resolveToastArgs rama objeto)
      ctx!.success('Listo', { id: 'obj-s', description: 'Guardado en línea', duration: 2200 });
      expect(successSpy.mock.calls.at(-1)?.[1]).toMatchObject({
        id: 'obj-s',
        description: 'Guardado en línea',
        duration: 2200
      });
      ctx!.warning('Cuidado', { description: 'Revisa el RFC' });
      expect(warningSpy.mock.calls.at(-1)?.[1]?.description).toBe('Revisa el RFC');
      ctx!.info('Aviso', { description: 'Actualizando datos' });
      expect(infoSpy.mock.calls.at(-1)?.[1]?.description).toBe('Actualizando datos');

      // Portapapeles exitoso (.then)
      await withGlobalProp(
        'navigator',
        {
          configurable: true,
          value: { userAgent: 'Test', clipboard: { writeText: async () => undefined } }
        },
        async () => {
          triggerCopyAction({ step: 'ok' });
          await Promise.resolve();
          await Promise.resolve();
        }
      );
      expect(successSpy.mock.calls.at(-1)?.[0]).toBe('Diagnóstico copiado al portapapeles');
      expect(successSpy.mock.calls.at(-1)?.[1]?.id).toBe('toast-copy-report-ok');

      // Portapapeles rechaza (.catch)
      await withGlobalProp(
        'navigator',
        {
          configurable: true,
          value: { userAgent: 'Test', clipboard: { writeText: () => Promise.reject(new Error('denied')) } }
        },
        async () => {
          triggerCopyAction({ step: 'reject' });
          await Promise.resolve();
          await Promise.resolve();
        }
      );
      expect(errorSpy.mock.calls.at(-1)?.[0]).toBe('No se pudo copiar automáticamente al portapapeles.');
      expect(errorSpy.mock.calls.at(-1)?.[1]?.id).toBe('toast-copy-report-err');

      // Portapapeles no disponible
      withGlobalProp('navigator', { configurable: true, value: { userAgent: 'Test' } }, () => {
        triggerCopyAction({ step: 'missing' });
      });
      expect(errorSpy.mock.calls.at(-1)?.[0]).toBe('El portapapeles no está disponible en este navegador.');

      // Acceso a navigator.clipboard lanza excepción síncrona (catch externo)
      withGlobalProp(
        'navigator',
        {
          configurable: true,
          value: {
            userAgent: 'Test',
            get clipboard() {
              throw new Error('SecurityError');
            }
          }
        },
        () => {
          triggerCopyAction({ step: 'throw' });
        }
      );
      expect(errorSpy.mock.calls.at(-1)?.[0]).toBe('No se pudo copiar automáticamente al portapapeles.');
    } finally {
      for (const spy of [successSpy, warningSpy, infoSpy, errorSpy]) spy.mockRestore();
    }
  });

  test('bringToastPortalToFront ajusta --toast-header-offset según ancho y abre popover cerrado', () => {
    const styleProps = new Map<string, string>();
    const removedProps: string[] = [];
    const calls: string[] = [];
    let isOpen = false;
    let activeDialog: Element | null = { id: 'dlg-1' } as unknown as Element;

    const fakeEl = {
      style: {
        setProperty: (k: string, v: string) => styleProps.set(k, v),
        removeProperty: (k: string) => {
          removedProps.push(k);
          styleProps.delete(k);
        }
      },
      matches: (sel: string) => sel === ':popover-open' && isOpen,
      showPopover: () => {
        calls.push('show');
        isOpen = true;
      },
      hidePopover: () => {
        calls.push('hide');
        isOpen = false;
      }
    } as unknown as HTMLElement;

    const fakeDoc = {
      getElementById: (id: string) => {
        if (id === 'toast-portal-popover') return fakeEl;
        if (id === 'workspace-sticky-header') {
          return { getBoundingClientRect: () => ({ bottom: 109 }) } as unknown as HTMLElement;
        }
        return null;
      },
      querySelector: (sel: string) => (sel === 'dialog[open]' ? activeDialog : null)
    };

    // Desktop >= 1024px con popover cerrado y diálogo abierto: mide header y guarda diálogo
    withGlobalProp('window', { configurable: true, value: { innerWidth: 1366, innerHeight: 860 } }, () => {
      bringToastPortalToFront(fakeDoc);
      expect(styleProps.get('--toast-header-offset')).toBe('117px');
      expect(calls).toEqual(['show']);

      // Mismo diálogo abierto: no debe re-promover (sin parpadeo)
      bringToastPortalToFront(fakeDoc);
      expect(calls).toEqual(['show']);

      // Popover cerrado sin diálogo abierto: abre y limpia referencia de diálogo
      isOpen = false;
      activeDialog = null;
      bringToastPortalToFront(fakeDoc);
      expect(calls).toEqual(['show', 'show']);
    });

    // Móvil < 1024px: limpia --toast-header-offset
    withGlobalProp('window', { configurable: true, value: { innerWidth: 691, innerHeight: 598 } }, () => {
      bringToastPortalToFront(fakeDoc);
      expect(removedProps).toContain('--toast-header-offset');
      expect(styleProps.has('--toast-header-offset')).toBe(false);
    });
  });

  test('CompanyProvider dispara toast.warning con id period-sync-error cuando falla periodMutation', () => {
    const warningSpy = spyOn(sonnerToast, 'warning').mockReturnValue('warn-period');
    const capturedOnErrors: Array<() => void> = [];
    const origUseMutation = tq.useMutation;
    const mutationSpy = spyOn(tq, 'useMutation').mockImplementation(((options: tq.UseMutationOptions<unknown, Error, unknown>) => {
      if (typeof options.onError === 'function') {
        capturedOnErrors.push(() => options.onError?.(new Error('offline'), {}, undefined, {} as tq.MutationFunctionContext));
      }
      return origUseMutation(options);
    }) as typeof tq.useMutation);

    try {
      const q = fiscalClient();
      q.setQueryData(['companies', 'demo'], [company]);
      render(
        <ToastProvider>
          <CompanyProvider>{null}</CompanyProvider>
        </ToastProvider>,
        false,
        q
      );
      expect(capturedOnErrors.length).toBeGreaterThan(0);
      capturedOnErrors[0]!();
      expect(warningSpy).toHaveBeenCalledWith(
        'Periodo actualizado solo en esta vista',
        expect.objectContaining({
          id: 'period-sync-error',
          description: 'No se pudo guardar el periodo activo en la nube; verifica tu conexión.'
        })
      );
    } finally {
      mutationSpy.mockRestore();
      warningSpy.mockRestore();
    }
  });
});
