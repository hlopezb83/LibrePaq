import { readReportComponent } from './reportes-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { BalanzaToolbar } from '../src/views/reportes/BalanzaToolbar';
import { ReportesHeaderBar } from '../src/views/reportes/ReportesHeaderBar';
import { AuxiliaresAccountBlocks, DiarioGeneralTable } from '../src/views/reportes/AuxiliaresDiarioTables';
import type { Company, Poliza } from '../src/shared/types';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const SAMPLE_COMPANY: Company = {
  id: 'comp-1',
  name: 'Comercializadora Ejemplo S.A. de C.V.',
  rfc: 'CEJ2106158A0',
  regimenFiscal: '601',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 11,
  createdAt: '2026-01-01'
};

describe('Palette — Micro-UX, Accesibilidad y Ergonomía en Reportes (/reportes)', () => {
  it('BalanzaToolbar expone label asociado, hintKey="/" y aria-keyshortcuts="/"', () => {
    const html = renderToStaticMarkup(
      <BalanzaToolbar
        isTrialBalanced={true}
        trialDiff={0}
        balanzaSearch=""
        onSearchChange={() => {}}
        levelScope="ALL"
        onLevelScopeChange={() => {}}
        hideZeroBalances={false}
        onToggleHideZero={() => {}}
        onClearFilters={() => {}}
        zeroCount={10}
        filteredCount={104}
        totalCount={104}
      />
    );
    expect(html).toContain('for="balanza-search-input"');
    expect(html).toContain('id="balanza-search-input"');
    expect(html).toContain('aria-keyshortcuts="/"');
    expect(html).toContain('>/<');

    const balanzaTabSrc = readReportComponent('src/views/reportes/BalanzaTab.tsx');
    expect(balanzaTabSrc).toContain("e.key === '/'");
    expect(balanzaTabSrc).toContain('balanza-search-input');
  });

  it('useBalanzaColumns desambigua el nombre accesible de los botones por cuenta', () => {
    const src = readSrc('src/views/reportes/useBalanzaColumns.tsx');
    expect(src).toContain('Ver auxiliar de cuenta ${row.code}');
    expect(src).toContain('Abrir Libro Mayor de ${info.row.original.code}');
  });

  it('DiarioGeneralTable y AuxiliaresAccountBlocks permiten copiar UUID en 1 clic con live region', () => {
    const polizas: Poliza[] = [
      {
        id: 'pol-1',
        companyId: 'comp-1',
        ejercicio: 2026,
        periodo: 11,
        tipo: 'INGRESO',
        folio: 1,
        fecha: '2026-11-05',
        concepto: 'Cobro factura',
        origin: 'MANUAL',
        cfdiUuid: 'D3M01001-AAAA-BBBB-CCCC-1234567890AB',
        totalCargos: 1000,
        totalAbonos: 1000,
        isBalanced: true,
        createdAt: '2026-11-05',
        movements: [
          {
            id: 'mov-1',
            polizaId: 'pol-1',
            accountId: 'acc-1',
            accountCode: '102-01-001',
            accountName: 'Bancos',
            referencia: 'FAC-1',
            concepto: 'Cobro',
            cargo: 1000,
            abono: 0,
            cfdiUuid: 'D3M01001-AAAA-BBBB-CCCC-1234567890AB'
          }
        ]
      }
    ];

    const diarioHtml = renderToStaticMarkup(
      <DiarioGeneralTable polizas={polizas} diarioTotals={{ cargos: 1000, abonos: 1000 }} onSelectAccount={() => {}} />
    );
    expect(diarioHtml).toContain('aria-label="Copiar UUID fiscal D3M01001-AAAA-BBBB-CCCC-1234567890AB"');
    expect(diarioHtml).toContain('aria-live="polite"');

    const auxHtml = renderToStaticMarkup(
      <AuxiliaresAccountBlocks
        auxiliarBlocks={[
          {
            account: {
              id: 'acc-1',
              companyId: 'comp-1',
              code: '102-01-001',
              name: 'Bancos',
              type: 'ACTIVO',
              nature: 'DEUDORA',
              level: 3,
              parentCode: '102-01',
              satGroupCode: '102.01',
              currency: 'MXN',
              isAffectable: true,
              initialBalance: 0,
              initialBalanceComputed: 0,
              periodCharges: 0,
              periodCredits: 0,
              finalBalance: 0
            },
            initialBalance: 500,
            totalCharges: 0,
            totalCredits: 0,
            finalBalance: 500,
            entries: []
          }
        ]}
        onSelectAccount={() => {}}
      />
    );
    expect(auxHtml).toContain('Sin movimientos registrados en el rango; saldo inicial conservado.');
  });

  it('AuxiliaresDiarioTab valida rango de fechas invertido y ReportesHeaderBar evita botón Imprimir duplicado en AUXILIARES', () => {
    const auxTabSrc = readReportComponent('src/views/reportes/AuxiliaresDiarioTab.tsx');
    expect(auxTabSrc).toContain('aux-date-range-error');
    expect(auxTabSrc).toContain('Invertir fechas');
    expect(auxTabSrc).toContain("aria-invalid={isDateRangeInvalid ? 'true' : 'false'}");

    const headerAuxHtml = renderToStaticMarkup(
      <ReportesHeaderBar
        company={SAMPLE_COMPANY}
        mesNombre="Noviembre"
        ejercicio={2026}
        periodo={11}
        activeTab="AUXILIARES"
        onTabChange={() => {}}
        onOpenDeliverables={() => {}}
        onExportCsv={() => {}}
      />
    );
    expect(headerAuxHtml).not.toContain('Imprimir / PDF');

    const headerBalHtml = renderToStaticMarkup(
      <ReportesHeaderBar
        company={SAMPLE_COMPANY}
        mesNombre="Noviembre"
        ejercicio={2026}
        periodo={11}
        activeTab="BALANZA"
        onTabChange={() => {}}
        onOpenDeliverables={() => {}}
        onExportCsv={() => {}}
      />
    );
    expect(headerBalHtml).toContain('Imprimir / PDF');
  });
});
