import { FormField, Input } from '../../components/ui';
import type { ActivosFijosFormProps } from './ActivosFijosForm';

type ActivosIdentificacionProps = Pick<ActivosFijosFormProps,
  'isWriteLocked' | 'assetCode' | 'setAssetCode' | 'assetName' | 'setAssetName' |
  'assetDate' | 'handleDateChange'
>;

export function ActivosIdentificacion({
  isWriteLocked, assetCode, setAssetCode, assetName, setAssetName, assetDate,
  handleDateChange
}: ActivosIdentificacionProps) {
  return (
    <>
      <FormField label="Código" htmlFor="asset-code" required>
        <Input
          id="asset-code"
          name="assetCode"
          size="sm"
          type="text"
          autoComplete="off"
          spellCheck={false}
          required
          disabled={isWriteLocked}
          value={assetCode}
          onChange={(e) => setAssetCode(e.target.value)}
          className="font-mono"
        />
      </FormField>

      <FormField label="Descripción del Bien" htmlFor="asset-name" required>
        <Input
          id="asset-name"
          size="sm"
          type="text"
          required
          disabled={isWriteLocked}
          value={assetName}
          onChange={(e) => setAssetName(e.target.value)}
          placeholder="Ej. Laptop Dell Latitude / Utilitario"
        />
      </FormField>

      <FormField label="Fecha Adquisición" htmlFor="asset-date" required>
        <Input
          id="asset-date"
          size="sm"
          type="date"
          required
          disabled={isWriteLocked}
          value={assetDate}
          onChange={(e) => handleDateChange(e.target.value)}
          className="font-mono"
        />
      </FormField>
    </>
  );
}
