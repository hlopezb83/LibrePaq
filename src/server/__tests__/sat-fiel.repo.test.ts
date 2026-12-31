import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { satRoutes } from '../routes/sat.routes';
import { initDatabase } from '../schema';
import { createCompanyRecord, deleteCompanyRecord } from '../repositories/companies.repo';
import {
  decryptFielPrivateKeyPem,
  encryptFielPrivateKeyPem,
  generateAndInstallTestFielForCompany,
  getFielCredentialStatus,
  saveFielCredentialsForCompany
} from '../repositories/fiel-credentials.repo';
import { getSatDownloadRequests } from '../repositories/sat-soap-download.service';
import { generateTestFielCredentials } from '../sat-soap';
import { encryptPrivateKeyIfConfigured } from '../../../supabase/functions/sat-soap-sync/crypto-helpers';
import { db } from '../connection';

describe('repositories — SAT e.firma & Sincronización Web Service', () => {
  let testCompanyId = '';
  const prevAllowTest = process.env.ALLOW_SAT_TEST_FIEL;

  beforeAll(() => {
    process.env.ALLOW_SAT_TEST_FIEL = 'true';
    initDatabase();
    const created = createCompanyRecord({
      name: 'SAT FIEL HOLDING SA DE CV',
      rfc: 'SFH2001019K2',
      regimenFiscal: '601',
      codigoPostal: '64000',
      currentYear: 2026,
      currentPeriod: 10
    });
    testCompanyId = created.id;
  });

  afterAll(() => {
    if (prevAllowTest === undefined) delete process.env.ALLOW_SAT_TEST_FIEL;
    else process.env.ALLOW_SAT_TEST_FIEL = prevAllowTest;
    if (testCompanyId) {
      deleteCompanyRecord(testCompanyId);
    }
  });

  test('getFielCredentialStatus returns false when company has no FIEL uploaded', () => {
    const status = getFielCredentialStatus(testCompanyId);
    expect(status.hasCredentials).toBe(false);
    expect(status.rfcTitular).toBeNull();
    expect(status.numeroSerieCertificado).toBeNull();
  });

  test('saveFielCredentialsForCompany validates and stores RSA-2048 e.firma certificate', () => {
    const testFiel = generateTestFielCredentials(
      'SFH2001019K2',
      'SAT FIEL HOLDING SA DE CV',
      'FielTestPassword2026'
    );

    const status = saveFielCredentialsForCompany(testCompanyId, {
      cerBase64: testFiel.cerBase64,
      keyBase64: testFiel.keyBase64,
      passphrase: 'FielTestPassword2026'
    });

    expect(status.hasCredentials).toBe(true);
    expect(status.rfcTitular).toBe('SFH2001019K2');
    expect(status.numeroSerieCertificado).toBeDefined();
    expect(status.sha1Fingerprint).toBeDefined();

    const current = getFielCredentialStatus(testCompanyId);
    expect(current.hasCredentials).toBe(true);
    expect(current.rfcTitular).toBe('SFH2001019K2');
  });

  test('generateAndInstallTestFielForCompany creates sandbox test credentials automatically', () => {
    const result = generateAndInstallTestFielForCompany(testCompanyId, 'OtraClaveSegura');
    expect(result.status.hasCredentials).toBe(true);
    expect(result.status.rfcTitular).toBe('SFH2001019K2');
    expect(result.generatedFiles.cerBase64.length).toBeGreaterThan(50);
  });

  test('La ruta de demostración instala la e.firma de prueba en la empresa solicitada', async () => {
    const userId = 'titular-demo-sat';
    const demo = createCompanyRecord({
      name: '[DEMO] Empresa de prueba', rfc: 'DEM260101A11', userId,
      codigoPostal: '64000', regimenFiscal: '601', currentYear: 2026, currentPeriod: 10
    });
    try {
      expect(getFielCredentialStatus(demo.id).hasCredentials).toBe(false);
      const response = await satRoutes.request('/sat/fiel/generate-test', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify({ companyId: demo.id })
      });
      expect(response.status).toBe(200);
      const { status } = await response.json();
      expect(status.rfcTitular).toBe(demo.rfc);
      expect(status.hasCredentials).toBe(true);
      expect(getFielCredentialStatus(demo.id)).toEqual(status);
    } finally {
      deleteCompanyRecord(demo.id, userId);
    }
  });

  test('getSatDownloadRequests returns array of requests', () => {
    const requests = getSatDownloadRequests(testCompanyId);
    expect(Array.isArray(requests)).toBe(true);
  });

  test('deleting fiel_credentials removes e.firma and resets status to false', () => {
    db.prepare('DELETE FROM fiel_credentials WHERE company_id = ?').run(testCompanyId);
    const status = getFielCredentialStatus(testCompanyId);
    expect(status.hasCredentials).toBe(false);
    expect(status.rfcTitular).toBeNull();
  });

  test('decryptFielPrivateKeyPem supports case-insensitive enc:v1: for 5-part and 4-part Edge payloads', async () => {
    const prevKey = process.env.FIEL_ENCRYPTION_KEY;
    process.env.FIEL_ENCRYPTION_KEY = 'fiel-repo-test-secret';
    try {
      const pem = '-----BEGIN PRIVATE KEY-----\nTEST_PEM_BODY\n-----END PRIVATE KEY-----';
      const fivePart = encryptFielPrivateKeyPem(pem);
      expect(fivePart.startsWith('enc:v1:')).toBe(true);
      expect(decryptFielPrivateKeyPem(fivePart)).toBe(pem);
      expect(decryptFielPrivateKeyPem(fivePart.replace(/^enc:v1:/, 'ENC:v1:'))).toBe(pem);

      const fourPart = await encryptPrivateKeyIfConfigured(pem);
      expect(fourPart.startsWith('ENC:v1:')).toBe(true);
      expect(decryptFielPrivateKeyPem(fourPart)).toBe(pem);
      expect(decryptFielPrivateKeyPem(fourPart.replace(/^ENC:v1:/, 'enc:v1:'))).toBe(pem);
    } finally {
      if (prevKey === undefined) delete process.env.FIEL_ENCRYPTION_KEY;
      else process.env.FIEL_ENCRYPTION_KEY = prevKey;
    }
  });
});
