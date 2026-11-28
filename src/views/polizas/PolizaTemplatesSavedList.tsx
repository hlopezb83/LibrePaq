import { useEffect, useRef, useState } from 'react';
import { BookmarkCheck, Pencil, Play, Trash2 } from 'lucide-react';
import { Button, EmptyState, IconButton, InlineConfirm, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { PolizaTemplate } from '../../shared/types';

interface PolizaTemplatesSavedListProps {
  templates: PolizaTemplate[];
  isWriteBlocked: boolean;
  deletingId?: string | null;
  onUse: (tpl: PolizaTemplate) => void;
  onEdit: (tpl: PolizaTemplate) => void;
  onDelete: (id: string) => void;
}

export function PolizaTemplatesSavedList({
  templates,
  isWriteBlocked,
  deletingId = null,
  onUse,
  onEdit,
  onDelete
}: PolizaTemplatesSavedListProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const wasDeletingRef = useRef<string | null>(null);

  useEffect(() => {
    if (wasDeletingRef.current && !deletingId) {
      setConfirmDeleteId(null);
    }
    wasDeletingRef.current = deletingId ?? null;
  }, [deletingId]);

  if (templates.length === 0) {
    return (
      <EmptyState
        variant="dashed"
        tone="slate"
        icon={<BookmarkCheck className="w-5 h-5" aria-hidden="true" />}
        title="Sin pre-pólizas guardadas"
        description="Crea una plantilla arriba o usa «Guardar como plantilla» dentro del editor de pólizas."
      />
    );
  }

  return (
    <div className="space-y-2">
      {templates.map((tpl) => {
        const sumCargo = tpl.movementsJson.reduce((s, m) => s + Number(m.cargoFixed || 0), 0);
        const sumCargoPct = tpl.movementsJson.reduce((s, m) => s + Number(m.cargoPct || 0), 0);
        const isConfirming = confirmDeleteId === tpl.id;
        return (
          <div key={tpl.id} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-900">{tpl.name}</span>
                <StatusBadge tone="blue" shape="tag">{tpl.tipo}</StatusBadge>
                <span className="font-mono tabular-nums text-[11px] text-slate-600">
                  {tpl.movementsJson.length} partidas
                  {sumCargo > 0 ? ` · ${formatCurrency(sumCargo)}` : ''}
                  {sumCargoPct > 0 ? ` · ${sumCargoPct}%` : ''}
                </span>
              </div>
              {tpl.conceptoDefault && (
                <p title={tpl.conceptoDefault} className="text-[11px] text-slate-600 truncate">
                  {tpl.conceptoDefault}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {!isWriteBlocked && (
                isConfirming ? (
                  <InlineConfirm
                    message="¿Eliminar?"
                    confirmLabel="Eliminar"
                    ariaLabel={`Confirmar eliminación de pre-póliza ${tpl.name}`}
                    busy={deletingId === tpl.id}
                    onCancel={() => {
                      if (!deletingId) setConfirmDeleteId(null);
                    }}
                    onConfirm={() => {
                      onDelete(tpl.id);
                    }}
                  />
                ) : (
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={<Play className="w-3 h-3" aria-hidden="true" />}
                      onClick={() => onUse(tpl)}
                    >
                      Usar
                    </Button>
                    <IconButton
                      size="sm"
                      variant="ghost"
                      ariaLabel={`Editar ${tpl.name}`}
                      title={`Editar pre-póliza "${tpl.name}"`}
                      onClick={() => onEdit(tpl)}
                      icon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                    />
                    <IconButton
                      size="sm"
                      variant="ghost"
                      ariaLabel={`Eliminar ${tpl.name}`}
                      title={`Eliminar pre-póliza "${tpl.name}"`}
                      onClick={() => setConfirmDeleteId(tpl.id)}
                      className="text-red-700 hover:bg-red-50"
                      icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                    />
                  </>
                )
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
