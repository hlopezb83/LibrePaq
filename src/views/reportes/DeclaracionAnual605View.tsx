import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Save } from 'lucide-react';
import {
  AlertBanner, Button, EmptyState, FormField, Input, PageHeader,
  SectionCard, Select, StatusBadge, TableShell
} from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useSueldos605ManualInputs } from '../../lib/regime-605-mode';
import {
  computeSueldos605AnnualSummary,
  TUITION_LEVEL_CAPS_MXN,
  type TuitionLevelD10
} from '../../shared/engine/sueldos-605.engine';
import { exportDeclaracionAnual605Excel } from './declaracionAnual605Excel';

export function DeclaracionAnual605View() {
  const { activeCompany, activeCompanyId } = useCompany();
  const toast = useToast();
  const ejercicio = activeCompany?.currentYear ?? new Date().getFullYear();
  const { inputs, updateInputs, isSaving } = useSueldos605ManualInputs(activeCompanyId, ejercicio);

  const [hipotecarios, setHipotecarios] = useState(String(inputs.interesesHipotecariosD05 || 0));
  const [intBancarios, setIntBancarios] = useState(String(inputs.interesesBancarios614 || 0));
  const [isrBancos, setIsrBancos] = useState(String(inputs.isrRetenidoBancos614 || 0));
  const [nivelD10, setNivelD10] = useState<TuitionLevelD10>(inputs.nivelColegiaturaD10);

  useEffect(() => {
    setHipotecarios(String(inputs.interesesHipotecariosD05 || 0));
    setIntBancarios(String(inputs.interesesBancarios614 || 0));
    setIsrBancos(String(inputs.isrRetenidoBancos614 || 0));
    setNivelD10(inputs.nivelColegiaturaD10);
  }, [inputs]);

  const { data: cfdis = [] } = useQuery({
    queryKey: ['cfdis', activeCompanyId],
    queryFn: () => apiClient.getCfdis(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const summary = useMemo(
    () => computeSueldos605AnnualSummary({ cfdis, ejercicio, manualInputs: inputs }),
    [cfdis, ejercicio, inputs]
  );

  const handleSaveManual = async () => {
    try {
      await updateInputs({
        interesesHipotecariosD05: Math.max(0, Number.parseFloat(hipotecarios) || 0),
        interesesBancarios614: Math.max(0, Number.parseFloat(intBancarios) || 0),
        isrRetenidoBancos614: Math.max(0, Number.parseFloat(isrBancos) || 0),
        nivelColegiaturaD10: nivelD10
      });
      toast.success('Datos guardados', `Papel de trabajo ${ejercicio} recalculado.`);
    } catch (err) {
      toast.error('No se pudieron guardar los datos', toFriendlyErrorMessage(err, 'Intenta de nuevo en unos momentos.'));
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        icon={<FileSpreadsheet className="w-5 h-5" aria-hidden="true" />}
        title={`Declaración Anual ${ejercicio} — Sueldos y Salarios`}
        subtitle="Papel de trabajo espejo del portal SAT (Art. 151 y Art. 152 LISR) alimentado directo de tus XML."
        titleBadge={<StatusBadge tone="emerald">Régimen 605</StatusBadge>}
        actions={
          <Button
            variant="primary"
            onClick={() => void exportDeclaracionAnual605Excel(activeCompany, summary)}
            leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
          >
            Exportar Excel (.xlsx)
          </Button>
        }
      />

      {summary.alerts.map((al) => (
        <AlertBanner key={al.id} tone={al.tone === 'danger' ? 'danger' : 'warning'} title={al.title}>
          {al.detail}
        </AlertBanner>
      ))}

      <SectionCard
        title="1. Determinación Anual de ISR (Art. 152 LISR)"
        badge={
          <StatusBadge tone={summary.resultadoTipo === 'ISR_A_CARGO' ? 'amber' : 'emerald'}>
            {summary.resultadoTipo === 'SALDO_A_FAVOR'
              ? `Saldo a Favor: ${formatCurrency(summary.saldoFinal)}`
              : summary.resultadoTipo === 'ISR_A_CARGO'
              ? `ISR a Cargo: ${formatCurrency(Math.abs(summary.saldoFinal))}`
              : 'ISR en Cero'}
          </StatusBadge>
        }
      >
        <div className="divide-y divide-slate-100 text-xs">
          <div className="py-2 flex justify-between"><span>Ingresos por Nómina Gravados ({summary.recibosCount} recibos)</span><span className="font-mono font-semibold">{formatCurrency(summary.totalGravado)}</span></div>
          <div className="py-2 flex justify-between text-slate-600"><span>Ingresos Exentos de Nómina (informativo)</span><span className="font-mono">{formatCurrency(summary.totalExento)}</span></div>
          <div className="py-2 flex justify-between"><span>(+) Intereses Reales Bancarios (614)</span><span className="font-mono">{formatCurrency(summary.interesesBancarios614)}</span></div>
          <div className="py-2 flex justify-between font-bold bg-slate-50 px-2 rounded"><span>Total Ingresos Acumulables</span><span className="font-mono">{formatCurrency(summary.ingresosAcumulables)}</span></div>
          <div className="py-2 flex justify-between text-emerald-800"><span>(-) Deducciones Personales Aplicadas (Tope Art. 151: {formatCurrency(summary.topeGlobalArt151)})</span><span className="font-mono">-{formatCurrency(summary.totalDeduccionesAplicadas)}</span></div>
          <div className="py-2 flex justify-between font-bold"><span>(=) Base Gravable Anual</span><span className="font-mono">{formatCurrency(summary.baseGravable)}</span></div>
          <div className="py-2 flex justify-between"><span>ISR Causado (Tarifa Art. 152 · tasa efectiva {summary.effectiveRatePct}%)</span><span className="font-mono font-semibold">{formatCurrency(summary.isrCausado)}</span></div>
          <div className="py-2 flex justify-between text-blue-800"><span>(-) ISR Retenido por Patrones y Bancos</span><span className="font-mono">-{formatCurrency(summary.totalIsrRetenido)}</span></div>
          <div className="py-2.5 flex justify-between font-bold text-sm bg-emerald-50/70 px-2 rounded">
            <span>{summary.resultadoTipo === 'SALDO_A_FAVOR' ? 'Saldo a Favor Estimado' : 'ISR a Cargo Estimado'}</span>
            <span className="font-mono">{formatCurrency(Math.abs(summary.saldoFinal))}</span>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="2. Datos Complementarios de Constancias (Opcional)" subtitle="Captura datos que no siempre llegan como CFDI 4.0 estándar (constancias bancarias y nivel escolar).">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <FormField label="Intereses Hipotecarios Reales (D05)" htmlFor="d05-hipotecarios">
            <Input id="d05-hipotecarios" value={hipotecarios} onChange={(e) => setHipotecarios(e.target.value)} inputMode="decimal" />
          </FormField>
          <FormField label="Intereses Reales Bancarios (614)" htmlFor="d614-intereses">
            <Input id="d614-intereses" value={intBancarios} onChange={(e) => setIntBancarios(e.target.value)} inputMode="decimal" />
          </FormField>
          <FormField label="ISR Retenido por Bancos (614)" htmlFor="d614-isr">
            <Input id="d614-isr" value={isrBancos} onChange={(e) => setIsrBancos(e.target.value)} inputMode="decimal" />
          </FormField>
          <FormField label="Nivel Colegiaturas (D10)" htmlFor="d10-nivel">
            <Select id="d10-nivel" value={nivelD10} onChange={(e) => setNivelD10(e.target.value as TuitionLevelD10)}>
              {Object.entries(TUITION_LEVEL_CAPS_MXN).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </Select>
          </FormField>
        </div>
        <div className="mt-3 flex justify-end">
          <Button
            variant="secondary"
            size="sm"
            loading={isSaving}
            disabled={isSaving}
            onClick={() => void handleSaveManual()}
            leftIcon={<Save className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {isSaving ? 'Guardando...' : 'Guardar y recalcular'}
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="3. Deducciones Personales Detectadas (D01–D10)" subtitle={`UMA anual ${ejercicio}: ${formatCurrency(summary.umaAnual)} · Tope global 5 UMAs / 15%: ${formatCurrency(summary.topeGlobalArt151)}`}>
        {summary.deductionRows.length === 0 ? (
          <EmptyState
            icon={<FileSpreadsheet className="w-5 h-5" aria-hidden="true" />}
            tone="slate"
            title="Sin deducciones personales"
            description={`No hay facturas con Uso CFDI D01–D10 en ${ejercicio}.`}
          />
        ) : (
          <TableShell caption="Deducciones personales Art. 151 LISR" stickyHeader tableClassName="text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-3 py-2">Uso CFDI</th>
                <th className="text-right px-3 py-2">Facturado</th>
                <th className="text-right px-3 py-2">Notas Créd.</th>
                <th className="text-right px-3 py-2">Efectivo (No ded.)</th>
                <th className="text-right px-3 py-2">Aplicado</th>
                <th className="text-left px-3 py-2">Estatus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summary.deductionRows.map((d) => (
                <tr key={d.code}>
                  <td className="px-3 py-2 font-medium">{d.code} — {d.label}</td>
                  <td className="px-3 py-2 text-right font-mono">{formatCurrency(d.grossAmount)}</td>
                  <td className="px-3 py-2 text-right font-mono text-amber-700">{formatCurrency(d.creditNotesAmount)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-red-700">{formatCurrency(d.rejectedCashAmount)}</td>
                  <td className="px-3 py-2 text-right font-mono font-bold text-emerald-800">{formatCurrency(d.appliedAmount)}</td>
                  <td className="px-3 py-2 text-slate-600">{d.capNote || 'Deducible'}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </SectionCard>
    </div>
  );
}
