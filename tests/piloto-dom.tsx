import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Window } from 'happy-dom';

export interface Pantalla {
  root: HTMLElement;
  client: QueryClient;
  render(node: ReactNode): Promise<void>;
  click(el: Element): Promise<void>;
  cambiar(el: Element, valor: string): Promise<void>;
  esperar(fn: () => boolean): Promise<void>;
}

// Un documento por recorrido. No carga scripts ni recursos de los documentos.
export async function conPantalla(run: (p: Pantalla) => Promise<void>) {
  const win = new Window({ url: 'http://127.0.0.1/', settings: {
    enableJavaScriptEvaluation: false, enableCSSFileLoading: false,
    enableImageFileLoading: false,
  } });
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 }
  } });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const install = (key: string, value: unknown) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  let dispose: (() => void) | undefined;
  try {
    for (const key of ['window','document','HTMLElement','HTMLInputElement','HTMLSelectElement',
      'HTMLTextAreaElement','HTMLFormElement','Node','Element','MutationObserver','FormData',
      'Event','MouseEvent','KeyboardEvent','CustomEvent','getComputedStyle','requestAnimationFrame',
      'cancelAnimationFrame','localStorage','sessionStorage']) install(key, Reflect.get(win, key));
    install('IS_REACT_ACT_ENVIRONMENT', true);
    const { createRoot } = await import('react-dom/client');
    const root = document.createElement('main');
    document.body.append(root);
    const tree = createRoot(root);
    dispose = () => tree.unmount();
    await run({
      root, client,
      async render(node) {
        await act(async () => { tree.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>); });
      },
      async click(el) {
        if (!(el instanceof HTMLElement)) throw Error('Falta el control que se quiere pulsar.');
        await act(async () => { el.click(); });
      },
      async cambiar(el, valor) {
        if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement))
          throw Error('Se requiere una entrada, selector o área de texto.');
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
        if (!setter) throw Error('El control no admite cambios de valor.');
        await act(async () => {
          setter.call(el, valor);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        });
      },
      async esperar(fn) {
        for (let i=0; i<100; i++) {
          await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
          if (fn()) return;
        }
        throw Error('No se alcanzó el estado esperado de la pantalla. ' + root.textContent?.slice(0,250));
      },
    });
  } finally {
    try {
      await act(async () => { dispose?.(); });
      client.clear();
      await win.happyDOM.close();
    } finally {
      for (const [key, prior] of saved) {
        if (prior) Object.defineProperty(globalThis, key, prior);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  }
}
