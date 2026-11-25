import { BookmarkCheck, Pencil, Play, Trash2 } from 'lucide-react';
import { Button, EmptyState, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { PolizaTemplate } from '../../shared/types';

interface PolizaTemplatesSavedListProps {
  templates: PolizaTemplate[];
  isWriteBlocked: boolean;
  onUse: (tpl: PolizaTemplate) => void;
  onEdit: (tpl: PolizaTemplate) => void;
  onDelete: (id: string) => void;
}

export function PolizaTemplatesSavedList({
  templates,
  isWriteBlocked,
  onUse,
  onEdit,
  onDelete
}: PolizaTemplatesSavedListProps) {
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
        return (
          <div key={tpl.id} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900">{tpl.name}</span>
                <StatusBadge tone="blue" shape="tag">{tpl.tipo}</StatusBadge>
                <span className="font-mono text-[11px] text-slate-500">
                  {tpl.movementsJson.length} partidas
                  {sumCargo > 0 ? ` · ${formatCurrency(sumCargo)}` : ''}
                  {sumCargoPct > 0 ? ` · ${sumCargoPct}%` : ''}
                </span>
              </div>
              {tpl.conceptoDefault && <p className="text-[11px] text-slate-600 truncate">{tpl.conceptoDefault}</p>}
            </div>
            <div className="flex items-center gap-1.5">
              {!isWriteBlocked && (
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Play className="w-3 h-3" aria-hidden="true" />}
                    onClick={() => onUse(tpl)}
                  >
                    Usar
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`Editar ${tpl.name}`} onClick={() => onEdit(tpl)}>
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`Eliminar ${tpl.name}`} onClick={() => onDelete(tpl.id)}>
                    <Trash2 className="w-3.5 h-3.5 text-red-600" aria-hidden="true" />
                  </Button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
