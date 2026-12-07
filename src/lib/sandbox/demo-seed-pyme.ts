import {
  CANONICAL_DEMO_COMPANY_ID,
  SANDBOX_DEMO_NAME,
  SANDBOX_DEMO_RFC
} from '../sandbox-demo-constants';
import type {
  Account,
  BankStatementLine,
  BusinessSegment,
  CfdiDocument,
  Company,
  FixedAssetRecord,
  Poliza,
  PolizaTemplate,
  TaxParametersRecord,
  ThirdPartyRecord
} from '../../shared/types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';
import {
  autoPostDemoCfdi,
  buildBankPairForPoliza,
  buildDemoAccounts,
  buildNomina12Xml,
  buildStandardCfdi,
  createOpeningPoliza,
  makeDemoUuid,
  pad2,
  parseDemoCfdi
} from './demo-seed-helpers';
import { buildPymeStaticCatalogs } from './demo-seed-pyme-meta';

const MONTHLY_SALES = [88000, 92000, 104000, 98000, 112000, 118000, 109000, 115000, 122000, 128000, 136000, 145000];
const MONTHLY_COGS = [38000, 41000, 46000, 43000, 49000, 52000, 48000, 51000, 54000, 57000, 61000, 64000];

export interface DemoOrgSeedBundle {
  company: Company;
  accounts: Account[];
  polizas: Poliza[];
  cfdis: CfdiDocument[];
  bankLines: BankStatementLine[];
  bankMatches: BankN1MatchRecord[];
  thirdParties: ThirdPartyRecord[];
  fixedAssets: FixedAssetRecord[];
  taxParameters: TaxParametersRecord[];
  businessSegments: BusinessSegment[];
  polizaTemplates: PolizaTemplate[];
}

