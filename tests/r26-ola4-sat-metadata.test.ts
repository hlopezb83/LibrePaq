import { readView } from './vistas-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToastProvider } from '../src/context/ToastContext';
import {
  buildSatMetadataReconciliationCsv,
  parseSatMetadataTxt,
  reconcileSatMetadataWithVault
} from '../src/shared/sat-metadata-parser';
import type { CfdiDocument, Company } from '../src/shared/types';
import { CfdiDropzoneSecondaryActions } from '../src/views/cfdi/CfdiDropzoneSecondaryActions';
import { SatMetadataReconcileModal } from '../src/views/cfdi/SatMetadataReconcileModal';

const COMPANY: Company = {
  id: 'cmp-sat-meta',
  name: 'Comercializadora =Maliciosa SA',
  rfc: 'CMS260101AA1',
  regimenFiscal: '601',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z'
};

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: overrides.id ?? 'cfdi-1',
    companyId: COMPANY.id,
    uuid: overrides.uuid ?? '11111111-1111-4111-8111-111111111111',
    fecha: '2026-10-10',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PROV010101AA1',
    emisorNombre: 'Proveedor Uno SA',
    receptorRfc: COMPANY.rfc,
    receptorNombre: COMPANY.name,
    conceptoPrincipal: 'Servicios',
    claveProdServ: '80101500',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    statusSat: 'VIGENTE',
    polizaId: null,
    polizaFolio: null,
    xmlRaw: '',
    ...overrides
  };
}

const SAT_HEADER =
  'Uuid~RfcEmisor~NombreEmisor~RfcReceptor~NombreReceptor~RfcPac~FechaEmision~FechaCertificacionSat~Monto~EfectoComprobante~Estatus~FechaCancelacion';

