import type { Plan } from '../../lib/librecarga/types';
import { money } from './comun';
export function Partidas(
  { shown, currency, reversal }: { shown: Plan; currency: string; reversal: boolean },
) {
  return (
    <>
      <p className='font-semibold'>{shown.poliza.concepto}</p>
      {shown.document && (
        <p>
          Comprobante de bóveda · {shown.document.uuid} ·{' '}
          {money(shown.document.amount, shown.document.currency)}
        </p>
      )}
      {shown.movements.length
        ? (
          <div className='overflow-x-auto'>
            <table className='w-full text-left text-sm'>
              <caption className='sr-only'>Partidas propuestas en pesos mexicanos</caption>
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th>Referencia</th>
                  <th>Cargo MXN</th>
                  <th>Abono MXN</th>
                  <th>Divisa / TC</th>
                </tr>
              </thead>
              <tbody>
                {shown.movements.map((m, i) => (
                  <tr key={i}>
                    <td>{m.accountCode} · {m.accountName}</td>
                    <td>{m.referencia}</td>
                    <td>{money(m.cargo)}</td>
                    <td>{money(m.abono)}</td>
                    <td>
                      {m.tipoCambio
                        ? ((m.cargoMe || m.abonoMe || 0) + ' ' + (m.monedaOrigen || currency) +
                          ' / ' + m.tipoCambio)
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
        : (
          <p>
            {reversal
              ? 'Se invertirá la póliza original en el período seleccionado.'
              : 'Se conservará el vínculo como evidencia sin crear movimientos.'}
          </p>
        )}
    </>
  );
}
