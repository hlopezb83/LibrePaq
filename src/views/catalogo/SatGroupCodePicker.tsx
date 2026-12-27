import { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { AlertBanner, Button, FormField, SearchInput, Select } from '../../components/ui';
import { normalizeSearchText } from '../../components/account-picker/accountPickerSearch';
import { SAT_GROUP_CODES, type SatGroupCodeItem } from '../../shared/sat-constants';
import type { AccountType } from '../../shared/types';
import { c52 } from '../../components/ui/cls';

interface SatGroupCodePickerProps {
  value: string;
  onSelect: (item: SatGroupCodeItem | null, rawCode: string) => void;
}

const GROUPS: ReadonlyArray<AccountType> = [
  'ACTIVO',
  'PASIVO',
  'CAPITAL',
  'INGRESOS',
  'COSTOS',
  'GASTOS',
  'ORDEN'
];

export function filterSatGroupCodes(search: string): SatGroupCodeItem[] {
  const q = normalizeSearchText(search);
  if (!q) return SAT_GROUP_CODES;
  return SAT_GROUP_CODES.filter(
    (s) =>
      normalizeSearchText(s.code).includes(q) ||
      normalizeSearchText(s.name).includes(q) ||
      normalizeSearchText(s.type).includes(q)
  );
}

export function SatGroupCodePicker({ value, onSelect }: SatGroupCodePickerProps) {
  const [search, setSearch] = useState('');
  const lastInternalSelectRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastInternalSelectRef.current === value) {
      lastInternalSelectRef.current = null;
      return;
    }
    setSearch('');
  }, [value]);

  const filtered = useMemo(() => filterSatGroupCodes(search), [search]);

  const currentMatch = useMemo(
    () => SAT_GROUP_CODES.find((s) => s.code === value),
    [value]
  );

  const isValueInFiltered = useMemo(
    () => filtered.some((s) => s.code === value),
    [filtered, value]
  );

  const topFilteredMatch = search.trim() && filtered.length > 0 ? filtered[0] : undefined;

  const applyItem = (item: SatGroupCodeItem | null, rawCode: string) => {
    lastInternalSelectRef.current = rawCode;
    onSelect(item, rawCode);
  };

  return (
    <FormField
      label="Código Agrupador del SAT (Anexo 24)"
      htmlFor="acc-sat"
      required
      labelExtra={
        <span className={c52}>
          {filtered.length} de {SAT_GROUP_CODES.length} códigos
        </span>
      }
    >
      <div className="space-y-1.5">
        <SearchInput
          size="sm"
          ariaLabel="Buscar código agrupador SAT"
          value={search}
          onChange={setSearch}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              if (topFilteredMatch) {
                applyItem(topFilteredMatch, topFilteredMatch.code);
              }
            }
          }}
          clearLabel="Limpiar búsqueda de código SAT"
          placeholder="Buscar código SAT (ej. 118.03, comisión, nómina, bancos)..."
        />

        {search.trim() && filtered.length === 0 && (
          <AlertBanner
            tone="warning"
            action={
              <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
                Ver todos
              </Button>
            }
          >
            Sin coincidencias en Anexo 24 para &ldquo;{search}&rdquo;.
          </AlertBanner>
        )}

        {topFilteredMatch && topFilteredMatch.code !== value && (
          <AlertBanner
            tone="blue"
            liveMode="none"
            action={
              <Button
                variant="primary"
                size="sm"
                onClick={() => applyItem(topFilteredMatch, topFilteredMatch.code)}
                leftIcon={<Check className="w-3 h-3" aria-hidden="true" />}
              >
                Aplicar
              </Button>
            }
          >
            <span className="truncate block">
              Coincidencia principal:{' '}
              <strong className="font-mono">[{topFilteredMatch.code}]</strong>{' '}
              {topFilteredMatch.name}
            </span>
          </AlertBanner>
        )}

        <Select
          id="acc-sat"
          value={value}
          onChange={(e) => {
            const val = e.target.value;
            const found = SAT_GROUP_CODES.find((s) => s.code === val) ?? null;
            applyItem(found, val);
          }}
          className="font-mono"
        >
          {value && !isValueInFiltered && (
            <option value={value}>
              {currentMatch
                ? `[${currentMatch.code}] ${currentMatch.name} (${currentMatch.nature}) — Actual`
                : `[${value}] Código SAT personalizado — Actual`}
            </option>
          )}
          {GROUPS.map((grp) => {
            const items = filtered.filter((s) => s.type === grp);
            if (items.length === 0) return null;
            return (
              <optgroup key={grp} label={grp}>
                {items.map((s) => (
                  <option key={s.code} value={s.code}>
                    [{s.code}] {s.name} ({s.nature})
                  </option>
                ))}
              </optgroup>
            );
          })}
        </Select>
      </div>
    </FormField>
  );
}
