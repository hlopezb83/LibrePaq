import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { initDatabase } from '../schema';
import { createCompanyRecord, deleteCompanyRecord, getCompanies } from '../repositories/companies.repo';
import { probarAislamientoEntreUsuarios } from './aislamientoEntreUsuarios';

describe('Multi-Tenant Permissions & New User Isolation Suite', () => {
  const userAlphaId = 'usr_tenant_alpha_111';
  const userBetaId = 'usr_tenant_beta_222';
  const userGammaId = 'usr_tenant_gamma_333';

  let companyAlpha1Id = '';
  let companyAlpha2Id = '';
  let companyBeta1Id = '';
  let companyGamma1Id = '';

  beforeAll(() => {
    initDatabase();
    for (const uid of [userAlphaId, userBetaId, userGammaId]) {
      for (const c of getCompanies(uid)) {
        deleteCompanyRecord(c.id, uid);
      }
    }
  });

  afterAll(() => {
    // Limpieza de empresas creadas durante las pruebas de aislamiento
    const cleanupPairs: Array<[string, string]> = [
      [companyAlpha1Id, userAlphaId],
      [companyAlpha2Id, userAlphaId],
      [companyBeta1Id, userBetaId],
      [companyGamma1Id, userGammaId]
    ];
    for (const [id, uid] of cleanupPairs) {
      if (id) deleteCompanyRecord(id, uid);
    }
  });

  test('1. Nuevo usuario Alpha entra por primera vez y recibe únicamente su propia empresa limpia', () => {
    const alphaCompanies = getCompanies(
      userAlphaId,
      'alpha@contadores-asociados.mx',
      'Despacho Alpha'
    );

    expect(alphaCompanies).toBeArray();
    expect(alphaCompanies.length).toBe(1);

    const initialCompany = alphaCompanies[0]!;
    expect(initialCompany).toBeDefined();
    companyAlpha1Id = initialCompany.id;

    // La empresa creada debe pertenecer estrictamente a userAlphaId
    expect(initialCompany.userId).toBe(userAlphaId);
    expect(initialCompany.name).toContain('Despacho Alpha');
    expect(initialCompany.rfc).toBe('XAXX010101000');
  });

  test('2. Aislamiento estricto: Alpha NO ve ninguna de las empresas demo globales ni de otros usuarios', () => {
    const alphaCompanies = getCompanies(userAlphaId);
    expect(alphaCompanies.length).toBe(1);

    // No debe contener empresas demo del sistema (ej. Tecnologías Nube del Norte o Comercializadora Bajío)
    const demoCompanyIds = ['comp_tnn_01', 'comp_cib_02', 'comp_tlb_03'];
    for (const demoId of demoCompanyIds) {
      expect(alphaCompanies.some((c) => c.id === demoId)).toBe(false);
    }

    // Todas las empresas retornadas deben tener userId igual a userAlphaId
    for (const comp of alphaCompanies) {
      expect(comp.userId).toBe(userAlphaId);
    }
  });

  test('3. Segundo nuevo usuario Beta entra y recibe su propia empresa independiente', () => {
    const betaCompanies = getCompanies(
      userBetaId,
      'beta@corporativo-norte.mx',
      'Corporativo Beta'
    );

    expect(betaCompanies.length).toBe(1);
    const betaComp = betaCompanies[0]!;
    companyBeta1Id = betaComp.id;

    expect(betaComp.userId).toBe(userBetaId);
    expect(betaComp.name).toContain('Corporativo Beta');
    expect(betaComp.id).not.toBe(companyAlpha1Id);
  });

  test('4. Cero contaminación cruzada entre tenants (Alpha no ve a Beta, Beta no ve a Alpha)', () => {
    const alphaList = getCompanies(userAlphaId);
    const betaList = getCompanies(userBetaId);

    // Alpha no contiene la empresa de Beta
    expect(alphaList.some((c) => c.id === companyBeta1Id)).toBe(false);
    expect(alphaList.some((c) => c.userId === userBetaId)).toBe(false);

    // Beta no contiene la empresa de Alpha
    expect(betaList.some((c) => c.id === companyAlpha1Id)).toBe(false);
    expect(betaList.some((c) => c.userId === userAlphaId)).toBe(false);
  });

  test('5. Creación de empresas adicionales por un usuario se afilia a su propio tenant', () => {
    const createdAlpha2 = createCompanyRecord({
      name: 'Alpha Consultoría Financiera SC',
      rfc: 'ACF2201019K9',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06000',
      userId: userAlphaId
    });
    companyAlpha2Id = createdAlpha2.id;

    // Alpha ahora tiene 2 empresas en su workspace
    const alphaList = getCompanies(userAlphaId);
    expect(alphaList.length).toBe(2);
    expect(alphaList.some((c) => c.id === companyAlpha2Id)).toBe(true);

    // Beta sigue teniendo estrictamente 1 empresa y no ve la nueva empresa de Alpha
    const betaList = getCompanies(userBetaId);
    expect(betaList.length).toBe(1);
    expect(betaList.some((c) => c.id === companyAlpha2Id)).toBe(false);
  });

  probarAislamientoEntreUsuarios(() => ({ userAlphaId, userBetaId, userGammaId, companyAlpha1Id, companyAlpha2Id, companyBeta1Id, recordGamma: id => { companyGamma1Id = id; } }));
});
