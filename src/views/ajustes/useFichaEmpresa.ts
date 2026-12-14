import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { validateRfcModulo11 } from '../../shared/accounting-engine';

export function useFichaEmpresa(canEditFiscalConfig: boolean) {
  const { activeCompany, activeCompanyId } = useCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [compName, setCompName] = useState(activeCompany?.name ?? '');
  const [compRfc, setCompRfc] = useState(activeCompany?.rfc ?? '');
  const [compRegimen, setCompRegimen] = useState(
    activeCompany?.regimenFiscal ?? '601 - General de Ley Personas Morales'
  );
  const [compCp, setCompCp] = useState(activeCompany?.codigoPostal ?? '64000');
  const [compMask, setCompMask] = useState(activeCompany?.maskFormat ?? 'XXX-XX-XXX');

  React.useEffect(() => {
    if (activeCompany) {
      setCompName(activeCompany.name);
      setCompRfc(activeCompany.rfc);
      setCompRegimen(activeCompany.regimenFiscal);
      setCompCp(activeCompany.codigoPostal);
      setCompMask(activeCompany.maskFormat || 'XXX-XX-XXX');
    }
  }, [activeCompany]);

  const rfcClean = compRfc.trim().toUpperCase();
  const isPersonaMoral = rfcClean.length === 12;
  const isPersonaFisica = rfcClean.length === 13;
  const isRfcValid =
    (isPersonaMoral && /^[A-Z&Ñ]{3}[0-9]{6}[A-Z0-9]{3}$/.test(rfcClean)) ||
    (isPersonaFisica && /^[A-Z&Ñ]{4}[0-9]{6}[A-Z0-9]{3}$/.test(rfcClean));
  const isCpValid = /^\d{5}$/.test(compCp.trim());

  const isCompanyDirty = Boolean(
    activeCompany &&
      (compName.trim() !== activeCompany.name ||
        rfcClean !== activeCompany.rfc ||
        compRegimen.trim() !== activeCompany.regimenFiscal ||
        compCp.trim() !== activeCompany.codigoPostal)
  );

  const resetCompanyForm = () => {
    if (!activeCompany) return;
    setCompName(activeCompany.name);
    setCompRfc(activeCompany.rfc);
    setCompRegimen(activeCompany.regimenFiscal);
    setCompCp(activeCompany.codigoPostal);
    setCompMask(activeCompany.maskFormat || 'XXX-XX-XXX');
  };

  const rfcModulo11 = React.useMemo(() => {
    if (!rfcClean) return null;
    return validateRfcModulo11(rfcClean);
  }, [rfcClean]);

  const updateCompanyMutation = useMutation({
    mutationFn: async () => {
      if (!canEditFiscalConfig) throw new Error('Solo un Contador o Socio puede modificar los datos fiscales.');
      if (!activeCompanyId) throw new Error('No hay empresa activa seleccionada');
      if (!isRfcValid) {
        throw new Error(
          'El RFC no cumple la estructura oficial del SAT (12 caracteres para Moral, 13 para Física).'
        );
      }
      if (!isCpValid) {
        throw new Error('El Código Postal Fiscal (CSF) debe contener exactamente 5 dígitos.');
      }
      return apiClient.updateCompany(activeCompanyId, {
        name: compName.trim(),
        rfc: rfcClean,
        regimenFiscal: compRegimen.trim(),
        codigoPostal: compCp.trim()
      });
    },
    onSuccess: (updated) => {
      toast.success(`Datos de ${updated.name} guardados correctamente`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies() });
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo actualizar la empresa.'));
    }
  });
  return {
    compName,
    setCompName,
    compRfc,
    setCompRfc,
    compRegimen,
    setCompRegimen,
    compCp,
    setCompCp,
    compMask,
    isRfcValid,
    isCpValid,
    isCompanyDirty,
    resetCompanyForm,
    isPersonaMoral,
    rfcModulo11,
    updateCompanyMutation,
  };
}
