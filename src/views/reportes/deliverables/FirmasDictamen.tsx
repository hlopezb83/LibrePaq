import { ImagePlus, Trash2 } from 'lucide-react';
import { AlertBanner, Button, FormField, getButtonClasses, InlineConfirm, Textarea } from '../../../components/ui';
import type { useConfiguracionDictamen } from './DeliverableConfigTab';

type Estado = ReturnType<typeof useConfiguracionDictamen>;

type Props = {
  estado: Estado;
};

export function FirmasDictamen({
  estado
}: Props) {
  const {
    logoDataUrl, setLogoDataUrl, accountantNotes, setAccountantNotes, isReadOnly,
    notesPeriodSuffix, logoError, confirmRemoveLogo, setConfirmRemoveLogo,
    handleLogoFileChange
  } = estado;
  return (
    <div className="border-t border-slate-200 pt-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-bold text-slate-900">Logotipo del Despacho (Opcional)</div>
          <p className="text-[11px] text-slate-600">Se muestra en los encabezados impresos y PDF (máx. 500 KB).</p>
        </div>
        {!isReadOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="deliv-logo-upload"
              className={getButtonClasses(
                'secondary',
                'sm',
                'bg-slate-50! hover:bg-slate-100! focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-600'
              )}
            >
              <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Subir Imagen</span>
              <input id="deliv-logo-upload" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={handleLogoFileChange} className="sr-only" />
            </label>
            {logoDataUrl && (
              confirmRemoveLogo ? (
                <InlineConfirm
                  tone="danger"
                  message="¿Quitar logotipo?"
                  confirmLabel="Sí, quitar"
                  cancelLabel="Cancelar"
                  ariaLabel="Confirmar eliminación de logotipo"
                  onConfirm={() => {
                    setLogoDataUrl('');
                    setConfirmRemoveLogo(false);
                  }}
                  onCancel={() => setConfirmRemoveLogo(false)}
                />
              ) : (
                <Button
                  variant="danger-outline"
                  size="sm"
                  onClick={() => setConfirmRemoveLogo(true)}
                  leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Quitar
                </Button>
              )
            )}
          </div>
        )}
      </div>
      {logoError && (
        <AlertBanner tone="danger" liveMode="alert">
          {logoError}
        </AlertBanner>
      )}
      {logoDataUrl && (
        <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 inline-flex items-center gap-3">
          <img src={logoDataUrl} alt="Logotipo del despacho" width={160} height={48} className="max-h-12 w-auto object-contain rounded" />
          <span className="text-[11px] text-slate-600">Vista previa del membrete</span>
        </div>
      )}

      <FormField htmlFor="deliv-accountant-notes" label={`Notas Ejecutivas del Contador / Observaciones a Socios${notesPeriodSuffix}`}>
        <Textarea
          id="deliv-accountant-notes"
          rows={3}
          disabled={isReadOnly}
          value={accountantNotes}
          onChange={(e) => setAccountantNotes(e.target.value)}
          placeholder="Ej. Comentarios sobre flujo de efectivo, variaciones de márgenes, cumplimiento SAT Día 17 o recomendaciones fiscales..."
        />
      </FormField>
    </div>
  );
}
