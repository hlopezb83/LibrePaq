import {
  RESICO_DEMO_COMPANY_ID,
  RESICO_DEMO_NAME,
  RESICO_DEMO_RFC
} from '../sandbox-demo-constants';
import type {
  BankStatementLine,
  CfdiDocument,
  Company,
  Poliza,
  TaxParametersRecord,
  ThirdPartyRecord
} from '../../shared/types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';
import type { DemoOrgSeedBundle } from './demo-seed-pyme';
import {
  autoPostDemoCfdi,
  buildBankPairForPoliza,
  buildDemoAccounts,
  buildStandardCfdi,
  createOpeningPoliza,
  makeDemoUuid,
  pad2,
  parseDemoCfdi
} from './demo-seed-helpers';

const RESICO_PM_FEES = [32000, 35000, 38000, 34000, 40000, 42000, 39000, 41000, 44000, 45000, 48000, 50000];
const RESICO_PF_FEES = [18000, 20000, 22000, 19000, 24000, 22000, 21000, 23000, 24000, 25000, 26000, 28000];

export function seedResicoDemoOrg(year: number, period: number, createdAt: string): DemoOrgSeedBundle {
  const companyId = RESICO_DEMO_COMPANY_ID;
  const companyName = RESICO_DEMO_NAME.replace(/^\[DEMO\]\s*/i, '');
  const company: Company = {
    id: companyId,
    name: RESICO_DEMO_NAME,
    rfc: RESICO_DEMO_RFC,
    regimenFiscal: '626 - Régimen Simplificado de Confianza (RESICO)',
    codigoPostal: '06700',
    maskFormat: 'XXX-XX-XXX',
    currentYear: year,
    currentPeriod: period,
    createdAt,
    userId: 'usr_guest_demo'
  };

  const accounts = buildDemoAccounts(companyId, 'RESICO_SIMPLIFIED', 'acc_resico');
  const polizas: Poliza[] = [];
  const cfdis: CfdiDocument[] = [];
  const bankLines: BankStatementLine[] = [];
  const bankMatches: BankN1MatchRecord[] = [];

  const opening = createOpeningPoliza(
    companyId,
    accounts,
    year,
    85000,
    'Santander PYME (44019283)',
    createdAt,
    'pol_resico_open_1'
  );
  if (opening) polizas.push(opening);

  for (let m = 1; m <= 12; m++) {
    const mm = pad2(m);
    const feePm = RESICO_PM_FEES[m - 1] ?? 38000;
    const feePf = RESICO_PF_FEES[m - 1] ?? 20000;

    // Ingreso a Persona Moral con retención 1.25% ISR RESICO Art. 113-J
    const xmlIngPm = buildStandardCfdi({
      uuid: makeDemoUuid('DE302001', year, m, 100 + m, 'RES1'),
      fecha: `${year}-${mm}-06`,
      tipo: 'I',
      serie: 'RES',
      folio: `${100 + m}`,
      emisorRfc: RESICO_DEMO_RFC,
      emisorNombre: companyName,
      receptorRfc: 'CME170403K12',
      receptorNombre: 'COMERCIALIZADORA METROPOLITANA S.A. DE C.V.',
      concepto: 'Consultoría administrativa y diseño de procesos',
      claveProdServ: '80101504',
      subtotal: feePm,
      ivaRate: 0.16,
      isrRetRate: 0.0125,
      usoCfdi: 'G03'
    });

    // Ingreso a Persona Física sin retención
    const xmlIngPf = buildStandardCfdi({
      uuid: makeDemoUuid('DE302002', year, m, 200 + m, 'RES2'),
      fecha: `${year}-${mm}-19`,
      tipo: 'I',
      serie: 'RES',
      folio: `${200 + m}`,
      emisorRfc: RESICO_DEMO_RFC,
      emisorNombre: companyName,
      receptorRfc: 'LOPE820314H10',
      receptorNombre: 'EDUARDO LOPEZ PEREZ',
      concepto: 'Asesoría independiente de negocio',
      claveProdServ: '80101500',
      subtotal: feePf,
      ivaRate: 0.16,
      usoCfdi: 'G03'
    });

    // Gasto deducible pagado (PUE)
    const xmlGastoTech = buildStandardCfdi({
      uuid: makeDemoUuid('DE302003', year, m, 300 + m, 'RES3'),
      fecha: `${year}-${mm}-11`,
      tipo: 'I',
      serie: 'LIC',
      folio: `${300 + m}`,
      emisorRfc: 'TEC1905128A1',
      emisorNombre: 'TECNOLOGIA Y PRODUCTIVIDAD EN LINEA S.A. DE C.V.',
      receptorRfc: RESICO_DEMO_RFC,
      receptorNombre: companyName,
      concepto: 'Licencias de software, internet y telefonía',
      claveProdServ: '81112105',
      subtotal: 6500
    });

    const xmlGastoCowork = buildStandardCfdi({
      uuid: makeDemoUuid('DE302004', year, m, 400 + m, 'RES4'),
      fecha: `${year}-${mm}-16`,
      tipo: 'I',
      serie: 'CWK',
      folio: `${400 + m}`,
      emisorRfc: 'ESP1802019B2',
      emisorNombre: 'ESPACIOS DE TRABAJO ROMA S.A. DE C.V.',
      receptorRfc: RESICO_DEMO_RFC,
      receptorNombre: companyName,
      concepto: 'Renta mensual de oficina compartida',
      claveProdServ: '80131502',
      subtotal: 8200
    });

    const monthItems = [xmlIngPm, xmlIngPf, xmlGastoTech, xmlGastoCowork].map((xml, idx) =>
      parseDemoCfdi(xml, `cfdi_resico_${m}_${idx + 1}`, companyId, RESICO_DEMO_RFC)
    );

    for (let i = 0; i < monthItems.length; i++) {
      const cfdi = monthItems[i]!;
      cfdis.push(cfdi);
      if (m === period && i === 3) continue;
      try {
        autoPostDemoCfdi(cfdi, accounts, polizas, createdAt);
      } catch {
        // Resiliente
      }
    }
  }

  const bankAcc = accounts.find((a) => a.code === '102-01-001');
  if (bankAcc) {
    polizas
      .filter((p) => p.periodo === period && (p.tipo === 'INGRESO' || p.tipo === 'EGRESO'))
      .slice(0, 2)
      .forEach((pol, i) => {
        const pair = buildBankPairForPoliza(companyId, pol, bankAcc.id, `bline_resico_${i + 1}`);
        if (pair) {
          bankLines.push(pair.line);
          bankMatches.push(pair.match);
        }
      });
  }

  const thirdParties: ThirdPartyRecord[] = [
    {
      id: 'tp_resico_1',
      companyId,
      rfc: 'TEC1905128A1',
      nombre: 'TECNOLOGIA Y PRODUCTIVIDAD EN LINEA S.A. DE C.V.',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-002',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '03',
      tasaIvaDefault: 16,
      estatus69B: 'LIMPIO',
      updatedAt: createdAt
    },
    {
      id: 'tp_resico_2',
      companyId,
      rfc: 'ESP1802019B2',
      nombre: 'ESPACIOS DE TRABAJO ROMA S.A. DE C.V.',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-003',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '06',
      tasaIvaDefault: 16,
      estatus69B: 'LIMPIO',
      updatedAt: createdAt
    }
  ];

  const taxParameters: TaxParametersRecord[] = [
    {
      companyId,
      ejercicio: year,
      coeficienteUtilidad: 0,
      perdidasFiscalesPendientes: 0,
      pagosProvisionalesAnteriores: 0,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: 20.15
    }
  ];

  return {
    company,
    accounts,
    polizas,
    cfdis,
    bankLines,
    bankMatches,
    thirdParties,
    fixedAssets: [],
    taxParameters,
    businessSegments: [],
    polizaTemplates: []
  };
}
