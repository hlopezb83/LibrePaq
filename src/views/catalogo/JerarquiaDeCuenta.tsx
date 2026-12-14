import { Sparkles } from 'lucide-react';
import { Button, FormField, Input, Select, StatusBadge } from '../../components/ui';
import type { useEdicionDeCuenta } from './AccountEditorModal';

export function JerarquiaDeCuenta(estado: ReturnType<typeof useEdicionDeCuenta>) {
  const {
    editingAccountId, parentCode, code, activeCompany, parentAccounts, accounts,
    setIsAffectable, setParentCode, setCode, setSatGroupCode, setType, setNature, setLevel,
    suggestNextCodeForParent, computedLevel, trimmedCode, isDuplicateCode, isMaskInvalid,
    effectiveAffectable
  } = estado;
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FormField label="Subcuenta de (Cuenta Padre)" htmlFor="acc-parent">
          <Select
            id="acc-parent"
            disabled={Boolean(editingAccountId)}
            title={editingAccountId ? 'No se puede cambiar la cuenta padre al editar' : undefined}
            value={parentCode}
            onChange={(e) => {
              const pCode = e.target.value;
              setParentCode(pCode);
              const parentObj = accounts.find((a) => a.code === pCode);
              if (parentObj) {
                const nextLvl = Math.min(4, parentObj.level + 1);
                setType(parentObj.type);
                setNature(parentObj.nature);
                setLevel(nextLvl);
                setIsAffectable?.(nextLvl >= 3);
                if (parentObj.satGroupCode) setSatGroupCode(parentObj.satGroupCode);
                setCode(suggestNextCodeForParent(pCode));
              } else {
                setLevel(1);
                setIsAffectable?.(false);
              }
            }}
            className="font-mono"
          >
            <option value="">-- Rubro Principal (Nivel 1) --</option>
            {parentAccounts.map((pa) => (
              <option key={pa.id} value={pa.code}>
                [N{pa.level}] {pa.code} - {pa.name}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField
          label={`Código (${activeCompany?.maskFormat || 'XXX-XX-XXX'})`} htmlFor="acc-code" required
          labelExtra={
            <StatusBadge tone={effectiveAffectable ? 'emerald' : 'amber'} shape="tag">
              N{computedLevel} · {effectiveAffectable ? 'Afectable' : 'Mayor'}
            </StatusBadge>
          }
          error={
            isDuplicateCode
              ? `El código ${trimmedCode} ya existe en el catálogo.`
              : isMaskInvalid ? 'Usa segmentos alfanuméricos separados por guion (ej. 601-01-006).' : undefined
          }
        >
          <div className="flex items-center gap-1.5">
            <Input
              id="acc-code" name="accountCode" type="text" required aria-invalid={isDuplicateCode || isMaskInvalid}
              disabled={Boolean(editingAccountId)}
              title={editingAccountId ? 'El código contable no puede modificarse después de crear la cuenta' : undefined}
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              value={code} onChange={(e) => setCode(e.target.value)}
              className={`font-mono text-sm ${isDuplicateCode || isMaskInvalid ? 'border-red-500! ring-1 ring-red-400' : ''}`}
            />
            {!editingAccountId && (
              <Button
                variant="secondary" size="md" onClick={() => setCode(suggestNextCodeForParent(parentCode))}
                title="Sugerir siguiente código disponible"
                className="bg-blue-50! hover:bg-blue-100! text-blue-800! border-blue-200!"
                leftIcon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
              >
                Sugerir
              </Button>
            )}
          </div>
        </FormField>
      </div>
    </>
  );
}
