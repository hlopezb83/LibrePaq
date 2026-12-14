import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { render } from './fiscal-bancos-render';
import { PrivacyPolicyView } from '../src/views/PrivacyPolicyView';

test('La ruta pública de privacidad resuelve su exportación diferida y permite volver al inicio', () => {
  const router = readFileSync('src/router.tsx', 'utf8');
  expect(router).toMatch(/path:\s*'\/privacy'[\s\S]*?import\('\.\/views\/PrivacyPolicyView'\),\s*'PrivacyPolicyView'/);
  const view = render(<PrivacyPolicyView />, false, undefined, '/privacy');
  expect(view).toContain('Política de Privacidad y Protección de Datos');
  expect(view).toContain('aria-label="Ir al inicio de LibrePaq Pro"');
  expect(view).toContain('href="/"');
});
