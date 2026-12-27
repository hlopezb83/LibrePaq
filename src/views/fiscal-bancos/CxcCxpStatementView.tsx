import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight, FileSpreadsheet, Landmark, Printer } from 'lucide-react';
import { Button, IconButton, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { CxcCxpBankMatchInfo, CxcCxpPartyStatementGroup } from '../../shared/engine/cxc-cxp-helpers';
import type { AgingMode } from './CxcCxpHeaderBuckets';
import { c14, c170, c22, c251, c4, c70, c76, c93 } from '../../components/ui/cls';

interface CxcCxpStatementViewProps {
  mode: AgingMode;
  groups: readonly CxcCxpPartyStatementGroup[];
  bankMatchesByCfdiId: ReadonlyMap<string, CxcCxpBankMatchInfo[]>;
  isExportingXlsx?: boolean;
  onExportPartyXlsx: (group: CxcCxpPartyStatementGroup) => void;
  onPrintPartyPdf: (group: CxcCxpPartyStatementGroup) => void;
}

export function CxcCxpStatementView({
  mode,
  groups,
  bankMatchesByCfdiId,
  isExportingXlsx = false,
  onExportPartyXlsx,
  onPrintPartyPdf
}: CxcCxpStatementViewProps) {
  const [expandedRfcs, setExpandedRfcs] = useState<Set<string>>(new Set());

  const toggleRfc = (partyKey: string) => {
    setExpandedRfcs((prev) => {
      const next = new Set(prev);
      if (next.has(partyKey)) next.delete(partyKey);
      else next.add(partyKey);
      return next;
    });
  };

  return (
    <TableShell
      caption={`Estado de cuenta agrupado por ${mode === 'CXC' ? 'cliente' : 'proveedor'}`}
      stickyHeader
      className="max-h-[480px] overflow-y-auto"
    >
      <thead className="sticky top-0 z-10">
        <tr className={c14}>
          <th scope="col" className="py-2.5 px-3 w-10"><span className="visually-hidden">Expandir</span></th>
          <th scope="col" className="py-2.5 px-3">{mode === 'CXC' ? 'Cliente' : 'Proveedor'}</th>
          <th scope="col" className="py-2.5 px-3 text-center">Docs</th>
          <th scope="col" className={c70}>Total Facturado</th>
          <th scope="col" className={c70}>Pagado REP</th>
          <th scope="col" className={c70}>Saldo Insoluto</th>
          <th scope="col" className="py-2.5 px-3 text-center">Banco sin REP</th>
          <th scope="col" className={c70}>Estado de Cuenta</th>
        </tr>
      </thead>
      <tbody className={c76}>
        {groups.map((g) => {
          const partyKey = `${g.rfc}::${g.nombre}`;
          const isExpanded = expandedRfcs.has(partyKey);
          const bankAlerts = g.documents.reduce(
            (acc, d) => acc + (bankMatchesByCfdiId.get(d.cfdiId)?.length ?? 0),
            0
          );
          return (
            <Fragment key={partyKey}>
              <tr
                aria-label={`${g.nombre}, RFC ${g.rfc}, saldo insoluto ${formatCurrency(g.saldoInsolutoMxn)}`}
                className="erp-virtual-row hover:bg-slate-50/80"
              >
                <td className="py-2.5 px-3">
                  <IconButton
                    size="sm"
                    variant="ghost"
                    onClick={() => toggleRfc(partyKey)}
                    aria-expanded={isExpanded}
                    ariaLabel={`${isExpanded ? 'Ocultar' : 'Ver'} documentos de ${g.nombre}`}
                    icon={
                      isExpanded
                        ? <ChevronDown className="w-4 h-4" aria-hidden="true" />
                        : <ChevronRight className="w-4 h-4" aria-hidden="true" />
                    }
                  />
                </td>
                <th scope="row" className="py-2.5 px-3 text-left font-normal">
                  <div className={c22}>{g.nombre}</div>
                  <div className={c170}>{g.rfc} · Máx. {g.maxDaysPast} días</div>
                </th>
                <td className="py-2.5 px-3 text-center font-mono tabular-nums font-semibold">{g.docCount}</td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatCurrency(g.totalOriginalMxn)}</td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-800">{formatCurrency(g.totalPagadoMxn)}</td>
                <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900">{formatCurrency(g.saldoInsolutoMxn)}</td>
                <td className="py-2.5 px-3 text-center">
                  {bankAlerts > 0 ? (
                    <StatusBadge tone="amber" icon={<Landmark className="w-3 h-3" aria-hidden="true" />}>
                      Posible pago en banco sin REP ({bankAlerts})
                    </StatusBadge>
                  ) : (
                    <span className="text-slate-600">—</span>
                  )}
                </td>
                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                  <div className={c93}>
                    <Button
                      size="sm"
                      variant="export-outline"
                      loading={isExportingXlsx}
                      disabled={isExportingXlsx}
                      aria-label={`Exportar Excel de ${g.nombre}`}
                      onClick={() => onExportPartyXlsx(g)}
                      leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      {isExportingXlsx ? 'Exportando...' : 'Excel'}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`Imprimir PDF de ${g.nombre}`}
                      onClick={() => onPrintPartyPdf(g)}
                      leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      PDF
                    </Button>
                  </div>
                </td>
              </tr>
              {isExpanded && (
                <tr className="bg-slate-50/90">
                  <td colSpan={8} className="px-6 py-3 border-t border-slate-200">
                    <div className="space-y-1.5">
                      {g.documents.map((doc) => {
                        const bMatches = bankMatchesByCfdiId.get(doc.cfdiId) ?? [];
                        return (
                          <div key={doc.cfdiId} className="p-2.5 rounded-xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-slate-900 mr-2">{doc.serieFolio}</span>
                              <span className="text-slate-600 tabular-nums mr-2">{formatShortDate(doc.fecha)} ({doc.daysPast}d)</span>
                              <span className={c251}>{doc.uuid}</span>
                            </div>
                            <div className={c4}>
                              {bMatches.length > 0 && (
                                <span
                                  title={bMatches.map((m) => `${m.fecha} ${m.referencia} (${formatCurrency(m.amount)} ${m.currency}): ${m.descripcion}`).join(' | ')}
                                >
                                  <StatusBadge tone="amber">
                                    Posible pago en banco sin REP: {bMatches[0]!.fecha} · {formatCurrency(bMatches[0]!.amount)} {bMatches[0]!.currency}
                                  </StatusBadge>
                                </span>
                              )}
                              <span className="font-mono font-bold text-slate-900 tabular-nums">
                                Insoluto: {formatCurrency(doc.saldoInsolutoMxn)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </TableShell>
  );
}
