import { Trash2, Zap } from 'lucide-react';
import { Button, IconButton, Input } from '../../components/ui';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { formatCurrency } from '../../lib/formatters';
import type { useImportesMovimiento } from './PolizaMovementAmountCells';
import { resolveMovementBlurAmount } from './importesMovimiento';
import { c69 } from '../../components/ui/cls';

export function CeldasImportes(estado: ReturnType<typeof useImportesMovimiento>) {
  const {
    hintId, selectedAcc, isPeriodLocked, idx, mov, movementsCount, difference, cargoRefs, abonoRefs,
    applyBalanceToRow, onRowFocus, onDeleteRow, setCargoDraft, setAbonoDraft, cargoMeDraft,
    setCargoMeDraft, abonoMeDraft, setAbonoMeDraft, tcDraft, setTcDraft, isUsdAccount,
    advanceOnEnter, selectOnFocus, updateMeAmount, updateTipoCambio, handleFieldChange,
    handleFieldPaste, handleFieldBlur, cargoDisplay, abonoDisplay, cargoMeDisplay,
    abonoMeDisplay, tcDisplay
  } = estado;

  // Reservar el mismo espacio en ambas celdas evita saltos al cambiar de campo.
  const accountHint = (side: 'cargo' | 'abono') => (
    <span id={hintId + side} className={`block lg:hidden text-left text-[11px] leading-tight mb-1 text-slate-700 break-words
      ${(side === 'abono') === (mov.abono > 0) ? '' : 'invisible group-focus-within/amount:visible'}`}>
      {selectedAcc ? `${selectedAcc.code} · ${selectedAcc.name}` : `Partida ${idx + 1} sin cuenta`}
    </span>
  );

  return (
    <>
      <td className="group/amount peer p-2 w-40 min-w-[144px] text-right align-top [&:has(+td:focus-within)>span:first-child]:invisible">
        {accountHint('cargo')}
        <Input
          ref={(el) => { cargoRefs.current[idx] = el; }}
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isPeriodLocked}
          aria-label={`Cargo partida ${idx + 1}`}
          aria-describedby={hintId + 'cargo'}
          value={cargoDisplay}
          placeholder="0.00"
          onFocus={(e) => {
            onRowFocus(idx);
            setCargoDraft(mov.cargo > 0 ? String(mov.cargo) : '');
            selectOnFocus(e);
          }}
          onBlur={() => handleFieldBlur('cargo')}
          onPaste={(e) => handleFieldPaste('cargo', e)}
          onKeyDown={(e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
            if (e.key === '=' || e.key === ' ') {
              e.preventDefault();
              if (difference !== 0) { applyBalanceToRow(idx, 'cargo'); setCargoDraft(null); }
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              advanceOnEnter(mov.cargo > 0, true);
            }
          }}
          onChange={(e) => handleFieldChange('cargo', e.target.value)}
          className="font-mono tabular-nums text-right"
        />
        {isUsdAccount && (
          <div className="mt-1 flex flex-col gap-1">
            <Input
              size="sm"
              type="text"
              inputMode="decimal"
              disabled={isPeriodLocked}
              aria-label={`Cargo USD partida ${idx + 1}`}
              aria-describedby={hintId + 'cargo'}
              value={cargoMeDisplay}
              placeholder="USD 0.00"
              onFocus={(e) => {
                onRowFocus(idx);
                setCargoMeDraft(mov.cargoMe && mov.cargoMe > 0 ? String(mov.cargoMe) : '');
                selectOnFocus(e);
              }}
              onBlur={() => { if (cargoMeDraft === null) return; const n = resolveMovementBlurAmount(cargoMeDraft); setCargoMeDraft(null); if (n !== null) updateMeAmount('cargoMe', n); }}
              onKeyDown={(e) => {
                if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
                if (e.key === 'Enter') { e.preventDefault(); advanceOnEnter((mov.cargoMe ?? 0) > 0 || mov.cargo > 0, true); }
              }}
              onChange={(e) => { const s = sanitizeDecimalInput(e.target.value); setCargoMeDraft(s); updateMeAmount('cargoMe', parseDecimalDraft(s)); }}
              className="font-mono tabular-nums text-right text-[11px]! py-0.5! bg-emerald-50/50!" />
            <Input size="sm" type="text" inputMode="decimal" disabled={isPeriodLocked} aria-label={`Tipo de cambio partida ${idx + 1}`}
              value={tcDisplay} placeholder="T.C."
              onFocus={(e) => {
                onRowFocus(idx);
                setTcDraft(mov.tipoCambio && mov.tipoCambio > 0 ? String(mov.tipoCambio) : '');
                selectOnFocus(e);
              }}
              onBlur={() => { if (tcDraft === null) return; const n = parseDecimalDraft(tcDraft, 6); setTcDraft(null); updateTipoCambio(n); }}
              onKeyDown={(e) => {
                if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
                if (e.key === 'Enter') { e.preventDefault(); advanceOnEnter(mov.cargo > 0 || mov.abono > 0, mov.cargo > 0); }
              }}
              onChange={(e) => { const s = sanitizeDecimalInput(e.target.value, 6); setTcDraft(s); updateTipoCambio(parseDecimalDraft(s, 6)); }}
              className="font-mono tabular-nums text-right text-[11px]! py-0.5! bg-slate-50!" />
          </div>
        )}
        {difference < 0 && !mov.cargo && !mov.abono && !isPeriodLocked && (
          <Button variant="export-outline" size="sm" tabIndex={-1} onClick={() => applyBalanceToRow(idx, 'cargo')}
            title="Pulsa = o clic para cuadrar este cargo" leftIcon={<Zap className="w-3 h-3" aria-hidden="true" />}
            className="mt-1 w-full text-[11px]! font-mono tabular-nums px-1! py-0.5! rounded! gap-1!">
            <span>Cuadrar</span><span>{formatCurrency(Math.abs(difference))}</span>
          </Button>
        )}
      </td>

      <td className="group/amount p-2 w-40 min-w-[144px] text-right align-top peer-focus-within:[&>span:first-child]:invisible">
        {accountHint('abono')}
        <Input
          ref={(el) => { abonoRefs.current[idx] = el; }}
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isPeriodLocked}
          aria-label={`Abono partida ${idx + 1}`}
          aria-describedby={hintId + 'abono'}
          value={abonoDisplay}
          placeholder="0.00"
          onFocus={(e) => {
            onRowFocus(idx);
            setAbonoDraft(mov.abono > 0 ? String(mov.abono) : '');
            selectOnFocus(e);
          }}
          onBlur={() => handleFieldBlur('abono')}
          onPaste={(e) => handleFieldPaste('abono', e)}
          onKeyDown={(e) => {
            if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
            if (e.key === '=' || e.key === ' ') {
              e.preventDefault();
              if (difference !== 0) { applyBalanceToRow(idx, 'abono'); setAbonoDraft(null); }
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              advanceOnEnter(true, false);
            }
          }}
          onChange={(e) => handleFieldChange('abono', e.target.value)}
          className="font-mono tabular-nums text-right"
        />
        {isUsdAccount && (
          <div className="mt-1 flex flex-col gap-1">
            <Input size="sm" type="text" inputMode="decimal" disabled={isPeriodLocked} aria-label={`Abono USD partida ${idx + 1}`}
              aria-describedby={hintId + 'abono'}
              value={abonoMeDisplay} placeholder="USD 0.00"
              onFocus={(e) => {
                onRowFocus(idx);
                setAbonoMeDraft(mov.abonoMe && mov.abonoMe > 0 ? String(mov.abonoMe) : '');
                selectOnFocus(e);
              }}
              onBlur={() => { if (abonoMeDraft === null) return; const n = resolveMovementBlurAmount(abonoMeDraft); setAbonoMeDraft(null); if (n !== null) updateMeAmount('abonoMe', n); }}
              onKeyDown={(e) => {
                if (['e', 'E', '+', '-'].includes(e.key)) { e.preventDefault(); return; }
                if (e.key === 'Enter') { e.preventDefault(); advanceOnEnter(true, false); }
              }}
              onChange={(e) => { const s = sanitizeDecimalInput(e.target.value); setAbonoMeDraft(s); updateMeAmount('abonoMe', parseDecimalDraft(s)); }}
              className="font-mono tabular-nums text-right text-[11px]! py-0.5! bg-emerald-50/50!" />
          </div>
        )}
        {difference > 0 && !mov.cargo && !mov.abono && !isPeriodLocked && (
          <Button variant="export-outline" size="sm" tabIndex={-1} onClick={() => applyBalanceToRow(idx, 'abono')}
            title="Pulsa = o clic para cuadrar este abono" leftIcon={<Zap className="w-3 h-3" aria-hidden="true" />}
            className="mt-1 w-full text-[11px]! font-mono tabular-nums px-1! py-0.5! rounded! gap-1!">
            <span>Cuadrar</span><span>{formatCurrency(difference)}</span>
          </Button>
        )}
      </td>

      <td className="p-2 text-center w-10">
        {movementsCount > 2 && (
          <IconButton
            size="sm"
            variant="ghost"
            disabled={isPeriodLocked}
            ariaLabel={`Eliminar partida ${idx + 1}`}
            onClick={() => onDeleteRow(idx)}
            className={c69}
            icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
          />
        )}
      </td>
    </>
  );
}
