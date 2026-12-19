import { useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { AccountWithBalance } from '../../shared/types';
import { buildCatalogoImportPreview, confirmImportCatalogoRows, type CatalogoCsvImportPreview } from '../../lib/services/catalogo-csv.service';

export function useArchivoCatalogo(activeCompanyId: string, accounts: AccountWithBalance[],
  canReplaceBaseCatalog:boolean, isWriteBlocked:boolean) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const csvImportRef = useRef<HTMLInputElement>(null);
  const [csvPreview, setCsvPreview] = useState<CatalogoCsvImportPreview | null>(null);
  const [importSource, setImportSource] = useState<{ fileName: string; text: string } | null>(null);
  const [bnBalanceField, setBnBalanceField] = useState<'SaldoIni' | 'SaldoFin'>('SaldoIni');
  const [replaceBaseCatalog, setReplaceBaseCatalog] = useState(false);
  const [isImportingCsv, setIsImportingCsv] = useState(false);
  const lectura = useRef(0);
  const confirmando = useRef(false);

  useLayoutEffect(() => {
    setCsvPreview(null);
    setImportSource(null);
    setReplaceBaseCatalog(false);
    setBnBalanceField('SaldoIni');
    return () => { lectura.current++; };
  }, [activeCompanyId, isWriteBlocked]);

  const handleImportAccountsCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isWriteBlocked) {
      e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    const solicitud = ++lectura.current;
    e.target.value = '';
    try {
      const text = await file.text();
      if (solicitud !== lectura.current) return;
      setImportSource({ fileName: file.name, text });
      setBnBalanceField('SaldoIni');
      setReplaceBaseCatalog(false);
      setCsvPreview(buildCatalogoImportPreview(file.name, text, accounts, { bnBalanceField: 'SaldoIni' }));
    } catch (err) {
      if (solicitud !== lectura.current) return;
      toast.error('Error al leer archivo de catálogo', toFriendlyErrorMessage(err, 'No fue posible leer el archivo seleccionado.'));
    }
  };

  const handleChangeBnBalanceField = (field: 'SaldoIni' | 'SaldoFin') => {
    setBnBalanceField(field);
    if (importSource) {
      setCsvPreview(buildCatalogoImportPreview(importSource.fileName, importSource.text, accounts, { bnBalanceField: field, replaceBaseCatalog }));
    }
  };

  const handleChangeReplaceBaseCatalog = (replace: boolean) => {
    const allowed = replace && canReplaceBaseCatalog;
    setReplaceBaseCatalog(allowed);
    if (importSource) {
      setCsvPreview(buildCatalogoImportPreview(importSource.fileName, importSource.text, accounts, { bnBalanceField, replaceBaseCatalog: allowed }));
    }
  };

  const handleConfirmImportCsv = async () => {
    if (!csvPreview || isImportingCsv || isWriteBlocked || confirmando.current) return;
    confirmando.current = true;
    const vigente = lectura.current;
    try {
      setIsImportingCsv(true);
      const result = await confirmImportCatalogoRows(
        csvPreview.allValidRows,
        activeCompanyId,
        queryClient,
        undefined,
        {
          replaceBaseCatalog: replaceBaseCatalog && canReplaceBaseCatalog,
          existingAccounts: accounts
        }
      );
      if (result.empty) {
        toast.warning(
          'Sin cuentas válidas',
          'No se detectaron cuentas válidas (ej. XXX-XX-XXX o XXXX-XXX-XXXX) en el archivo CSV.'
        );
      } else {
        toast.success(
          'Catálogo importado',
          `${result.replacedBaseCatalog ? 'Catálogo base reemplazado. ' : ''}${result.importedCount} cuentas creadas (${result.updatedCount} actualizadas).`
        );
      }
      if (vigente !== lectura.current) return;
      setCsvPreview(null);
      setImportSource(null);
    } catch (err) {
      toast.error('Error al importar cuentas', toFriendlyErrorMessage(err, 'No fue posible importar las cuentas contables.'));
    } finally {
      confirmando.current = false;
      setIsImportingCsv(false);
    }
  };

  return {
    csvImportRef, csvPreview, setCsvPreview, isImportingCsv, handleConfirmImportCsv,
    bnBalanceField, handleChangeBnBalanceField, replaceBaseCatalog, handleChangeReplaceBaseCatalog,
    handleImportAccountsCsv
  };
}
