import { isGuestDemoMode } from './guest-demo-mode';

let guestDemoModulePromise: Promise<typeof import('./guest-demo-api')> | null = null;

export function loadGuestDemoApi() {
  if (!guestDemoModulePromise) {
    guestDemoModulePromise = import('./guest-demo-api');
  }
  return guestDemoModulePromise;
}

export function withGuestDemoClient<T extends object>(client: T): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && isGuestDemoMode()) {
        const targetVal = Reflect.get(target, prop, receiver);
        if (typeof targetVal === 'function') {
          return async (...args: unknown[]) => {
            const { guestDemoApi } = await loadGuestDemoApi();
            const demoFn = Reflect.get(guestDemoApi, prop, guestDemoApi);
            if (typeof demoFn === 'function') {
              return (demoFn as (...a: unknown[]) => unknown).apply(guestDemoApi, args);
            }
            return Promise.reject(
              new Error(`DEMO_SANDBOX_UNSUPPORTED: La operación "${prop}" no está disponible en modo Demo.`)
            );
          };
        }
        return undefined;
      }
      return Reflect.get(target, prop, receiver);
    }
  });
}
