import { TableShell } from '../../components/ui';
import { c185, c254, c42, c50, c63, c85 } from '../../components/ui/cls';
import type { McpDetail } from '../../lib/librecarga/mcp';
import { SAT_GROUP_CODES } from '../../shared/sat-group-codes-catalog';
import { money } from './comun';

type Operation = Extract<McpDetail['snapshot'], { intent: 'manual' | 'account' | 'incorporate' }>;

export function matchingSatGroup(plan: Extract<Operation, {intent: 'account'}>) {
  return SAT_GROUP_CODES.find(group => group.code === plan.satGroupCode &&
    group.type === plan.type && group.nature === plan.nature);
}

export function McpOperations({ plan }: { plan: Operation }) {
  if (plan.intent === 'account') return <div className={c254}>
    <p className="break-words"><strong>{plan.code} {plan.name}</strong></p>
    <p>Agrupadora {plan.parentCode} {plan.parentName}. Nivel {plan.level}.</p>
    <p>{plan.type} de naturaleza {plan.nature}. Código agrupador SAT {plan.satGroupCode} {matchingSatGroup(plan)?.name}</p>
    {!matchingSatGroup(plan) && <p role="alert">El código SAT no coincide con el catálogo, el tipo o la naturaleza.
      Devuelve la solicitud para corregirla.</p>}
    <p>El auxiliar aceptará movimientos en MXN. El saldo inicial será cero.</p>
  </div>;

  if (plan.intent === 'incorporate') return <div className={c254}>
    <p><strong>{plan.bank} {plan.last4} {plan.currency}</strong> del {plan.date} al {plan.until}</p>
    <p>Auxiliar {plan.bankCode}. Versión {plan.receipt.version} del estado verificado.</p>
    <p>Saldo inicial {money(Number(plan.opening), plan.currency)}. Saldo final {money(Number(plan.closing), plan.currency)}.</p>
    <p>Abonos {money(Number(plan.deposits), plan.currency)}. Cargos {money(Number(plan.charges), plan.currency)}.</p>
    <p><strong>Se incorporarán los {plan.count} movimientos del estado completo</strong> en Bancos del libro tradicional.
      La incorporación deja los movimientos pendientes de conciliación y conserva las pólizas existentes.</p>
    <p className="break-all font-mono text-xs">Huella del original {plan.receipt.support}</p>
  </div>;

  return <div className={c254}>
    <p><strong>{plan.kind} del {plan.date}</strong></p>
    <p className="break-words">{plan.concept}</p>
    <TableShell caption="Partidas propuestas en MXN" tableClassName="text-xs">
      <thead><tr className={c85}>
        <th className={c185}>Auxiliar</th><th className={c185}>Referencia y concepto</th>
        <th className={c50}>Cargo</th><th className={c50}>Abono</th>
      </tr></thead>
      <tbody className={c42}>{plan.movements.map((m, i) => <tr key={i}>
        <td className={c185}><span className="font-mono">{m.accountCode}</span> {m.accountName}</td>
        <td className={c185}><span className="font-mono">{m.referencia}</span><br/>{m.concepto}</td>
        <td className={c63}>{money(m.cargo)}</td><td className={c63}>{money(m.abono)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th colSpan={2} className={c185}>Total</th>
        <td className={c63}>{money(Number(plan.total))}</td><td className={c63}>{money(Number(plan.total))}</td>
      </tr></tfoot>
    </TableShell>
    <p>Se registrará una póliza manual aprobada con {plan.movements.length} partidas en el libro tradicional sin vincular CFDI.
      {plan.movements.some(m => m.bank) && ' La conciliación bancaria se realiza por separado.'}</p>
  </div>;
}
