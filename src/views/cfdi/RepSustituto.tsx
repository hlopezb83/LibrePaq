import { StatusBadge } from '../../components/ui';
import { folioSustituto, getCfdiContabilizarDisabledReason } from '../../lib/services/cfdi-display.helpers';
import type { CfdiDocument } from '../../shared/types';
import { EnlacePolizaCfdi } from './EnlacePolizaCfdi';

interface Props {
  row: CfdiDocument;
  detail?: boolean;
  bankReview?: boolean;
  onOpen?: () => void;
}

export function RepSustituto({ row, detail, bankReview, onOpen }: Props) {
  const rep = row.repSustituto;
  if (!rep) return null;
  if (!rep.uuid) return detail
    ? <p role="status" className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950 print:hidden">
        {getCfdiContabilizarDisabledReason(row, {})}
      </p>
    : <StatusBadge tone="amber">Varios REP por revisar</StatusBadge>;
  const folio = folioSustituto(rep);
  const linkText = rep.polizaFolio
    ? `Abrir ${rep.folio.trim() || 'sustituto'} · ${rep.polizaFolio}`
    : rep.folio.trim() ? `Abrir póliza de ${folio}` : 'Abrir póliza del sustituto';
  return <div className={detail
    ? 'mb-3 space-y-1 rounded-lg bg-blue-50 p-3 text-sm text-blue-950 print:hidden'
    : 'flex flex-col items-start gap-1 text-xs'}>
    {detail ? <>
      <p>{getCfdiContabilizarDisabledReason(row, {})}</p>
      <p className="break-all font-mono text-xs">UUID del sustituto · {rep.uuid}</p>
    </> : <span title={rep.uuid}>
      <StatusBadge tone="blue" className="max-w-48 whitespace-normal break-all">Sustituto {folio}</StatusBadge>
    </span>}
    {rep.polizaId && rep.polizaId !== row.polizaId && !bankReview && (
      <EnlacePolizaCfdi row={{ companyId: row.companyId, polizaId: rep.polizaId }}
        label={linkText} onOpen={onOpen} />
    )}
    {!rep.polizaId && <span className="text-xs text-blue-900">Sustituto sin póliza</span>}
    {detail && row.polizaId && !rep.polizaId && !bankReview && <>
      <p>{row.statusSat === 'CANCELADO'
        ? 'Abre la póliza y elige Editar para revisar las partidas y preparar el cambio de REP.'
        : 'Puedes revisar las partidas. El cambio de REP se habilita al confirmar la baja del original.'}</p>
      <EnlacePolizaCfdi row={row} label={'Revisar ' + (row.polizaFolio || 'póliza original')} onOpen={onOpen} />
    </>}
  </div>;
}
