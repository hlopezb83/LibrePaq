import { expect, test } from 'bun:test';
import { Children, isValidElement, type ReactNode } from 'react';
import { screenState } from './fiscal-bancos-render';
import { useWorkspaceEmptyActions } from '../src/components/workspace/useWorkspaceActions';
import { useAjustesBackups } from '../src/views/ajustes/useAjustesBackups';
import { useFormularioCertificado } from '../src/views/cfdi/sat-soap/SatFielCredentialsCard';
import { LandingFaqSection } from '../src/views/landing/LandingFaqSection';
import { files } from './cfdi-consulta-datos';
import { readTestCer } from '../src/shared/embedded-test-cer';
import { parseSatCertificate } from '../src/shared/sat-certificate-parser';
import { parseGeminiBankJson } from '../src/shared/bank-document-response';
import { parseGeminiCsfResponseText } from '../src/shared/csf-response';

test('El selector del despacho y el de ajustes rechazan un respaldo incompleto sin restaurarlo', async () => {
  let restored = false;
  const workspace = screenState(() => useWorkspaceEmptyActions({
    workspace: null, onRenameWorkspace: async () => {}, onCompanyRestored: () => { restored = true; },
  }));
  const settings = screenState(() => useAjustesBackups(null, 'empresa', { isTabActive: false }));
  const file = new File(['{"company":{"rfc":"AAA010101AAA"}}'], 'respaldo.json');
  const target = { files: [file], value: 'respaldo.json' };
  await settings.handleRestoreBackupFile({ target });
  await workspace.handleRestoreFile({ target });
  expect(target.value).toBe('');
  expect(restored).toBe(false);
});

test('La carga alterna distingue la llave del certificado por extensión y omite archivos ajenos', async () => {
  const names: string[] = [];
  const mutation = { isPending: false, mutate: () => {} };
  const form = screenState(() => useFormularioCertificado({
    ...files, onFilesSelected: undefined, fielStatus: null, passphrase: '', setPassphrase: () => {},
    keyBase64: '', cerBase64: '', generateTestFielMutation: mutation, saveFielMutation: mutation,
    handleCerSelect: e => names.push('cer ' + e.target.files?.[0]?.name),
    handleKeySelect: e => names.push('key ' + e.target.files?.[0]?.name),
    generatedTestFiles: null, isDemoCompany: true, onCancelChangeFiel: () => {},
  }));
  await form.fallbackFilesSelected(['uno.CER', 'dos.pdf', 'tres.KEY'].map(name => new File([], name)));
  expect(names).toEqual(['cer uno.CER', 'key tres.KEY']);
  const cer = { kind: 'LIBRE_CONTPAQ_SAT_FIEL_CER_V1', serialNumber: '123', rfc: 'AAA010101AAA' };
  expect(() => readTestCer(JSON.stringify({ ...cer, rfc: {} }))).toThrow();
  const parsed = await parseSatCertificate(new TextEncoder().encode(JSON.stringify(cer)));
  expect(parsed.rfcTitular).toBe(cer.rfc);
});

test('La búsqueda del navegador puede revelar respuestas de preguntas frecuentes contraídas', () => {
  const tree = screenState(LandingFaqSection);
  const matches: string[] = [];
  function walk(children: ReactNode) {
    Children.forEach(children, child => {
      if (!isValidElement<{ hidden?: boolean; ref?: unknown; children?: ReactNode }>(child)) return;
      if (child.props.hidden && typeof child.props.ref === 'function') {
        child.props.ref({ setAttribute: (key: string, value: string) => matches.push(key + '=' + value) });
      }
      walk(child.props.children);
    });
  }
  walk(tree);
  expect(matches).toContain('hidden=until-found');
});

test('Las respuestas bancarias y fiscales no aceptan contenedores sin estructura', () => {
  for (const text of ['null', '{}', '{"movimientos":"1"}', '{"rfc":"objeto"}', '{"rfc":"AAA010101AAA","regimenFiscal":[]}']) {
    expect(parseGeminiBankJson(text)).toBeNull();
    expect(parseGeminiCsfResponseText(text)).toBeNull();
  }
});
