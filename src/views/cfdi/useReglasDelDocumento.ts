import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { accountingRulesClient } from '../../lib/accounting-rules-client';
import { apiClient } from '../../lib/api-client';
import { resolveMatchingAccountingRule } from '../../shared/engine/auto-poliza.engine';
import { buildRelatedCfdiOverridesFromRows, type RelatedCfdiDbRowLike } from '../../shared/engine/auto-poliza-related';
import type { Account, CfdiDocument, ThirdPartyRecord } from '../../shared/types';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import { isCreditNoteOnPpd, resolveRelatedDeductiblePct } from './cfdiContabilizarOptions';

export interface PreviewMovementRow {
  code: string;
  name: string;
  concepto: string;
  cargo: number;
  abono: number;
}

interface UseCfdiContabilizarRulesParams {
  selectedCfdi: CfdiDocument | null;
  affectableAccounts: Account[];
  operationAccountCode: string;
  setOperationAccountCode: (code: string) => void;
  counterAccountCode: string;
  setCounterAccountCode: (code: string) => void;
  fallbackPreviewMovements: PreviewMovementRow[];
  onRuleApplied?: (applied: { operationAccountCode?: string; counterAccountCode?: string }) => void;
}

export function useReglasDelDocumento({
  selectedCfdi,
  affectableAccounts,
  operationAccountCode,
  setOperationAccountCode,
  counterAccountCode,
  setCounterAccountCode,
  fallbackPreviewMovements,
  onRuleApplied
}: UseCfdiContabilizarRulesParams) {
  const { activeCompanyId } = useCompany();
  const queryClient = useQueryClient();
  const toast = useToast();

  const companyId = selectedCfdi?.companyId || activeCompanyId;
  const [deductiblePct, setDeductiblePctState] = useState<number>(100);
  const [hasExplicitDeductibleEdit, setHasExplicitDeductibleEdit] = useState<boolean>(false);
  const [rememberRule, setRememberRule] = useState<boolean>(false);
  const [isSavingRule, setIsSavingRule] = useState<boolean>(false);

  const setDeductiblePct = (pct: number) => {
    setHasExplicitDeductibleEdit(true);
    setDeductiblePctState(pct);
  };

  const { data: rules = [] } = useQuery<AccountingRuleRecord[]>({
    queryKey: ['accounting-rules', companyId],
    queryFn: () => accountingRulesClient.listAccountingRules(companyId),
    enabled: Boolean(companyId)
  });

  const { data: thirdParties = [] } = useQuery<ThirdPartyRecord[]>({
    queryKey: ['third-parties', companyId],
    queryFn: () => apiClient.getThirdParties(companyId),
    enabled: Boolean(companyId && selectedCfdi)
  });

  const matchedThirdParty = useMemo(() => {
    if (!selectedCfdi || thirdParties.length === 0) return null;
    const targetRfc = (
      selectedCfdi.direction === 'EMITIDO' ? selectedCfdi.receptorRfc : selectedCfdi.emisorRfc
    )
      .trim()
      .toUpperCase();
    if (!targetRfc) return null;
    const byRfc = thirdParties.filter((tp) => tp.rfc.trim().toUpperCase() === targetRfc);
    if (byRfc.length === 0) return null;
    if (byRfc.length === 1 && targetRfc !== 'XEXX010101000') return byRfc[0] ?? null;
    const targetName = (
      selectedCfdi.direction === 'EMITIDO' ? selectedCfdi.receptorNombre : selectedCfdi.emisorNombre
    )
      .trim()
      .toUpperCase();
    const byName = byRfc.find((tp) => tp.nombre.trim().toUpperCase() === targetName);
    if (byName) return byName;
    return targetRfc === 'XEXX010101000' ? null : (byRfc[0] ?? null);
  }, [selectedCfdi, thirdParties]);

  const isRep = selectedCfdi?.tipoComprobante === 'P';
  const isCreditNote = selectedCfdi?.tipoComprobante === 'E';
  const { data: companyCfdis = [] } = useQuery<CfdiDocument[]>({
    queryKey: ['cfdis', companyId],
    queryFn: () => apiClient.getCfdis(companyId),
    enabled: Boolean(companyId && (isRep || isCreditNote))
  });

  const relatedOverrides = useMemo(() => {
    if (!selectedCfdi || (selectedCfdi.tipoComprobante !== 'P' && selectedCfdi.tipoComprobante !== 'E')) {
      return {};
    }
    const relUuids = Array.from(
      new Set(
        [
          ...(selectedCfdi.relatedDocs?.map((d) => d.idDocumento) ?? []),
          ...(selectedCfdi.uuidRelacionado ? [selectedCfdi.uuidRelacionado] : [])
        ]
          .map((u) => u.trim().toUpperCase())
          .filter(Boolean)
      )
    );
    if (relUuids.length === 0 || companyCfdis.length === 0) return {};
    const uuidSet = new Set(relUuids);
    const relRows: RelatedCfdiDbRowLike[] = companyCfdis
      .filter((c) => uuidSet.has(c.uuid.trim().toUpperCase()))
      .map((c) => ({
        uuid: c.uuid,
        moneda: c.moneda,
        tipo_cambio: c.tipoCambio,
        metodo_pago: c.metodoPago,
        subtotal: c.subtotal,
        descuento: c.descuento,
        iva_trasladado: c.ivaTrasladado,
        isr_retenido: c.isrRetenido,
        iva_retenido: c.ivaRetenido,
        total: c.total,
        concepto_principal: c.conceptoPrincipal,
        clave_prod_serv: c.claveProdServ,
        emisor_nombre: c.emisorNombre,
        uso_cfdi: c.usoCfdi,
        deductible_pct:
          c.deductiblePct ?? resolveMatchingAccountingRule(c, rules)?.deductiblePct ?? null,
        xml_raw: c.xmlRaw
      }));
    return buildRelatedCfdiOverridesFromRows(relRows, selectedCfdi.tipoComprobante, relUuids.length);
  }, [selectedCfdi, companyCfdis, rules]);

  const matchedRule = useMemo(
    () => (selectedCfdi ? resolveMatchingAccountingRule(selectedCfdi, rules) : null),
    [selectedCfdi, rules]
  );

  const relatedIsPpd = relatedOverrides.relatedIsPpd;
  const dropBankCounter = isCreditNoteOnPpd(selectedCfdi, relatedIsPpd);
  const relatedCreditNoteDedPct =
    isCreditNote && selectedCfdi?.direction === 'RECIBIDO'
      ? resolveRelatedDeductiblePct(relatedOverrides.relatedDocsMetaByUuid)
      : undefined;

  return {
    selectedCfdi, affectableAccounts, operationAccountCode, setOperationAccountCode,
    counterAccountCode, setCounterAccountCode, fallbackPreviewMovements, onRuleApplied,
    queryClient, toast, companyId, deductiblePct, setDeductiblePctState,
    hasExplicitDeductibleEdit, setHasExplicitDeductibleEdit, rememberRule, setRememberRule,
    isSavingRule, setIsSavingRule, setDeductiblePct, rules, matchedThirdParty, isRep,
    isCreditNote, companyCfdis, relatedOverrides, matchedRule, relatedIsPpd, dropBankCounter,
    relatedCreditNoteDedPct
  };
}