describe('R26 Ola 4 — Conciliador de Metadata SAT (.txt) vs Bóveda ADD', () => {
  test('1. parseSatMetadataTxt tolera BOM UTF-8, CRLF, comas en montos, líneas vacías e informa invalidLines', () => {
    const raw =
      '\uFEFF' +
      [
        SAT_HEADER,
        '',
        'aaaa1111-1111-4111-8111-111111111111~prov010101aa1~Proveedor Uno SA~cms260101aa1~Comercializadora SA~PAC010101AAA~2026-10-05 10:00:00~2026-10-05 10:01:00~"1,160.00"~i~1~',
        'bbbb2222-2222-4222-8222-222222222222~prov020202bb2~=cmd|calc!A0~cms260101aa1~Comercializadora SA~PAC010101AAA~2026-10-06 11:00:00~2026-10-06 11:01:00~2,500.50~E~0~2026-10-12 09:00:00',
        '   ',
        'LINEA-ROTA-SIN-TILDE',
        'cccc3333-3333-4333-8333-333333333333~prov030303cc3~Proveedor Tres~cms260101aa1~Comercializadora SA~PAC010101AAA~2026-10-07~2026-10-07~NO_NUM~I~1~',
        'dddd4444-4444-4444-8444-444444444444~prov040404dd4~Proveedor Cuatro~cms260101aa1~Comercializadora SA~PAC010101AAA~2026-10-08~2026-10-08~500.00~I~9~'
      ].join('\r\n');

    const parsed = parseSatMetadataTxt(raw);

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.invalidLines).toHaveLength(3);
    expect(parsed.totalLinesRead).toBe(6);

    expect(parsed.rows[0]).toMatchObject({
      uuid: 'AAAA1111-1111-4111-8111-111111111111',
      rfcEmisor: 'PROV010101AA1',
      rfcReceptor: 'CMS260101AA1',
      rfcPac: 'PAC010101AAA',
      monto: 1160,
      efectoComprobante: 'I',
      estatusSat: 'VIGENTE',
      fechaCancelacion: null
    });

    expect(parsed.rows[1]).toMatchObject({
      uuid: 'BBBB2222-2222-4222-8222-222222222222',
      monto: 2500.5,
      efectoComprobante: 'E',
      estatusSat: 'CANCELADO',
      fechaCancelacion: '2026-10-12 09:00:00'
    });
  });

  test('2. reconcileSatMetadataWithVault clasifica MISSING, CANCELLED_IN_SAT_LIVE_IN_VAULT (con póliza), AMOUNT_MISMATCH, MATCHED y vaultOnlyVigentes', () => {
    const txt = [
      SAT_HEADER,
      // 1) MISSING_IN_VAULT (vigente en SAT, ausente en bóveda)
      '11111111-0000-4000-8000-000000000001~PROV010101AA1~Faltante SA~CMS260101AA1~Empresa~PAC010101AAA~2026-10-01~2026-10-01~1,500.00~I~1~',
      // 2) CANCELLED_IN_SAT_LIVE_IN_VAULT (cancelado en SAT, vigente en bóveda con póliza)
      '22222222-0000-4000-8000-000000000002~PROV020202BB2~Cancelado con Poliza~CMS260101AA1~Empresa~PAC010101AAA~2026-10-02~2026-10-02~2,320.00~I~0~2026-10-15',
      // 3) AMOUNT_MISMATCH (presente en ambos con diferencia > 0.01)
      '33333333-0000-4000-8000-000000000003~CMS260101AA1~Empresa~CLI030303CC3~Cliente Tres~PAC010101AAA~2026-10-03~2026-10-03~5,000.00~I~1~',
      // 4) MATCHED vigente (diferencia <= 0.01 tolerada)
      '44444444-0000-4000-8000-000000000004~PROV040404DD4~Cuadrado Vigente~CMS260101AA1~Empresa~PAC010101AAA~2026-10-04~2026-10-04~1,160.01~I~1~',
      // 5) MATCHED cancelado en ambos
      '55555555-0000-4000-8000-000000000005~PROV050505EE5~Cancelado Ambos~CMS260101AA1~Empresa~PAC010101AAA~2026-10-05~2026-10-05~800.00~I~0~2026-10-10'
    ].join('\n');

    const { rows } = parseSatMetadataTxt(txt);
    const vaultCfdis: CfdiDocument[] = [
      makeCfdi({
        id: 'c-2',
        uuid: '22222222-0000-4000-8000-000000000002',
        total: 2320,
        statusSat: 'VIGENTE',
        polizaId: 'pol-99',
        polizaFolio: 'E-015'
      }),
      makeCfdi({
        id: 'c-3',
        uuid: '33333333-0000-4000-8000-000000000003',
        total: 4999.5,
        statusSat: 'VIGENTE',
        direction: 'EMITIDO'
      }),
      makeCfdi({
        id: 'c-4',
        uuid: '44444444-0000-4000-8000-000000000004',
        total: 1160.0,
        statusSat: 'VIGENTE'
      }),
      makeCfdi({
        id: 'c-5',
        uuid: '55555555-0000-4000-8000-000000000005',
        total: 800,
        statusSat: 'CANCELADO'
      }),
      // Vigente en bóveda fuera del metadata cargado
      makeCfdi({
        id: 'c-vault-only',
        uuid: '99999999-0000-4000-8000-000000000009',
        total: 300,
        statusSat: 'VIGENTE'
      }),
      // Extranjero sin CFDI no debe inflar vaultOnlyVigentes
      makeCfdi({
        id: 'c-foreign',
        uuid: 'EXT-0001',
        total: 400,
        statusSat: 'VIGENTE',
        isForeignNoCfdi: true
      })
    ];

    const result = reconcileSatMetadataWithVault(rows, vaultCfdis, COMPANY.rfc);

    expect(result.summary).toEqual({
      totalMetadata: 5,
      missingInVault: 1,
      cancelledInSatLiveInVault: 1,
      cancelledWithPoliza: 1,
      amountMismatch: 1,
      matched: 2,
      vaultOnlyVigentes: 1,
      totalMontoSat: 10780.01,
      totalMontoMissing: 1500
    });
    expect(result.vaultOnlyVigentes).toBe(1);

    const byUuid = new Map(result.findings.map((f) => [f.uuid, f]));
    expect(byUuid.get('11111111-0000-4000-8000-000000000001')?.status).toBe('MISSING_IN_VAULT');
    expect(byUuid.get('22222222-0000-4000-8000-000000000002')).toMatchObject({
      status: 'CANCELLED_IN_SAT_LIVE_IN_VAULT',
      hasPoliza: true,
      polizaId: 'pol-99',
      polizaFolio: 'E-015'
    });
    expect(byUuid.get('33333333-0000-4000-8000-000000000003')).toMatchObject({
      status: 'AMOUNT_MISMATCH',
      direction: 'EMITIDO',
      amountDiff: 0.5
    });
    expect(byUuid.get('44444444-0000-4000-8000-000000000004')?.status).toBe('MATCHED');
    expect(byUuid.get('55555555-0000-4000-8000-000000000005')?.status).toBe('MATCHED');
  });

  test('3. buildSatMetadataReconciliationCsv genera BOM UTF-8, CRLF y neutraliza inyección de fórmulas', () => {
    const { rows } = parseSatMetadataTxt(
      `${SAT_HEADER}\nUUID-INJ-1~PROV010101AA1~=HYPERLINK("http://evil")~CMS260101AA1~Empresa~PAC~2026-10-01~2026-10-01~100.00~I~1~`
    );
    const result = reconcileSatMetadataWithVault(rows, [], COMPANY.rfc);
    const csv = buildSatMetadataReconciliationCsv(result, COMPANY);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('\r\n');
    expect(csv).toContain(`"CMS260101AA1"`);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain('"MISSING_IN_VAULT"');
  });

  test('4. UI SSR: botón Conciliar Metadata SAT disponible en solo lectura y modal renderiza controles clave', () => {
    const actionsHtml = renderToStaticMarkup(
      React.createElement(CfdiDropzoneSecondaryActions, {
        isReadOnlyClient: true,
        isExportingZip: false,
        hasVisibleCfdis: false,
        onOpenSimulator: () => {},
        onOpenSatMetadata: () => {},
        onExportCsv: () => {}
      })
    );
    expect(actionsHtml).toContain('Conciliar Metadata SAT');

    const modalHtml = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(SatMetadataReconcileModal, {
          isOpen: true,
          onClose: () => {},
          cfdis: [makeCfdi()],
          company: COMPANY
        })
      )
    );
    expect(modalHtml).toContain('Conciliador de Metadata SAT (.txt) vs Bóveda ADD');
    expect(modalHtml).toContain('Exportar Hallazgos (.CSV)');
    expect(modalHtml).toContain('Cargar Metadata SAT (.txt)');
  });

  test('5. Invariantes arquitectónicos: límites de líneas, 0 : any y cableado en AddCfdiView', () => {
    const readRepo = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const limits: Array<[string, number]> = [
      ['src/shared/sat-metadata-parser.ts', 260],
      ['src/views/cfdi/SatMetadataReconcileModal.tsx', 320],
      ['src/views/cfdi/CfdiDropzoneSecondaryActions.tsx', 220],
      ['src/views/cfdi/CfdiDropzoneBar.tsx', 350],
      ['src/views/AddCfdiView.tsx', 350]
    ];

    for (const [rel, maxLines] of limits) {
      const src = readRepo(rel);
      const count = src.split('\n').length;
      expect(count).toBeLessThanOrEqual(maxLines);
      expect(/:\s*any\b/.test(src)).toBe(false);
    }

    const addCfdiSrc = readView('src/views/AddCfdiView.tsx', 'VistaBoveda', 'DialogosDeComprobantes');
    expect(addCfdiSrc).toContain('SatMetadataReconcileModal');
    expect(addCfdiSrc).toContain('onOpenSatMetadata');
  });
});
