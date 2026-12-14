import { expect, test } from 'bun:test';
import { api } from '../api';
import { deleteCompanyRecord, getCompanies, getCompanyById, updateCompanyRecord } from '../repositories/companies.repo';
import type { Company } from '../../shared/types';

export function probarAislamientoEntreUsuarios(escenario: () => {
  userAlphaId: string;
  userBetaId: string;
  userGammaId: string;
  companyAlpha1Id: string;
  companyAlpha2Id: string;
  companyBeta1Id: string;
  recordGamma: (id: string) => void;
}) {
  test('6. Protección de lectura por ID: getCompanyById deniega acceso a IDs de otros usuarios', () => {
    const { userAlphaId, userBetaId, companyAlpha1Id } = escenario();
    // Alpha consulta su propia empresa: éxito
    const ownComp = getCompanyById(companyAlpha1Id, userAlphaId);
    expect(ownComp).not.toBeNull();
    expect(ownComp?.id).toBe(companyAlpha1Id);

    // Beta intenta consultar la empresa de Alpha con su propio userId: denegado (retorna null)
    const unauthorizedComp = getCompanyById(companyAlpha1Id, userBetaId);
    expect(unauthorizedComp).toBeNull();
  });

  test('7. Protección contra modificaciones no autorizadas: updateCompanyRecord', () => {
    const { userAlphaId, userBetaId, companyAlpha1Id } = escenario();
    // Beta intenta renombrar la empresa de Alpha
    const intruderUpdate = updateCompanyRecord(
      companyAlpha1Id,
      {
        name: 'HACKED BY BETA',
        rfc: 'HAK010101000',
        regimenFiscal: '601',
        codigoPostal: '99999'
      },
      userBetaId
    );

    // Debe denegar la actualización
    expect(intruderUpdate).toBeNull();

    // La empresa de Alpha debe permanecer intacta
    const verifyComp = getCompanyById(companyAlpha1Id, userAlphaId);
    expect(verifyComp?.name).not.toBe('HACKED BY BETA');
    expect(verifyComp?.codigoPostal).toBe('06000');

    // Alpha renombra su propia empresa: éxito
    const legitimateUpdate = updateCompanyRecord(
      companyAlpha1Id,
      {
        name: 'Despacho Alpha Oficial SC',
        rfc: 'XAXX010101000',
        regimenFiscal: '601',
        codigoPostal: '06000'
      },
      userAlphaId
    );
    expect(legitimateUpdate?.name).toBe('Despacho Alpha Oficial SC');
  });

  test('8. Protección contra eliminaciones no autorizadas: deleteCompanyRecord', () => {
    const { userAlphaId, userBetaId, companyAlpha2Id } = escenario();
    // Beta intenta borrar una empresa de Alpha
    const deletedIntruder = deleteCompanyRecord(companyAlpha2Id, userBetaId);
    expect(deletedIntruder).toBe(false);

    // La empresa de Alpha debe seguir existiendo intacta
    const exists = getCompanyById(companyAlpha2Id, userAlphaId);
    expect(exists).not.toBeNull();

    // Alpha puede borrar su segunda empresa legítimamente
    const deletedAlpha = deleteCompanyRecord(companyAlpha2Id, userAlphaId);
    expect(deletedAlpha).toBe(true);

    const existsAfterDelete = getCompanyById(companyAlpha2Id, userAlphaId);
    expect(existsAfterDelete).toBeNull();
  });

  test('9. Usuario no autenticado / visitante demo solo ve empresas públicas y nunca privadas', () => {
    const { userAlphaId, userBetaId, companyAlpha1Id, companyBeta1Id } = escenario();
    const demoCompanies = getCompanies(); // Sin userId
    expect(demoCompanies.length).toBeGreaterThan(0);

    // Ninguna empresa privada de Alpha o Beta debe ser visible para visitantes demo
    expect(demoCompanies.some((c) => c.id === companyAlpha1Id)).toBe(false);
    expect(demoCompanies.some((c) => c.id === companyBeta1Id)).toBe(false);
    expect(demoCompanies.some((c) => c.userId === userAlphaId)).toBe(false);
    expect(demoCompanies.some((c) => c.userId === userBetaId)).toBe(false);
  });

  test('10. End-to-End REST API: Aislamiento HTTP completo mediante headers X-User-Id', async () => {
    const { userBetaId, userGammaId, recordGamma } = escenario();
    // 10.1 Nuevo usuario Gamma solicita GET /api/companies por primera vez
    const resGammaInit = await api.request('/api/companies', {
      headers: {
        'X-User-Id': userGammaId,
        'X-User-Email': 'gamma@despacho-fiscal.com',
        'X-User-Name': 'Gamma Fiscal'
      }
    });
    expect(resGammaInit.status).toBe(200);
    const gammaList = (await resGammaInit.json()) as Company[];
    expect(gammaList.length).toBe(1);
    const gammaComp = gammaList[0]!;
    expect(gammaComp.userId).toBe(userGammaId);
    const companyGamma1Id = gammaComp.id;
    recordGamma(companyGamma1Id);

    // 10.2 Intruso (Beta) intenta hacer GET /api/companies/:id a la empresa de Gamma
    const resIntruderGet = await api.request(`/api/companies/${companyGamma1Id}`, {
      headers: { 'X-User-Id': userBetaId }
    });
    expect(resIntruderGet.status).toBe(404);

    // 10.3 Intruso (Beta) intenta hacer PUT /api/companies/:id a la empresa de Gamma
    const resIntruderPut = await api.request(`/api/companies/${companyGamma1Id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': userBetaId
      },
      body: JSON.stringify({
        name: 'ATTEMPTED HIJACK',
        rfc: 'XAXX010101000',
        regimenFiscal: '601',
        codigoPostal: '06000'
      })
    });
    expect(resIntruderPut.status).toBe(404);

    // 10.4 Intruso (Beta) intenta hacer DELETE /api/companies/:id a la empresa de Gamma
    const resIntruderDel = await api.request(`/api/companies/${companyGamma1Id}`, {
      method: 'DELETE',
      headers: { 'X-User-Id': userBetaId }
    });
    expect(resIntruderDel.status).toBe(404);

    // 10.5 Gamma hace GET /api/companies/:id a su propia empresa: 200 OK
    const resOwnerGet = await api.request(`/api/companies/${companyGamma1Id}`, {
      headers: { 'X-User-Id': userGammaId }
    });
    expect(resOwnerGet.status).toBe(200);
    const ownData = (await resOwnerGet.json()) as Company;
    expect(ownData.id).toBe(companyGamma1Id);
    expect(ownData.userId).toBe(userGammaId);
  });
}
