import { formatCurrency } from '../../../lib/formatters';
import { computeDossierBankReconSummary } from '../../../lib/excel-bancarios-cxc-sheets';
import { TableShell } from '../../../components/ui';
import type { prepararBancosCartera } from './DeliverableBancosCxcDoc';

type Estado = NonNullable<ReturnType<typeof prepararBancosCartera>>;

type Props = {
  estado: Estado;
};

export function ConciliacionesDelInforme({
  estado
}: Props) {
  const {
    bankReconciliations, MAX_PENDING_PDF_ROWS
  } = estado;
  return (
    <>
      {bankReconciliations.map((recon) => {
        const s = computeDossierBankReconSummary(recon);
        const pendingRows = [
          ...s.pendingBank.map((l) => ({ origen: 'Banco No Reg.', fecha: l.fecha, ref: l.referencia, desc: l.descripcion, cargo: l.cargoBanco, abono: l.abonoBanco })),
          ...s.pendingBooks.map((b) => ({ origen: 'Libros Tránsito', fecha: b.fecha, ref: b.polizaFolio, desc: b.concepto, cargo: b.cargoContable, abono: b.abonoContable }))
        ];
        const visiblePending = pendingRows.slice(0, MAX_PENDING_PDF_ROWS);
        const hiddenPendingCount = Math.max(0, pendingRows.length - visiblePending.length);
        return (
          <section key={recon.account.id} className="border border-slate-200 rounded-lg overflow-hidden text-xs space-y-2 pb-2 avoid-page-break">
            <div className="bg-slate-100 px-3 py-1.5 font-bold uppercase text-[11px] text-slate-900 flex flex-wrap justify-between gap-2">
              <span>Conciliación Bancaria: {recon.account.code} — {recon.account.name}</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-700">
                {recon.summary.movimientosConciliados} conciliados • {s.pendingBank.length + s.pendingBooks.length} en tránsito
              </span>
            </div>
            <div className="px-3 grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono tabular-nums">
              <div className="rounded border border-slate-200 p-2.5 space-y-1 bg-slate-50/50">
                <div className="font-sans font-bold text-[11px] uppercase text-slate-600">Lado Banco</div>
                <div className="flex justify-between"><span>Saldo Edo. Cuenta:</span><span>{s.hasCapturedBankBalance ? formatCurrency(s.saldoEstadoCuenta) : 'Por capturar'}</span></div>
                <div className="flex justify-between"><span>(+) Dep. en Tránsito:</span><span className="text-emerald-800">{formatCurrency(s.cargosContablesEnTransito)}</span></div>
                <div className="flex justify-between"><span>(-) Pagos en Tránsito:</span><span className="text-red-700">-{formatCurrency(s.abonosContablesEnTransito)}</span></div>
                <div className="flex justify-between font-bold border-t border-slate-200 pt-1">
                  <span>(=) Conciliado Banco:</span><span>{s.hasCapturedBankBalance ? formatCurrency(s.saldoConciliadoBanco) : 'Pendiente'}</span>
                </div>
              </div>
              <div className="rounded border border-slate-200 p-2.5 space-y-1 bg-slate-50/50">
                <div className="font-sans font-bold text-[11px] uppercase text-slate-600">Lado Libros</div>
                <div className="flex justify-between"><span>Saldo Final Libros:</span><span>{formatCurrency(s.saldoFinalLibros)}</span></div>
                <div className="flex justify-between"><span>(+) Dep. Banco No Reg.:</span><span className="text-emerald-800">{formatCurrency(s.depositosBancoNoRegistrados)}</span></div>
                <div className="flex justify-between"><span>(-) Cargos Banco No Reg.:</span><span className="text-red-700">-{formatCurrency(s.cargosBancoNoRegistrados)}</span></div>
                <div className="flex justify-between font-bold border-t border-slate-200 pt-1">
                  <span>(=) Conciliado Libros:</span><span>{formatCurrency(s.saldoConciliadoLibros)}</span>
                </div>
              </div>
            </div>
            <div className="px-3">
              <div className={`rounded border px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-[11px] font-bold ${
                !s.hasCapturedBankBalance
                  ? 'border-slate-200 bg-slate-50 text-slate-700'
                  : s.isCuadrada
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-red-200 bg-red-50 text-red-900'
              }`}>
                <span className="font-sans uppercase text-[11px]">
                  Diferencia Bilateral (Banco − Libros) · {s.isCuadrada ? 'CUADRADA' : s.hasCapturedBankBalance ? 'CON DIFERENCIA' : 'SIN SALDO BANCO'}
                </span>
                <span>{s.hasCapturedBankBalance ? formatCurrency(s.diferenciaCuadre) : 'Pendiente'}</span>
              </div>
            </div>
            {pendingRows.length > 0 && (
              <div className="px-3">
                <TableShell
                  caption={`Partidas en tránsito de ${recon.account.code} ${recon.account.name}`}
                  tableClassName="font-mono tabular-nums text-[11px]"
                >
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 font-sans text-[11px] uppercase text-slate-600">
                      <th scope="col" className="text-left py-1 px-2">Origen</th>
                      <th scope="col" className="text-left py-1 px-2">Fecha</th>
                      <th scope="col" className="text-left py-1 px-2">Ref. / Póliza</th>
                      <th scope="col" className="text-left py-1 px-2">Concepto</th>
                      <th scope="col" className="text-right py-1 px-2">Cargo</th>
                      <th scope="col" className="text-right py-1 px-2">Abono</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visiblePending.map((r, idx) => (
                      <tr key={`${r.origen}-${r.ref}-${idx}`}>
                        <td className="py-1 px-2 font-sans text-slate-700 whitespace-nowrap">{r.origen}</td>
                        <td className="py-1 px-2 whitespace-nowrap">{r.fecha}</td>
                        <td className="py-1 px-2 whitespace-nowrap">{r.ref}</td>
                        <td className="py-1 px-2 font-sans text-slate-700 truncate max-w-[240px]">{r.desc}</td>
                        <td className="py-1 px-2 text-right">{r.cargo > 0 ? formatCurrency(r.cargo) : '—'}</td>
                        <td className="py-1 px-2 text-right">{r.abono > 0 ? formatCurrency(r.abono) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
                {hiddenPendingCount > 0 && (
                  <p className="mt-1 text-[11px] font-sans tabular-nums text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                    Se muestran <span className="font-mono tabular-nums font-semibold">{visiblePending.length}</span> de{' '}
                    <span className="font-mono tabular-nums font-semibold">{pendingRows.length}</span> partidas en tránsito (
                    <span className="font-mono tabular-nums font-semibold">{hiddenPendingCount}</span> partida(s) adicionales fuera de esta vista PDF; consulta el detalle completo en Excel/CSV).
                  </p>
                )}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
