/**
 * Aislamiento de SQLite por ejecución/worker en `bun test`, evitando bloqueos y
 * contaminación sobre `data/libre-contpaq.sqlite` de desarrollo.
 */
if (!process.env.LIBREPAQ_DB_PATH) {
  process.env.LIBREPAQ_DB_PATH = ':memory:';
}

// Los adaptadores usan las mismas credenciales ficticias que el flujo de CI.
// Evita que el resultado dependa del tiempo de resolución DNS del host de prueba.
if (!process.env.VITE_SUPABASE_URL && !process.env.VITE_SUPABASE_ANON_KEY) {
  process.env.VITE_SUPABASE_URL = 'https://ci-mock.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'ci-mock-anon-key-for-unit-tests-only';
}
globalThis.fetch = new Proxy(globalThis.fetch, {
  apply(original, receiver, args: Parameters<typeof fetch>) {
    const input = args[0];
    const url = input instanceof Request ? input.url : String(input);
    if (/^https?:\/\/ci-mock\.supabase\.co(?:[/:]|$)/i.test(url)) {
      return Promise.reject(new TypeError('getaddrinfo ENOTFOUND ci-mock.supabase.co'));
    }
    return Reflect.apply(original, receiver, args);
  }
});