export function seedPymeDemoOrg(year: number, period: number, createdAt: string): DemoOrgSeedBundle {
  const companyId = CANONICAL_DEMO_COMPANY_ID;
  const companyName = SANDBOX_DEMO_NAME.replace(/^\[DEMO\]\s*/i, '');
  const company: Company = {
    id: companyId,
    name: SANDBOX_DEMO_NAME,
    rfc: SANDBOX_DEMO_RFC,
    regimenFiscal: '601 - General de Ley Personas Morales',
    codigoPostal: '64000',
    maskFormat: 'XXX-XX-XXX',
    currentYear: year,
    currentPeriod: period,
    createdAt,
    userId: 'usr_guest_demo'
  };

  const accounts = buildDemoAccounts(companyId, 'SAT_STANDARD', 'acc_demo');
  const polizas: Poliza[] = [];
  const cfdis: CfdiDocument[] = [];
  const bankLines: BankStatementLine[] = [];
  const bankMatches: BankN1MatchRecord[] = [];

  const opening = createOpeningPoliza(
    companyId,
    accounts,
    year,
    350000,
    'Banco BBVA México (01948271)',
    createdAt,
    'pol_demo_open_1'
  );
  if (opening) polizas.push(opening);

  for (let m = 1; m <= 12; m++) {
    const mm = pad2(m);
    const salesA = MONTHLY_SALES[m - 1] ?? 95000;
    const salesB = Math.round(salesA * 0.45);
    const cogs = MONTHLY_COGS[m - 1] ?? 42000;

    const xmlSaleA = buildStandardCfdi({
      uuid: makeDemoUuid('DE301001', year, m, 100 + m, 'CEJ1'),
      fecha: `${year}-${mm}-05`,
      tipo: 'I',
      serie: 'FAC',
      folio: `${100 + m}`,
      emisorRfc: SANDBOX_DEMO_RFC,
      emisorNombre: companyName,
      receptorRfc: 'GIN940315SAT',
      receptorNombre: 'GRUPO INDUSTRIAL DEL NORTE S.A. DE C.V.',
      concepto: 'Venta de mercancía comercial y logística mensual',
      claveProdServ: '80101500',
      subtotal: salesA
    });

    const xmlSaleB = buildStandardCfdi({
      uuid: makeDemoUuid('DE301002', year, m, 200 + m, 'CEJ2'),
      fecha: `${year}-${mm}-18`,
      tipo: 'I',
      serie: 'FAC',
      folio: `${200 + m}`,
      emisorRfc: SANDBOX_DEMO_RFC,
      emisorNombre: companyName,
      receptorRfc: 'DCO180522PL4',
      receptorNombre: 'DISTRIBUIDORA COMERCIAL DEL ORIENTE S.A. DE C.V.',
      concepto: 'Suministro de equipo y refacciones industriales',
      claveProdServ: '43211500',
      subtotal: salesB
    });

    const xmlCost = buildStandardCfdi({
      uuid: makeDemoUuid('DE301003', year, m, 300 + m, 'CEJ3'),
      fecha: `${year}-${mm}-08`,
      tipo: 'I',
      serie: 'COM',
      folio: `${300 + m}`,
      emisorRfc: 'PMN150411KT8',
      emisorNombre: 'PROVEEDORA MAYORISTA DEL NORTE S.A. DE C.V.',
      receptorRfc: SANDBOX_DEMO_RFC,
      receptorNombre: companyName,
      concepto: 'Compra de inventario de mercancía nacional',
      claveProdServ: '43211600',
      subtotal: cogs
    });

    const xmlCloud = buildStandardCfdi({
      uuid: makeDemoUuid('DE301004', year, m, 400 + m, 'CEJ4'),
      fecha: `${year}-${mm}-10`,
      tipo: 'I',
      serie: 'SER',
      folio: `${800 + m}`,
      emisorRfc: 'SNM1908124L9',
      emisorNombre: 'SERVICIOS EN LA NUBE Y TELECOMUNICACIONES S.A. DE C.V.',
      receptorRfc: SANDBOX_DEMO_RFC,
      receptorNombre: companyName,
      concepto: 'Infraestructura Cloud, ERP y Enlace Dedicado',
      claveProdServ: '81112105',
      subtotal: 12500
    });

    const xmlRent = buildStandardCfdi({
      uuid: makeDemoUuid('DE301005', year, m, 500 + m, 'CEJ5'),
      fecha: `${year}-${mm}-15`,
      tipo: 'I',
      serie: 'ARR',
      folio: `${300 + m}`,
      emisorRfc: 'IEV1602107M3',
      emisorNombre: 'INMOBILIARIA EJECUTIVA DEL VALLE S.A. DE C.V.',
      receptorRfc: SANDBOX_DEMO_RFC,
      receptorNombre: companyName,
      concepto: 'Arrendamiento mensual de bodega y oficinas',
      claveProdServ: '80131502',
      subtotal: 18000,
      metodoPago: m === period ? 'PPD' : 'PUE',
      formaPago: m === period ? '99' : '03'
    });

    const xmlPayroll = buildNomina12Xml({
      uuid: makeDemoUuid('DE301006', year, m, 600 + m, 'CEJ6'),
      fecha: `${year}-${mm}-28`,
      serie: 'NOM',
      folio: `${10 + m}`,
      emisorRfc: SANDBOX_DEMO_RFC,
      emisorNombre: companyName,
      receptorRfc: 'HERR8509123B1',
      receptorNombre: 'ROBERTO HERNANDEZ RUIZ',
      gravado: m === 12 ? 32000 : 22000,
      exento: m === 12 ? 3200 : 0,
      isrRetenido: m === 12 ? 4150 : 2450,
      imssRetenido: 620,
      concepto: m === 12 ? 'Nómina mensual y aguinaldo' : 'Nómina quincenal administración'
    });

    const monthItems = [xmlSaleA, xmlSaleB, xmlCost, xmlCloud, xmlRent, xmlPayroll].map((xml, idx) =>
      parseDemoCfdi(xml, `cfdi_pyme_${m}_${idx + 1}`, companyId, SANDBOX_DEMO_RFC)
    );

    for (let i = 0; i < monthItems.length; i++) {
      const cfdi = monthItems[i]!;
      cfdis.push(cfdi);
      // Deja pendiente 1 CFDI de arrendamiento en el periodo activo para probar 1-clic auto-póliza
      if (m === period && i === 4) continue;
      try {
        autoPostDemoCfdi(cfdi, accounts, polizas, createdAt);
      } catch {
        // Resiliente ante configuraciones parciales
      }
    }
  }

  const bankAcc = accounts.find((a) => a.code === '102-01-001');
  if (bankAcc) {
    const periodPolizas = polizas.filter(
      (p) => p.periodo === period && (p.tipo === 'INGRESO' || p.tipo === 'EGRESO')
    );
    periodPolizas.slice(0, 3).forEach((pol, i) => {
      const pair = buildBankPairForPoliza(companyId, pol, bankAcc.id, `bline_pyme_${i + 1}`);
      if (pair) {
        bankLines.push(pair.line);
        bankMatches.push(pair.match);
      }
    });
    const mm = pad2(period);
    bankLines.push(
      {
        id: 'bline_pyme_unmatched_1',
        companyId,
        accountId: bankAcc.id,
        fecha: `${year}-${mm}-20`,
        ejercicio: year,
        periodo: period,
        referencia: 'COM-BBVA-01',
        descripcion: 'Comisión bancaria mensual manejo de cuenta',
        cargoBanco: 450,
        abonoBanco: 0,
        matchedMovementId: null,
        matchedPolizaFolio: null
      },
      {
        id: 'bline_pyme_unmatched_2',
        companyId,
        accountId: bankAcc.id,
        fecha: `${year}-${mm}-22`,
        ejercicio: year,
        periodo: period,
        referencia: 'DEP-CLI-908',
        descripcion: 'Transferencia SPEI cliente sin identificar',
        cargoBanco: 0,
        abonoBanco: 15000,
        matchedMovementId: null,
        matchedPolizaFolio: null
      }
    );
  }

  return {
    company,
    accounts,
    polizas,
    cfdis,
    bankLines,
    bankMatches,
    ...buildPymeStaticCatalogs(companyId, year, createdAt)
  };
}
