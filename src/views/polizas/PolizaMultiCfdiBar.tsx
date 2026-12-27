import { useState } from 'react';
import { FileCode2, Plus, Sparkles, X } from 'lucide-react';
import { Button, IconButton, Input, Select } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { CfdiDocument } from '../../shared/types';
import { isValidSatUuid } from './polizaDirtyCheck';
import { c120 } from '../../components/ui/cls';

interface PolizaMultiCfdiBarProps {
  editingPolizaId: string | null;
  cfdiUuids: string[];
  pendingCfdis: CfdiDocument[];
  allCfdis?: CfdiDocument[];
  onSelectPrimaryCfdi: (uuid: string) => void;
  onAddCfdiUuid: (uuid: string) => void;
  onRemoveCfdiUuid: (uuid: string) => void;
}

export function PolizaMultiCfdiBar({
  editingPolizaId,
  cfdiUuids,
  pendingCfdis,
  allCfdis = [],
  onSelectPrimaryCfdi,
  onAddCfdiUuid,
  onRemoveCfdiUuid
}: PolizaMultiCfdiBarProps) {
  const [selectedAddUuid, setSelectedAddUuid] = useState('');
  const [manualUuidInput, setManualUuidInput] = useState('');

  const trimmedManualUuid = manualUuidInput.trim().toUpperCase();
  const hasManualInput = trimmedManualUuid.length > 0;
  const isExternalRef = /^(?:EXT|NOCFDI)-[A-Z0-9_-]{1,32}$/.test(trimmedManualUuid);
  const isManualUuidInvalid =
    hasManualInput && !isValidSatUuid(trimmedManualUuid) && !isExternalRef;

  const handleLinkManualUuid = () => {
    if (!hasManualInput || isManualUuidInvalid) return;
    onAddCfdiUuid(trimmedManualUuid);
    setManualUuidInput('');
  };

  const availableToLink = pendingCfdis.filter((c) => !cfdiUuids.includes(c.uuid.toUpperCase()));
  const cfdiLookup = new Map(
    [...allCfdis, ...pendingCfdis].map((c) => [c.uuid.toUpperCase(), c])
  );

  const linked = cfdiLookup.get(cfdiUuids[0]?.toUpperCase() ?? '');
  const controls = (
    <div className="p-3 sm:p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2.5 w-full max-w-full min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-center gap-2 text-xs text-blue-950 min-w-0">
          <Sparkles className={c120} aria-hidden="true" />
          <div className="min-w-0">
            <span className="font-bold block">
              Comprobantes CFDI 4.0 Asociados ({cfdiUuids.length})
            </span>
            <span className="text-[11px] text-blue-800 block">
              {editingPolizaId
                ? 'Agrega o quita múltiples UUIDs en cabecera o por partida individual.'
                : 'Selecciona un CFDI para autocompletar o vincula múltiples UUIDs a esta póliza.'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto max-w-full min-w-0">
          {availableToLink.length > 0 ? (
            <Select
              size="sm"
              containerClassName="w-full sm:w-auto max-w-full sm:max-w-xs min-w-0"
              aria-label="Seleccionar CFDI para asociar a la póliza"
              value={selectedAddUuid}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                if (!editingPolizaId && cfdiUuids.length === 0) {
                  onSelectPrimaryCfdi(val);
                } else {
                  onAddCfdiUuid(val);
                }
                setSelectedAddUuid('');
              }}
              className="rounded-xl! border-blue-300! font-mono text-slate-800"
            >
              <option value="">
                {cfdiUuids.length === 0 && !editingPolizaId
                  ? '-- Autocompletar / Asociar CFDI --'
                  : '+ Asociar otro CFDI del ADD...'}
              </option>
              {availableToLink.map((c) => (
                <option key={c.id} value={c.uuid}>
                  [{c.direction}] {c.serie}-{c.folio} ({formatCurrency(c.total)}) -{' '}
                  {c.direction === 'EMITIDO' ? c.receptorNombre : c.emisorNombre}
                </option>
              ))}
            </Select>
          ) : (
            <span className="text-[11px] text-blue-900/80 bg-white/80 border border-blue-200 rounded-xl px-2.5 py-1.5 max-w-full">
              Sin CFDIs pendientes en ADD (puedes pegar un UUID manual)
            </span>
          )}

          <div className="flex flex-col items-start gap-1 w-full sm:w-auto max-w-full min-w-0">
            <div className="inline-flex flex-wrap items-center gap-1 w-full sm:w-auto max-w-full min-w-0">
              <Input
                size="sm"
                type="text"
                name="manualUuid"
                autoComplete="off"
                spellCheck={false}
                value={manualUuidInput}
                onChange={(e) => setManualUuidInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleLinkManualUuid();
                  }
                }}
                placeholder="UUID SAT o folio EXT-/NOCFDI-…"
                aria-label="Pegar UUID CFDI manual"
                aria-invalid={isManualUuidInvalid}
                aria-describedby={isManualUuidInvalid ? 'manual-uuid-error' : undefined}
                className={`flex-1 sm:flex-initial w-full sm:w-48 min-w-0 max-w-full rounded-xl! text-[11px] font-mono text-slate-800 uppercase ${
                  isManualUuidInvalid
                    ? 'border-red-500! ring-1 ring-red-500/30'
                    : 'border-blue-300!'
                }`}
              />
              <Button
                variant="primary"
                size="sm"
                disabled={!hasManualInput || isManualUuidInvalid}
                title={
                  isManualUuidInvalid
                    ? 'Ingresa un UUID de 36 caracteres o folio EXT-/NOCFDI-'
                    : 'Vincular UUID a la póliza'
                }
                onClick={handleLinkManualUuid}
                leftIcon={<Plus className="w-3 h-3" aria-hidden="true" />}
              >
                Vincular
              </Button>
            </div>
            {isManualUuidInvalid && (
              <span id="manual-uuid-error" role="alert" className="text-[11px] font-semibold text-red-700">
                Formato inválido (UUID de 36 caracteres o EXT- / NOCFDI-)
              </span>
            )}
          </div>
        </div>
      </div>

      {cfdiUuids.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-blue-200/70">
          {cfdiUuids.map((u) => {
            const match = cfdiLookup.get(u.toUpperCase());
            return (
              <span
                key={u}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-blue-300 text-[11px] font-mono text-slate-800 shadow-2xs"
              >
                <FileCode2 className="w-3 h-3 text-blue-700 shrink-0" aria-hidden="true" />
                <span title={u}>
                  {match ? `${match.serie}-${match.folio} (${formatCurrency(match.total)}) · ` : ''}
                  {u.slice(0, 12)}...
                </span>
                <IconButton
                  size="sm"
                  variant="ghost"
                  onClick={() => onRemoveCfdiUuid(u)}
                  ariaLabel={`Desvincular UUID ${u}`}
                  className="min-w-[24px]! min-h-[24px]! w-6! h-6! text-slate-600 hover:text-red-700 hover:bg-red-50"
                  icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
                />
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
  if (!editingPolizaId || !cfdiUuids.length) return controls;
  return <details className="min-w-0 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-950">
    <summary className="cursor-pointer wrap-anywhere">
      <strong>Administrar CFDI ({cfdiUuids.length})</strong> · {linked ?
        [[linked.serie, linked.folio].filter(Boolean).join('-') || linked.uuid,
          linked.direction === 'RECIBIDO' ? linked.emisorNombre : linked.receptorNombre,
          linked.total.toFixed(2) + ' ' + linked.moneda].join(' · ') : cfdiUuids[0]}
    </summary>
    {controls}
  </details>;
}
