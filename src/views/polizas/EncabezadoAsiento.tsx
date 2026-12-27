import { Lock } from 'lucide-react';
import { AlertBanner, Button, FormField, Input, Select } from '../../components/ui';
import type { PolizaType } from '../../shared/types';
import { PolizaMultiCfdiBar } from './PolizaMultiCfdiBar';
import type { useEncabezadoEditor } from './PolizaEditorHeader';
import { PlantillasRapidas } from './PlantillasRapidas';
import { c0 } from '../../components/ui/cls';

export function EncabezadoAsiento(estado: ReturnType<typeof useEncabezadoEditor>) {
  const {
    editingPolizaId, currentYear, currentPeriod, isPeriodLocked, tipo, setTipo, fecha,
    setFecha, concepto, setConcepto, conceptoInputRef, onConceptoEnter, cfdiUuids,
    pendingCfdis, allCfdis, handleSelectCfdiForForm, handleAddCfdiUuid, handleRemoveCfdiUuid,
    formError, isDateDifferentPeriod, onUseActivePeriodDate, fechaInputRef, focusConcepto
  } = estado;

  return (
    <>
      {isDateDifferentPeriod && (
        <AlertBanner
          tone="warning"
          title="Aviso de Periodo Fiscal:"
          action={
            onUseActivePeriodDate ? (
              <Button variant="secondary" size="sm" disabled={isPeriodLocked} onClick={onUseActivePeriodDate}>
                Usar fecha del periodo activo
              </Button>
            ) : undefined
          }
        >
          La fecha (<strong>{fecha}</strong>) pertenece al periodo P{fecha.slice(5, 7)}/{fecha.slice(0, 4)}, distinto al activo (<strong>P{String(currentPeriod).padStart(2, '0')}/{currentYear}</strong>).
        </AlertBanner>
      )}

      {isPeriodLocked && (
        <AlertBanner
          tone="danger"
          icon={<Lock className="w-4 h-4" aria-hidden="true" />}
          title="Periodo Bloqueado:"
        >
          No es posible guardar cambios en este periodo fiscal porque ha sido cerrado ante el SAT.
        </AlertBanner>
      )}

      {formError && (
        <AlertBanner tone="danger">
          {formError}
        </AlertBanner>
      )}

      <PlantillasRapidas estado={estado} />

      <PolizaMultiCfdiBar
        editingPolizaId={editingPolizaId}
        cfdiUuids={cfdiUuids}
        pendingCfdis={pendingCfdis}
        allCfdis={allCfdis}
        onSelectPrimaryCfdi={handleSelectCfdiForForm}
        onAddCfdiUuid={handleAddCfdiUuid}
        onRemoveCfdiUuid={handleRemoveCfdiUuid}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full min-w-0">
        <FormField label="Tipo de Póliza" htmlFor="pol-tipo" required className="min-w-0">
          <Select
            id="pol-tipo"
            form="poliza-form"
            disabled={isPeriodLocked}
            value={tipo}
            onChange={(e) => setTipo(e.target.value as PolizaType)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                fechaInputRef.current?.focus();
              }
            }}
            className="font-semibold"
          >
            <option value="INGRESO">INGRESO</option>
            <option value="EGRESO">EGRESO</option>
            <option value="DIARIO">DIARIO</option>
            <option value="ORDEN">ORDEN</option>
          </Select>
        </FormField>

        <FormField label="Fecha Contable" htmlFor="pol-fecha" required className="min-w-0">
          <Input
            ref={fechaInputRef}
            id="pol-fecha"
            form="poliza-form"
            type="date"
            required
            disabled={isPeriodLocked}
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                focusConcepto();
              }
            }}
            className={c0}
          />
        </FormField>

        <FormField label="Concepto General de la Póliza" htmlFor="pol-concepto" required className="min-w-0">
          <Input
            ref={conceptoInputRef}
            id="pol-concepto"
            form="poliza-form"
            type="text"
            autoFocus
            required
            disabled={isPeriodLocked}
            value={concepto}
            onChange={(e) => setConcepto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onConceptoEnter();
              }
            }}
            placeholder="Ej. Provisión de servicios profesionales del mes"
          />
        </FormField>
      </div>
    </>
  );
}
