import {
  PF605_DEMO_COMPANY_ID,
  PF605_DEMO_NAME,
  PF605_DEMO_RFC
} from '../sandbox-demo-constants';
import type { CfdiDocument, Company } from '../../shared/types';
import type { DemoOrgSeedBundle } from './demo-seed-pyme';
import {
  buildDemoAccounts,
  buildNomina12Xml,
  buildStandardCfdi,
  makeDemoUuid,
  pad2,
  parseDemoCfdi
} from './demo-seed-helpers';

export function seedPf605DemoOrg(year: number, period: number, createdAt: string): DemoOrgSeedBundle {
  const companyId = PF605_DEMO_COMPANY_ID;
  const personName = 'ANA SOFIA MENDOZA MARTINEZ';
  const company: Company = {
    id: companyId,
    name: PF605_DEMO_NAME,
    rfc: PF605_DEMO_RFC,
    regimenFiscal: '605 - Sueldos y Salarios e Ingresos Asimilados a Salarios',
    codigoPostal: '44100',
    maskFormat: 'XXX-XX-XXX',
    currentYear: year,
    currentPeriod: period,
    createdAt,
    userId: 'usr_guest_demo'
  };

  const accounts = buildDemoAccounts(companyId, 'RESICO_SIMPLIFIED', 'acc_pf605');
  const cfdis: CfdiDocument[] = [];

  // 24 recibos de nómina quincenales (Ene–Jun Patrón 1, Jul–Dic Patrón 2 + aguinaldo dic)
  for (let m = 1; m <= 12; m++) {
    const mm = pad2(m);
    const isEmployer1 = m <= 6;
    const empRfc = isEmployer1 ? 'EMP120415KA1' : 'TEC200819NB4';
    const empName = isEmployer1
      ? 'CORPORATIVO LOGISTICO DEL PACIFICO S.A. DE C.V.'
      : 'SISTEMAS DIGITALES AVANZADOS S.A. DE C.V.';

    for (const q of [1, 2] as const) {
      const day = q === 1 ? '15' : '28';
      const isAguinaldo = m === 12 && q === 2;
      const gravado = isEmployer1 ? 21000 : isAguinaldo ? 43000 : 24500;
      const exento = isAguinaldo ? 3250 : 650;
      const isrRetenido = isEmployer1 ? 3980 : isAguinaldo ? 10850 : 4920;

      const xmlNom = buildNomina12Xml({
        uuid: makeDemoUuid('DE303001', year, m, m * 10 + q, 'PF60'),
        fecha: `${year}-${mm}-${day}`,
        serie: isEmployer1 ? 'CLP' : 'SDA',
        folio: `${m * 10 + q}`,
        emisorRfc: empRfc,
        emisorNombre: empName,
        receptorRfc: PF605_DEMO_RFC,
        receptorNombre: personName,
        gravado,
        exento,
        isrRetenido,
        imssRetenido: 580,
        concepto: isAguinaldo ? 'Sueldo segunda quincena y aguinaldo' : `Sueldo quincena ${q} mes ${mm}`
      });
      cfdis.push(parseDemoCfdi(xmlNom, `cfdi_pf605_nom_${m}_${q}`, companyId, PF605_DEMO_RFC));
    }
  }

  // Deducciones Personales Art. 151 LISR distribuidas en el año
  const personalDeductions: Array<{
    m: number;
    day: string;
    serie: string;
    folio: string;
    rfc: string;
    nombre: string;
    concepto: string;
    clave: string;
    subtotal: number;
    ivaRate: number;
    formaPago: string;
    usoCfdi: string;
  }> = [
    {
      m: 2, day: '12', serie: 'MED', folio: '104', rfc: 'GALM790210H12',
      nombre: 'DRA. MARCELA GARCIA LOPEZ', concepto: 'Honorarios médicos consulta especialidad',
      clave: '85121600', subtotal: 6500, ivaRate: 0, formaPago: '04', usoCfdi: 'D01'
    },
    {
      m: 4, day: '09', serie: 'MED', folio: '188', rfc: 'RODJ810615K20',
      nombre: 'DR. JAVIER RODRIGUEZ DIAZ', concepto: 'Consulta dental (pagada en efectivo - no deducible)',
      clave: '85122000', subtotal: 2400, ivaRate: 0, formaPago: '01', usoCfdi: 'D01'
    },
    {
      m: 5, day: '21', serie: 'HOS', folio: '412', rfc: 'HMA100315TR5',
      nombre: 'HOSPITAL ANGELES DEL OCCIDENTE S.A. DE C.V.', concepto: 'Estudios clínicos y gastos hospitalarios',
      clave: '85101500', subtotal: 8000, ivaRate: 0.16, formaPago: '03', usoCfdi: 'D02'
    },
    {
      m: 7, day: '03', serie: 'SEG', folio: '709', rfc: 'GNP9211244P0',
      nombre: 'GRUPO NACIONAL PROVINCIAL S.A.B.', concepto: 'Prima anual Seguro Gastos Médicos Mayores',
      clave: '84131602', subtotal: 14500, ivaRate: 0.16, formaPago: '03', usoCfdi: 'D07'
    },
    {
      m: 9, day: '14', serie: 'AFO', folio: '902', rfc: 'AXA9803121L8',
      nombre: 'AFORE XXI BANORTE S.A. DE C.V.', concepto: 'Aportaciones complementarias de retiro voluntarias',
      clave: '84131600', subtotal: 12000, ivaRate: 0, formaPago: '03', usoCfdi: 'D06'
    }
  ];

  // Colegiaturas bachillerato D10 (6 meses del ciclo escolar, dentro de tope Art. 151)
  for (const m of [1, 3, 5, 8, 10, 11]) {
    personalDeductions.push({
      m, day: '05', serie: 'COL', folio: `80${m}`, rfc: 'INS050120PL1',
      nombre: 'INSTITUTO EDUCATIVO DE OCCIDENTE A.C.', concepto: 'Colegiatura nivel bachillerato',
      clave: '86121700', subtotal: 4000, ivaRate: 0, formaPago: '03', usoCfdi: 'D10'
    });
  }

  personalDeductions.forEach((d, idx) => {
    const mm = pad2(d.m);
    const xml = buildStandardCfdi({
      uuid: makeDemoUuid('DE303002', year, d.m, 300 + idx, 'PF15'),
      fecha: `${year}-${mm}-${d.day}`,
      tipo: 'I',
      serie: d.serie,
      folio: d.folio,
      emisorRfc: d.rfc,
      emisorNombre: d.nombre,
      receptorRfc: PF605_DEMO_RFC,
      receptorNombre: personName,
      concepto: d.concepto,
      claveProdServ: d.clave,
      subtotal: d.subtotal,
      ivaRate: d.ivaRate,
      formaPago: d.formaPago,
      usoCfdi: d.usoCfdi
    });
    cfdis.push(parseDemoCfdi(xml, `cfdi_pf605_ded_${idx + 1}`, companyId, PF605_DEMO_RFC));
  });

  return {
    company,
    accounts,
    polizas: [],
    cfdis,
    bankLines: [],
    bankMatches: [],
    thirdParties: [],
    fixedAssets: [],
    taxParameters: [],
    businessSegments: [],
    polizaTemplates: []
  };
}
