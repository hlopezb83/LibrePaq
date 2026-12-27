import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as originals from '../src/lib/librecarga/estados';
import { matchesOpening } from '../src/views/fiscal-bancos/PistaApertura';
import { FolioEnLibros } from '../src/views/fiscal-bancos/FolioEnLibros';
import { ConciliacionArithmeticCard } from '../src/views/fiscal-bancos/ConciliacionArithmeticCard';
import { formulaBanco } from '../src/views/fiscal-bancos/formulaBanco';
import { data, receipt, scope } from './conciliacion-contexto-datos';
import { SAMPLE_RECON } from './fiscal-bancos-datos';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';

function documentFor(month: number) {
  const start = '2026-' + String(month).padStart(2, '0') + '-01';
  return { ...receipt, id: 'receipt-' + month, count: 0, opening: 80.54, closing: 80.54,
    from: start, to: new Date(Date.UTC(2026, month, 0)).toISOString().slice(0, 10) };
}
const current = { ...receipt, opening: 80.54, closing: 990.54 };
const props = { data, actor: scope.actor, receipt: current, difference: 80.54 };
const signal = new AbortController().signal;

test('Revisa continuidad y signo, incluso con estados sin movimientos y versiones retiradas', async () => {
  const read = spyOn(originals, 'statementHistory').mockImplementation(async s => [documentFor(s.month)]);
  try {
    expect(await matchesOpening(props, signal)).toBe(true);
    expect(read).toHaveBeenCalledTimes(9);
    expect(read.mock.calls[0]![0]).toEqual({company:scope.company,account:scope.account,year:2026,month:1});
    expect(await matchesOpening({...props, difference:-80.54}, signal)).toBe(false);
    expect(await matchesOpening({...props, difference:80.55}, signal)).toBe(false);
    expect(await matchesOpening({...props, difference:0}, signal)).toBe(false);
    expect(await matchesOpening({...props, receipt:{...current,opening:80.53}}, signal)).toBe(false);
    read.mockImplementation(async s => s.month === 5 ? [] : [documentFor(s.month)]);
    expect(await matchesOpening(props, signal)).toBe(false);
    read.mockImplementation(async s => [{ ...documentFor(s.month), status:'withdrawn' }]);
    expect(await matchesOpening(props, signal)).toBe(false);
    expect(await matchesOpening({...props, data:{...data,periodo:1},receipt:documentFor(1)},signal)).toBe(true);
  } finally { read.mockRestore(); }
});

test('La pista solo aparece durante la comparación temporal y nunca guarda saldos', async () => {
  const read = spyOn(originals, 'statementHistory').mockImplementation(async s => [documentFor(s.month)]);
  let writes = 0;
  try {
    await conPantalla(async p => {
      const formula = formulaBanco(data);
      const closing = formula.saldoConciliadoEstimado + 80.54;
      await p.render(<ConciliacionArithmeticCard compact actor={scope.actor} reconData={data}
        verified={{...current,closing}} reconFormula={formula} bankBalanceDraft="" hasCapturedBankBalance={false}
        bankStatementFinalBalance={0} onBankBalanceDraftChange={() => { writes++; }} />);
      expect(read).not.toHaveBeenCalled();
      await p.click(button(p,'Usar saldo del PDF para comparar'));
      await visible(p,'coincide con el saldo inicial de enero');
      expect(p.root.textContent).toContain(data.account.code);
      await p.click(button(p,'Terminar comparación'));
      expect(p.root.textContent).not.toContain('coincide con el saldo inicial');
      expect(writes).toBe(0);
    });
  } finally { read.mockRestore(); }
});

test('Sin identidad contable completa el folio queda en texto neutro', () => {
  const row = SAMPLE_RECON.bookMovements[0]!;
  expect(renderToStaticMarkup(<FolioEnLibros row={row} companyId={scope.company} />)).not.toContain('<a');
  expect(renderToStaticMarkup(<FolioEnLibros row={{ ...row, polizaId:'' }} />)).not.toContain('<a');
});
