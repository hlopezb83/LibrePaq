import { expect, test } from 'bun:test';
import { DEFAULT_DELIVERABLE_CONFIG as config, readLocalDeliverableBranding as read,
  writeLocalDeliverableBranding as write } from '../src/lib/deliverable-branding';

test('El membrete se guarda por empresa y las notas de cierre por periodo', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map<string, string>();
  const period = { year: 2026, period: 8 };
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value)
    } });
    write('A', { ...config, firmName: 'Despacho Norte', accountantNotes: 'Generales' });
    write('A', { ...config, firmName: 'Despacho Sur', accountantNotes: 'Agosto' }, period);
    expect(read('A', period)).toMatchObject({ firmName: 'Despacho Sur', accountantNotes: 'Agosto' });
    expect(read('A', { ...period, period: 9 }).accountantNotes).toBe('Generales');
    expect(read('B', period)).toEqual(config);
    for (const key of storage.keys()) storage.set(key, '{"firmName":{}}');
    expect(read('A').firmName).toBe(config.firmName);
    write('A', { ...config, accountantNotes: 'Cierre' }, period);
    expect(read('A', period).accountantNotes).toBe('Cierre');
    expect(read('A').accountantNotes).toBe('');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
