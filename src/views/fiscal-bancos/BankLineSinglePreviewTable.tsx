import { TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { c247 } from '../../components/ui/cls';

export function BankLineSinglePreviewTable(props: {
  isWithdrawal: boolean;
  counterCode: string;
  bankCode: string;
  baseAmt: number;
  ivaAmt: number;
  amount: number;
  desglosarIva: boolean;
}) {
  const { isWithdrawal, counterCode, bankCode, baseAmt, ivaAmt, amount, desglosarIva } = props;
  const rows: Array<{ label: string; debe: number; haber: number }> = isWithdrawal
    ? [
        { label: counterCode || 'Contracuenta', debe: baseAmt, haber: 0 },
        ...(desglosarIva && ivaAmt > 0 ? [{ label: '118-01 IVA Acreditable Pagado (16%)', debe: ivaAmt, haber: 0 }] : []),
        { label: `${bankCode} Bancos`, debe: 0, haber: amount }
      ]
    : [
        { label: `${bankCode} Bancos`, debe: amount, haber: 0 },
        { label: counterCode || 'Contracuenta', debe: 0, haber: baseAmt },
        ...(desglosarIva && ivaAmt > 0 ? [{ label: '208-01 IVA Trasladado Cobrado (16%)', debe: 0, haber: ivaAmt }] : [])
      ];

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
      <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 text-[11px] font-bold text-slate-700">
        Previsualización de Póliza (Partida Doble)
      </div>
      <TableShell
        caption="Previsualización de póliza de partida doble"
        className="overflow-x-auto"
        tableClassName="text-[11px]"
      >
        <thead>
          <tr className="border-b border-slate-200 text-slate-600">
            <th scope="col" className="py-1.5 px-3 text-left">Cuenta</th>
            <th scope="col" className={c247}>Debe</th>
            <th scope="col" className={c247}>Haber</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
          {rows.map((r, i) => (
            <tr
              key={`${r.label}-${i}`}
              aria-label={`${r.label}: debe ${r.debe > 0 ? formatCurrency(r.debe) : 'cero'}, haber ${r.haber > 0 ? formatCurrency(r.haber) : 'cero'}`}
            >
              <th scope="row" className="py-1.5 px-3 font-normal text-left text-slate-800">{r.label}</th>
              <td className="py-1.5 px-3 text-right text-slate-900">{r.debe > 0 ? formatCurrency(r.debe) : '—'}</td>
              <td className="py-1.5 px-3 text-right text-slate-900">{r.haber > 0 ? formatCurrency(r.haber) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </TableShell>
    </div>
  );
}
