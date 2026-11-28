import { describe, expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import { validateBankNmMatchGroup } from '../src/lib/supabase/supabase-bank-n1';
import { parseBankXlsxRows, parseBankXlsxToCsv } from '../src/views/fiscal-bancos/ConciliacionToolbar';

function makeMockXlsx(sharedStringsXml: string, sheet1Xml: string): ArrayBuffer {
  const zipped = zipSync({
    'xl/sharedStrings.xml': strToU8(sharedStringsXml),
    'xl/worksheets/sheet1.xml': strToU8(sheet1Xml)
  });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe('P1 Bank Reconciliation N:M & XLSX Import', () => {
  test('1. validateBankNmMatchGroup accepts 2:1 and N:M matches within ±$0.05 tolerance', () => {
    const accId = 'acc_102_01';
    const res2to1 = validateBankNmMatchGroup({
      accountId: accId,
      lines: [
        { id: 'bl_1', accountId: accId, cargoBanco: 0, abonoBanco: 600, ejercicio: 2026, periodo: 10 },
        { id: 'bl_2', accountId: accId, cargoBanco: 0, abonoBanco: 400, ejercicio: 2026, periodo: 10 }
      ],
      movements: [
        { movementId: 'mov_1', polizaId: 'pol_1', accountId: accId, cargo: 1000, abono: 0 }
      ]
    });
    expect(res2to1.ok).toBe(true);
    expect(res2to1.direction).toBe('DEPOSIT');
    expect(res2to1.totalBankCents).toBe(100_000);
    expect(res2to1.totalMovCents).toBe(100_000);

    const resNm = validateBankNmMatchGroup({
      accountId: accId,
      lines: [
        { id: 'bl_1', accountId: accId, cargoBanco: 500.03, abonoBanco: 0, ejercicio: 2026, periodo: 10 },
        { id: 'bl_2', accountId: accId, cargoBanco: 500, abonoBanco: 0, ejercicio: 2026, periodo: 10 }
      ],
      movements: [
        { movementId: 'mov_1', polizaId: 'pol_1', accountId: accId, cargo: 0, abono: 600 },
        { movementId: 'mov_2', polizaId: 'pol_2', accountId: accId, cargo: 0, abono: 400 }
      ]
    });
    expect(resNm.ok).toBe(true);
    expect(resNm.direction).toBe('WITHDRAWAL');
    expect(Math.abs(resNm.totalBankCents - resNm.totalMovCents)).toBe(3);
  });

  test('2. validateBankNmMatchGroup rejects mixed bank directions, >$0.05 diff, and already-matched items', () => {
    const accId = 'acc_102_01';
    const mixed = validateBankNmMatchGroup({
      accountId: accId,
      lines: [
        { id: 'bl_1', accountId: accId, cargoBanco: 0, abonoBanco: 500, ejercicio: 2026, periodo: 10 },
        { id: 'bl_2', accountId: accId, cargoBanco: 500, abonoBanco: 0, ejercicio: 2026, periodo: 10 }
      ],
      movements: [{ movementId: 'mov_1', polizaId: 'pol_1', accountId: accId, cargo: 1000, abono: 0 }]
    });
    expect(mixed.ok).toBe(false);

    const overTol = validateBankNmMatchGroup({
      accountId: accId,
      lines: [
        { id: 'bl_1', accountId: accId, cargoBanco: 0, abonoBanco: 500.06, ejercicio: 2026, periodo: 10 },
        { id: 'bl_2', accountId: accId, cargoBanco: 0, abonoBanco: 500, ejercicio: 2026, periodo: 10 }
      ],
      movements: [{ movementId: 'mov_1', polizaId: 'pol_1', accountId: accId, cargo: 1000, abono: 0 }]
    });
    expect(overTol.ok).toBe(false);

    const alreadyMatched = validateBankNmMatchGroup({
      accountId: accId,
      lines: [
        { id: 'bl_1', accountId: accId, cargoBanco: 0, abonoBanco: 500, matchedMovementId: 'mov_x', ejercicio: 2026, periodo: 10 },
        { id: 'bl_2', accountId: accId, cargoBanco: 0, abonoBanco: 500, ejercicio: 2026, periodo: 10 }
      ],
      movements: [{ movementId: 'mov_1', polizaId: 'pol_1', accountId: accId, cargo: 1000, abono: 0 }]
    });
    expect(alreadyMatched.ok).toBe(false);
  });

  test('3. parseBankXlsxRows & parseBankXlsxToCsv parse sharedStrings, inlineStr, and numeric cells', () => {
    const ssXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="5" uniqueCount="5">
        <si><t>Fecha</t></si>
        <si><t>Referencia</t></si>
        <si><t>Descripcion</t></si>
        <si><r><t>Cargo</t></r></si>
        <si><t>Abono</t></si>
        <si><t>SPEI-1001</t></si>
      </sst>`;
    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1" t="s"><v>1</v></c>
            <c r="C1" t="s"><v>2</v></c>
            <c r="D1" t="s"><v>3</v></c>
            <c r="E1" t="s"><v>4</v></c>
          </row>
          <row r="2">
            <c r="A2" t="inlineStr"><is><t>2026-10-15</t></is></c>
            <c r="B2" t="s"><v>5</v></c>
            <c r="C2" t="inlineStr"><is><t>Pago proveedor, SA</t></is></c>
            <c r="D2"><v>1500.50</v></c>
            <c r="E2"><v>0</v></c>
          </row>
        </sheetData>
      </worksheet>`;

    const buf = makeMockXlsx(ssXml, sheetXml);
    const rows = parseBankXlsxRows(buf);
    expect(rows).toEqual([
      ['Fecha', 'Referencia', 'Descripcion', 'Cargo', 'Abono'],
      ['2026-10-15', 'SPEI-1001', 'Pago proveedor, SA', '1500.5', '0']
    ]);

    const csv = parseBankXlsxToCsv(buf);
    expect(csv).toBe(
      'Fecha,Referencia,Descripcion,Cargo,Abono\r\n2026-10-15,SPEI-1001,"Pago proveedor, SA",1500.5,0'
    );
  });
});
