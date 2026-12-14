import { Building2, Search, X } from 'lucide-react';
import { CommandPaletteCompanyConfirm } from './CommandPaletteCompanyConfirm';
import { CommandPaletteResultOption } from './CommandPaletteResultOption';
import { EmptyState, IconButton, Input, Kbd, ModalShell } from '../ui';
import type { useBuscadorGlobal } from './CommandPaletteModal';

export function BuscadorGlobal(estado: ReturnType<typeof useBuscadorGlobal>) {
  const {
    dialogRef, inputRef, isOpen, query, onQueryChange, activeCompany, onSelectCompany,
    highlightedIndex, setHighlightedIndex, pendingSwitchCompany, setPendingSwitchCompany,
    itemRefs, closePalette, flattenedItems, groupedCategories, executeItem, handleKeyDown
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      deferClose={Boolean(pendingSwitchCompany)}
      onClose={() => {
        if (pendingSwitchCompany) {
          setPendingSwitchCompany(null);
        } else {
          closePalette();
        }
      }}
      surface="dark"
      noPrint
      maxWidth="2xl"
      titleId="cmd-palette-title"
      closeLabel="Cerrar buscador de acciones"
      icon={pendingSwitchCompany ? <Building2 className="w-5 h-5" aria-hidden="true" /> : <Search className="w-5 h-5" aria-hidden="true" />}
      iconTone={pendingSwitchCompany ? 'amber' : 'blue'}
      title={pendingSwitchCompany ? 'Confirmar Cambio de Empresa (RFC)' : 'Buscador de Acciones y Cuentas'}
      subtitle={
        pendingSwitchCompany
          ? 'Verifica que el RFC de destino corresponda a la contabilidad que vas a operar.'
          : undefined
      }
      headerExtra={<Kbd tone="dark" className="hidden sm:inline-flex">Ctrl+K</Kbd>}
      headerTabs={
        !pendingSwitchCompany ? (
          <div className="flex items-center gap-2 bg-[#111C35] border border-slate-700/80 rounded-xl px-3 py-2 focus-within:border-cyan-400 focus-within:ring-2 focus-within:ring-cyan-400/60">
            <Search className="w-4 h-4 text-slate-300 shrink-0" aria-hidden="true" />
            <label htmlFor="cmd-palette-input" className="visually-hidden">
              Buscador universal de módulos, acciones, cuentas contables y pólizas
            </label>
            <Input
              ref={inputRef}
              id="cmd-palette-input"
              autoFocus
              surface="dark"
              type="text"
              role="combobox"
              aria-expanded={flattenedItems.length > 0}
              aria-controls="cmd-palette-listbox"
              aria-autocomplete="list"
              aria-activedescendant={flattenedItems[highlightedIndex]?.id}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Escribe una acción, cuenta (102-01), póliza o módulo…"
              className="text-sm font-medium bg-transparent border-none px-0 py-0 focus:ring-0 focus:border-transparent focus-visible:outline-none!"
            />
            {query.trim().length > 0 && (
              <IconButton
                surface="dark"
                size="sm"
                variant="ghost"
                ariaLabel="Borrar búsqueda"
                title="Borrar búsqueda"
                onClick={() => {
                  onQueryChange('');
                  inputRef.current?.focus();
                }}
                icon={<X className="w-4 h-4" aria-hidden="true" />}
              />
            )}
          </div>
        ) : undefined
      }
      bodyClassName="p-2.5 sm:p-3 space-y-2"
      footerJustify="between"
      footer={
        !pendingSwitchCompany ? (
          <>
            <div className="flex items-center gap-3 text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1">
                <Kbd tone="dark">↑↓</Kbd>
                <span>Navegar</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <Kbd tone="dark">↵</Kbd>
                <span>Abrir</span>
              </span>
              <span className="hidden sm:inline-flex items-center gap-1">
                <Kbd tone="dark">ESC</Kbd>
                <span>Cerrar</span>
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-300 font-mono" aria-live="polite">
              <span className="hidden sm:inline font-semibold">LibrePaq Pro •</span>
              <span className="tabular-nums">
                {flattenedItems.length} {flattenedItems.length === 1 ? 'resultado' : 'resultados'}
              </span>
            </div>
          </>
        ) : undefined
      }
    >
      {pendingSwitchCompany ? (
        <CommandPaletteCompanyConfirm
          activeCompany={activeCompany}
          targetCompany={pendingSwitchCompany}
          onCancel={() => setPendingSwitchCompany(null)}
          onConfirm={() => {
            const id = pendingSwitchCompany.id;
            closePalette();
            onSelectCompany?.(id);
          }}
        />
      ) : (
        <div
          id="cmd-palette-listbox"
          role="listbox"
          aria-label="Resultados de acciones contables"
          onKeyDown={handleKeyDown}
          className="space-y-3"
        >
          {flattenedItems.length === 0 ? (
            <EmptyState
              variant="plain"
              tone="slate"
              icon={<Search className="w-6 h-6" aria-hidden="true" />}
              title={<>Sin coincidencias para &ldquo;{query}&rdquo;</>}
              description={
                <>
                  Prueba buscando por código de cuenta (ej. <code>102</code>), nombre (<code>BBVA</code>),
                  tipo de póliza (<code>Diario</code>) o módulo (<code>Balanza</code>).
                </>
              }
              className="[&_h3]:text-white [&_p]:text-slate-300"
            />
          ) : (
            groupedCategories.map((group) => (
              <div key={group.categoryTitle} role="group" aria-label={group.categoryTitle} className="space-y-1">
                <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-300">
                  {group.categoryTitle}
                </div>
                {group.entries.map(({ item, globalIndex }) => (
                  <CommandPaletteResultOption
                    key={item.id}
                    item={item}
                    isSelected={globalIndex === highlightedIndex}
                    buttonRef={(el) => {
                      itemRefs.current[globalIndex] = el;
                    }}
                    onSelect={() => executeItem(item)}
                    onHover={() => setHighlightedIndex(globalIndex)}
                  />
                ))}
              </div>
            ))
          )}
        </div>
      )}
    </ModalShell>
  );
}
