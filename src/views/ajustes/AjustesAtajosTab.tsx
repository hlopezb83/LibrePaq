import { Building2, Calendar, FileCode2, Keyboard, Search, Sparkles } from 'lucide-react';
import { Button, Kbd, SectionCard } from '../../components/ui';
import { useUIModal } from '../../context/UIModalContext';

export function AjustesAtajosTab() {
  const { openShortcuts } = useUIModal();

  return (
    <section className="space-y-5">
      <SectionCard as="div" bodyClassName="space-y-4">
        <div className="border-b border-slate-200 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-blue-700" aria-hidden="true" />
              Guía de Atajos de Teclado Profesionales para Contadores
            </h2>
            <p className="text-xs text-slate-600">
              Diseñados para acelerar la captura contable masiva sin necesidad de despegar las manos del teclado.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={openShortcuts}
            leftIcon={<Search className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />}
          >
            <span>Buscador de Atajos</span>
            <span className="hidden sm:inline-flex">
              <Kbd size="sm">F1</Kbd>
            </span>
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
              Navegación del Sistema
            </h3>
            <div className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Módulos principales (Tablero a Monitor)</span>
                <Kbd size="sm" className="bg-white shrink-0">Alt + 1 .. 8</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Buscador global de cuentas y comandos</span>
                <Kbd size="sm" className="bg-white shrink-0">Ctrl + K</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Cambio rápido de empresa (Multi-RFC)</span>
                <Kbd size="sm" className="bg-white shrink-0">Ctrl + E</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Enfocar buscador del módulo activo</span>
                <div className="flex items-center gap-2 shrink-0">
                  <Kbd size="sm" className="bg-white">/</Kbd>
                  <span className="text-slate-600 text-[11px]">o</span>
                  <Kbd size="sm" className="bg-white">F3</Kbd>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Colapsar / Expandir barra lateral</span>
                <Kbd size="sm" className="bg-white shrink-0">Ctrl + B</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Abrir guía rápida de atajos / ayuda</span>
                <Kbd size="sm" className="bg-white shrink-0">F1</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Cerrar ventana o cancelar confirmación en pantalla</span>
                <Kbd size="sm" className="bg-white shrink-0">Esc</Kbd>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
              Control de Periodos
            </h3>
            <div className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Retroceder al mes anterior</span>
                <div className="flex items-center gap-2 shrink-0">
                  <Kbd size="sm" className="bg-white">Alt + [</Kbd>
                  <span className="text-slate-600 text-[11px]">o</span>
                  <Kbd size="sm" className="bg-white">Alt + RePág</Kbd>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Avanzar al mes siguiente</span>
                <div className="flex items-center gap-2 shrink-0">
                  <Kbd size="sm" className="bg-white">Alt + ]</Kbd>
                  <span className="text-slate-600 text-[11px]">o</span>
                  <Kbd size="sm" className="bg-white">Alt + AvPág</Kbd>
                </div>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <FileCode2 className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
              Captura de Pólizas
            </h3>
            <div className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Abrir ventana de nueva póliza</span>
                <Kbd size="sm" className="bg-white shrink-0">Alt + N</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Agregar nuevo renglón de partida</span>
                <Kbd size="sm" className="bg-white shrink-0">Insert</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Desglosar IVA 16% sobre renglón</span>
                <Kbd size="sm" className="bg-white shrink-0">F4</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Guardar póliza activa</span>
                <Kbd size="sm" className="bg-white shrink-0">Ctrl + Enter</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Cuadrar importe automático en renglón</span>
                <Kbd size="sm" className="bg-white shrink-0">= (tecla igual)</Kbd>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
              Bóveda CFDI (ADD) y Catálogo
            </h3>
            <div className="space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Subir XML de factura en Bóveda CFDI</span>
                <Kbd size="sm" className="bg-white shrink-0">Alt + U</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Abrir captura manual de CFDIs</span>
                <Kbd size="sm" className="bg-white shrink-0">Alt + S</Kbd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-slate-700">Crear nueva cuenta contable</span>
                <div className="flex items-center gap-2 shrink-0">
                  <Kbd size="sm" className="bg-white">Insert</Kbd>
                  <span className="text-slate-600 text-[11px]">o</span>
                  <Kbd size="sm" className="bg-white">Alt + N</Kbd>
                </div>
              </div>
            </div>
          </div>
        </div>
      </SectionCard>
    </section>
  );
}
