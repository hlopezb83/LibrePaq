import { Eye, EyeOff, X } from 'lucide-react';
import { FormField, IconButton, Input } from '../../components/ui';
import type { useFormularioEfirma } from './AjustesEfirmaTab';
import { makeFielDropHandlers, getDropzoneClass } from './archivosEfirma';

type Estado = ReturnType<typeof useFormularioEfirma>;

type Props = {
  estado: Estado;
};

export function CargaCertificados({
  estado
}: Props) {
  const {
    fielPass, setFielPass, showFielPass, setShowFielPass, isReadOnly, dragTarget,
    setDragTarget, handleInvalidExt, dropzoneFields
  } = estado;
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {dropzoneFields.map((dz) => {
          const FieldIcon = dz.Icon;
          return (
            <div key={dz.ext} className="relative">
              <label
                htmlFor={dz.id}
                title={isReadOnly ? `Modo solo lectura: no puedes cargar archivos ${dz.ext}` : `Haz clic o arrastra tu archivo ${dz.ext}`}
                {...makeFielDropHandlers(dz.ext, Boolean(isReadOnly), dz.onSelect, handleInvalidExt, setDragTarget)}
                className={getDropzoneClass(Boolean(isReadOnly), Boolean(dz.file), dragTarget === dz.ext)}
              >
                <span className="text-xs font-bold text-slate-700 block mb-1">{dz.label}</span>
                <input
                  ref={dz.inputRef}
                  id={dz.id}
                  name={dz.name}
                  type="file"
                  accept={dz.ext}
                  aria-describedby={dz.hintId}
                  disabled={isReadOnly}
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    if (f && !f.name.toLowerCase().endsWith(dz.ext)) {
                      handleInvalidExt(dz.ext, f.name);
                      e.target.value = '';
                      return;
                    }
                    dz.onSelect(f);
                  }}
                  className="sr-only"
                />
                <FieldIcon className={`w-5 h-5 ${dz.iconClass}`} aria-hidden="true" />
                <span className="text-xs font-bold truncate max-w-full">{dz.fileNameLabel}</span>
                <span id={dz.hintId} className="text-[11px] text-slate-600">{dz.hintText}</span>
              </label>
              {dz.file && !isReadOnly && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  ariaLabel={`Quitar archivo ${dz.ext} seleccionado`}
                  title={`Quitar archivo ${dz.ext} seleccionado`}
                  onClick={dz.onClear}
                  className="absolute top-2 right-2 text-slate-600 hover:text-red-700 hover:bg-red-50"
                  icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
                />
              )}
            </div>
          );
        })}

        <FormField htmlFor="efirma-fiel-pass" label="Contraseña de la Clave Privada" required className="sm:col-span-2">
          <Input
            id="efirma-fiel-pass"
            name="fielPassword"
            type={showFielPass ? 'text' : 'password'}
            autoComplete="new-password"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby="efirma-pass-status"
            disabled={isReadOnly}
            value={fielPass}
            onChange={(e) => setFielPass(e.target.value)}
            placeholder="Ingresa la contraseña de tu e.firma"
            className="pr-10 font-mono"
            rightAddonInteractive
            rightAddon={
              <button
                type="button"
                aria-pressed={showFielPass}
                aria-label={showFielPass ? 'Ocultar contraseña de clave privada' : 'Mostrar contraseña de clave privada'}
                title={showFielPass ? 'Ocultar contraseña de clave privada' : 'Mostrar contraseña de clave privada'}
                onClick={() => setShowFielPass(!showFielPass)}
                className="erp-touch-target inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer transition-[color,background-color,transform] duration-150 active:scale-[0.97] touch-manipulation"
              >
                {showFielPass ? (
                  <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            }
          />
        </FormField>
      </div>
    </>
  );
}
