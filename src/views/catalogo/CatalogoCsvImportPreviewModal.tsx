import { useEffect, useRef, useState } from 'react';
import { type CatalogoCsvImportPreview } from '../../lib/services/catalogo-csv.service';
import { VistaImportacion } from './VistaImportacion';

interface CatalogoCsvImportPreviewModalProps {
  preview: CatalogoCsvImportPreview | null;
  isImporting: boolean;
  hasPolizas?: boolean;
  bnBalanceField?: 'SaldoIni' | 'SaldoFin';
  onChangeBnBalanceField?: (field: 'SaldoIni' | 'SaldoFin') => void;
  replaceBaseCatalog?: boolean;
  onChangeReplaceBaseCatalog?: (replace: boolean) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function useVistaImportacion({
  preview,
  isImporting,
  hasPolizas = true,
  bnBalanceField = 'SaldoIni',
  onChangeBnBalanceField,
  replaceBaseCatalog = false,
  onChangeReplaceBaseCatalog,
  onClose,
  onConfirm
}: CatalogoCsvImportPreviewModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirmUnbalanced, setConfirmUnbalanced] = useState(false);

  useEffect(() => {
    setConfirmUnbalanced(false);
  }, [preview]);

  const isUnbalancedBalanza = Boolean(
    preview?.balanzaValidation && !preview.balanzaValidation.isBalanced
  );
  const canConfirm = Boolean(
    preview &&
    preview.allValidRows.length > 0 &&
    !isImporting &&
    (!isUnbalancedBalanza || confirmUnbalanced)
  );

  return {
    preview, isImporting, hasPolizas, bnBalanceField, onChangeBnBalanceField,
    replaceBaseCatalog, onChangeReplaceBaseCatalog, onClose, onConfirm, dialogRef,
    confirmUnbalanced, setConfirmUnbalanced, isUnbalancedBalanza, canConfirm
  };
}

export function CatalogoCsvImportPreviewModal(props: CatalogoCsvImportPreviewModalProps) {
  const estado = useVistaImportacion(props);
  return <VistaImportacion {...estado} />;
}
