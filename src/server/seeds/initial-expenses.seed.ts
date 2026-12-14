import type { AsientosPreparados } from './initial-polizas.seed';

export function sembrarGastos({ insertPoliza, insertMov }: AsientosPreparados, c1Id: string, now: string) {
  insertPoliza.run(
    'pol_03',
    c1Id,
    'EGRESO',
    2,
    '2026-10-10',
    2026,
    10,
    'Pago Arrendamiento Oficinas Reforma Piso 14 - Octubre 2026',
    '7E12B4C8-88A1-4D22-B104-445566A7B8C3',
    'ADD_AUTO',
    now
  );
  insertMov.run(
    'mov_03_1',
    'pol_03',
    `${c1Id}_601-01-002`,
    '601-01-002',
    'Arrendamiento de Oficinas Corporativas',
    'ARR-508',
    'Renta Octubre 2026 Inmobiliaria Reforma',
    45000,
    0,
    '7E12B4C8-88A1-4D22-B104-445566A7B8C3'
  );
  insertMov.run(
    'mov_03_2',
    'pol_03',
    `${c1Id}_118-01-001`,
    '118-01-001',
    'IVA Acreditable Pagado 16%',
    'ARR-508',
    'IVA Acreditable 16% ARR-508',
    7200,
    0,
    '7E12B4C8-88A1-4D22-B104-445566A7B8C3'
  );
  insertMov.run(
    'mov_03_3',
    'pol_03',
    `${c1Id}_102-01-001`,
    '102-01-001',
    'BBVA Empresarial MXN Cta 01948271',
    'ARR-508',
    'Transferencia SPEI Inmobiliaria Reforma',
    0,
    52200,
    '7E12B4C8-88A1-4D22-B104-445566A7B8C3'
  );

  insertPoliza.run(
    'pol_04',
    c1Id,
    'EGRESO',
    3,
    '2026-10-15',
    2026,
    10,
    'Pago de Nómina 1ra Quincena Octubre 2026 y Retención ISR',
    null,
    'MANUAL',
    now
  );
  insertMov.run(
    'mov_04_1',
    'pol_04',
    `${c1Id}_601-01-001`,
    '601-01-001',
    'Sueldos y Salarios Administrativos',
    'NOM-1Q-OCT',
    'Sueldos brutos 1Q Octubre 2026',
    95000,
    0,
    null
  );
  insertMov.run(
    'mov_04_2',
    'pol_04',
    `${c1Id}_216-01-001`,
    '216-01-001',
    'Retenciones de ISR por Pagar (Salarios, Honorarios, Arrend.)',
    'NOM-1Q-OCT',
    'ISR Retenido por salarios 1Q Oct',
    0,
    12400,
    null
  );
  insertMov.run(
    'mov_04_3',
    'pol_04',
    `${c1Id}_102-01-002`,
    '102-01-002',
    'Banorte PyME MXN Cta 08831920',
    'NOM-1Q-OCT',
    'Dispersión nómina Banorte',
    0,
    82600,
    null
  );
}
