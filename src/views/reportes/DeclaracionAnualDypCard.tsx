import { useMemo, useState } from 'react';
import { Check, Copy, Landmark } from 'lucide-react';
import { Button, CopyableChip, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import {
  buildAnnualSatDypCasillas,
  formatAnnualSatDypWorkpaperText
} from '../../shared/engine/annual-tax-dyp';
import type { AnnualTaxSummaryResponse } from '../../shared/types/annual-tax.types';

interface DeclaracionAnualDypCardProps {
  summary: AnnualTaxSummaryResponse;
}

export function DeclaracionAnualDypCard({ summary }: DeclaracionAnualDypCardProps) {
  const [copiedAll, setCopiedAll] = useState(false);
  const casillas = useMemo(() => buildAnnualSatDypCasillas(summary), [summary]);

  const handleCopyAll = async () => {
    try {
      await navigator.clipboard.writeText(formatAnnualSatDypWorkpaperText(summary));
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    } catch {
      setCopiedAll(false);
    }
  };

  return (
    <SectionCard
      as="section"
      icon={<Landmark className="w-5 h-5" aria-hidden="true" />}
      iconTone="emerald"
      title="Guía de Captura Portal SAT — Declaración Anual (Art. 20 CFF)"
      subtitle="Importes redondeados a pesos enteros conforme al Art. 20 del CFF listos para capturar en DyP SAT"
      actions={
        <div className="flex items-center gap-2 no-print">
          <StatusBadge tone="emerald">Art. 20 CFF</StatusBadge>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleCopyAll()}
            leftIcon={copiedAll ? <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {copiedAll ? 'Guía copiada' : 'Copiar Guía DyP Anual'}
          </Button>
          <span className="sr-only" aria-live="polite">
            {copiedAll ? 'Guía de captura anual DyP copiada al portapapeles' : ''}
          </span>
        </div>
      }
    >
      <div className="divide-y divide-slate-100">
        {casillas.map((row) => (
          <div
            key={row.id}
            className={`py-2.5 flex flex-wrap items-center justify-between gap-2 ${
              row.highlight ? 'bg-emerald-50/60 px-3 -mx-3 rounded-lg' : ''
            }`}
          >
            <div className="min-w-0">
              <p className={`text-sm ${row.highlight ? 'font-bold text-slate-900' : 'font-medium text-slate-700'}`}>
                {row.label}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-slate-600">
                Papel exacto: {formatCurrency(row.exactValue)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-base font-mono font-bold tabular-nums text-slate-900">
                ${row.satValue.toLocaleString('es-MX')}
              </span>
              <CopyableChip
                value={String(row.satValue)}
                label={String(row.satValue)}
                ariaLabel={`Copiar ${row.label}`}
                size="sm"
              />
            </div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}
