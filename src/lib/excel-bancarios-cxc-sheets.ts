import type { SheetData } from 'write-excel-file/browser';
import { formatBalanceCutoffLabel } from '../shared/date-utils';
import { fromCents, toCents } from '../shared/engine/invariants-and-math';
import type { BankReconciliationResponse, Company } from '../shared/types';
import { buildSignatureFooterRows, xNum, xStr } from './excel-deliverable-sheets';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';
export { type TopCounterpartyAgingRow, buildTopCounterpartyAging, buildAgingCxcCxpSheetData, buildAgingCxcCxpCsvRows } from './excel-cartera';

export interface DossierBankReconSummary {
  recon: BankReconciliationResponse;
  hasCapturedBankBalance: boolean;
  saldoEstadoCuenta: number;
  cargosContablesEnTransito: number;
  abonosContablesEnTransito: number;
  saldoConciliadoBanco: number;
  saldoFinalLibros: number;
  depositosBancoNoRegistrados: number;
  cargosBancoNoRegistrados: number;
  saldoConciliadoLibros: number;
  diferenciaCuadre: number;
  isCuadrada: boolean;
  pendingBank: BankReconciliationResponse['statementLines'];
  pendingBooks: BankReconciliationResponse['bookMovements'];
}

export function computeDossierBankReconSummary(
  recon: BankReconciliationResponse
): DossierBankReconSummary {
  const pendingBank = recon.statementLines.filter((l) => !l.matchedMovementId);
  const pendingBooks = recon.bookMovements.filter((b) => !b.isMatched);

  const cargosBancoNoRegCents = pendingBank.reduce((s, l) => s + toCents(l.cargoBanco), 0);
  const depBancoNoRegCents = pendingBank.reduce((s, l) => s + toCents(l.abonoBanco), 0);
  const cargosTransitoCents = pendingBooks.reduce((s, b) => s + toCents(b.cargoContable), 0);
  const abonosTransitoCents = pendingBooks.reduce((s, b) => s + toCents(b.abonoContable), 0);

  const hasCapturedBankBalance =
    recon.summary.saldoBancoCierre !== null && recon.summary.saldoBancoCierre !== undefined;
  const saldoBancoCents = toCents(recon.summary.saldoBancoCierre ?? 0);
  const conciliadoBancoCents = saldoBancoCents + cargosTransitoCents - abonosTransitoCents;

  const saldoLibrosCents = toCents(recon.summary.saldoFinalLibros);
  const conciliadoLibrosCents = saldoLibrosCents + depBancoNoRegCents - cargosBancoNoRegCents;
  const diffCents = hasCapturedBankBalance ? conciliadoBancoCents - conciliadoLibrosCents : 0;

  return {
    recon,
    hasCapturedBankBalance,
    saldoEstadoCuenta: fromCents(saldoBancoCents),
    cargosContablesEnTransito: fromCents(cargosTransitoCents),
    abonosContablesEnTransito: fromCents(abonosTransitoCents),
    saldoConciliadoBanco: fromCents(conciliadoBancoCents),
    saldoFinalLibros: fromCents(saldoLibrosCents),
    depositosBancoNoRegistrados: fromCents(depBancoNoRegCents),
    cargosBancoNoRegistrados: fromCents(cargosBancoNoRegCents),
    saldoConciliadoLibros: fromCents(conciliadoLibrosCents),
    diferenciaCuadre: fromCents(diffCents),
    isCuadrada: hasCapturedBankBalance && diffCents === 0,
    pendingBank,
    pendingBooks
  };
}

export function buildConciliacionBancariaSheetData(
  recons: readonly BankReconciliationResponse[],
  company: Company,
  year: number,
  period: number,
  mesLabel: string,
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  const cutoff = formatBalanceCutoffLabel(year, period, mesLabel);
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';
  const rows: SheetData = [
    [xStr(`${firmHeader} — CONCILIACIÓN BANCARIA BILATERAL Y PARTIDAS EN TRÁNSITO`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | ${cutoff}`, true)],
    [xStr('Resumen Bilateral (Banco vs. Libros) y Partidas Pendientes • Cifras en MXN')],
    []
  ];

  for (const recon of recons) {
    const s = computeDossierBankReconSummary(recon);
    rows.push(
      [xStr(`CUENTA BANCARIA: ${recon.account.code} — ${recon.account.name}`, true)],
      [
        { value: 'Sección Bilateral', fontWeight: 'bold' },
        { value: 'Concepto', fontWeight: 'bold' },
        { value: 'Importe MXN', fontWeight: 'bold', align: 'right' },
        { value: 'Estatus / Referencia', fontWeight: 'bold' },
        { value: 'Fecha', fontWeight: 'bold' },
        { value: 'Importe Detalle MXN', fontWeight: 'bold', align: 'right' }
      ],
      [xStr('Lado Banco'), xStr('Saldo Final Estado de Cuenta'), xNum(s.saldoEstadoCuenta), xStr(s.hasCapturedBankBalance ? 'Capturado' : 'Pendiente captura'), xStr(''), xStr('')],
      [xStr('Lado Banco'), xStr('(+) Depósitos en Tránsito (Cargos Libros)'), xNum(s.cargosContablesEnTransito), xStr(`${s.pendingBooks.length} movs. libros`), xStr(''), xStr('')],
      [xStr('Lado Banco'), xStr('(-) Cheques / Pagos en Tránsito (Abonos Libros)'), xNum(-s.abonosContablesEnTransito), xStr(''), xStr(''), xStr('')],
      [xStr('Lado Banco', true), xStr('(=) Saldo Conciliado según Banco', true), xNum(s.saldoConciliadoBanco, true), xStr(''), xStr(''), xStr('')],
      [xStr('Lado Libros'), xStr('Saldo Final en Libros Contables'), xNum(s.saldoFinalLibros), xStr(`${recon.summary.movimientosConciliados} conciliados`), xStr(''), xStr('')],
      [xStr('Lado Libros'), xStr('(+) Depósitos en Banco No Registrados'), xNum(s.depositosBancoNoRegistrados), xStr(`${s.pendingBank.length} movs. banco`), xStr(''), xStr('')],
      [xStr('Lado Libros'), xStr('(-) Cargos / Comisiones Banco No Registrados'), xNum(-s.cargosBancoNoRegistrados), xStr(''), xStr(''), xStr('')],
      [xStr('Lado Libros', true), xStr('(=) Saldo Conciliado según Libros', true), xNum(s.saldoConciliadoLibros, true), xStr(s.isCuadrada ? 'CUADRADA' : s.hasCapturedBankBalance ? 'CON DIFERENCIA' : 'SIN SALDO BANCO'), xStr(''), xStr('')],
      [xStr('Diferencia', true), xStr('Diferencia Bilateral (Banco - Libros)', true), xNum(s.diferenciaCuadre, true), xStr(''), xStr(''), xStr('')]
    );

    if (s.pendingBank.length > 0 || s.pendingBooks.length > 0) {
      rows.push([xStr('PARTIDAS EN TRÁNSITO / PENDIENTES', true), xStr('Concepto / Descripción', true), xStr('Cargo MXN', true), xStr('Ref. / Póliza', true), xStr('Fecha', true), xStr('Abono MXN', true)]);
      for (const l of s.pendingBank) {
        rows.push([xStr('Banco No Reg.'), xStr(l.descripcion), xNum(l.cargoBanco), xStr(l.referencia), xStr(l.fecha), xNum(l.abonoBanco)]);
      }
      for (const b of s.pendingBooks) {
        rows.push([xStr('Libros Tránsito'), xStr(b.concepto), xNum(b.cargoContable), xStr(b.polizaFolio), xStr(b.fecha), xNum(b.abonoContable)]);
      }
    }
    rows.push([]);
  }
  rows.push(...buildSignatureFooterRows(branding));
  return rows;
}

export function buildConciliacionBancariaCsvRows(
  recons: readonly BankReconciliationResponse[]
): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = [];
  for (const recon of recons) {
    const s = computeDossierBankReconSummary(recon);
    const cta = `${recon.account.code} ${recon.account.name}`;
    rows.push(
      [cta, 'BILATERAL_BANCO', 'Saldo Final Estado de Cuenta', '', '', s.saldoEstadoCuenta, 0],
      [cta, 'BILATERAL_BANCO', '(+) Depósitos en Tránsito (Libros)', '', '', s.cargosContablesEnTransito, 0],
      [cta, 'BILATERAL_BANCO', '(-) Pagos en Tránsito (Libros)', '', '', 0, s.abonosContablesEnTransito],
      [cta, 'BILATERAL_BANCO', '(=) Saldo Conciliado Banco', '', '', s.saldoConciliadoBanco, 0],
      [cta, 'BILATERAL_LIBROS', 'Saldo Final en Libros', '', '', s.saldoFinalLibros, 0],
      [cta, 'BILATERAL_LIBROS', '(+) Depósitos Banco No Registrados', '', '', s.depositosBancoNoRegistrados, 0],
      [cta, 'BILATERAL_LIBROS', '(-) Cargos Banco No Registrados', '', '', 0, s.cargosBancoNoRegistrados],
      [cta, 'BILATERAL_LIBROS', '(=) Saldo Conciliado Libros', '', '', s.saldoConciliadoLibros, 0],
      [cta, 'DIFERENCIA', 'Diferencia Bilateral', '', '', s.diferenciaCuadre, 0]
    );
    for (const l of s.pendingBank) {
      rows.push([cta, 'TRANSITO_BANCO', l.descripcion, l.referencia, l.fecha, l.cargoBanco, l.abonoBanco]);
    }
    for (const b of s.pendingBooks) {
      rows.push([cta, 'TRANSITO_LIBROS', b.concepto, b.polizaFolio, b.fecha, b.cargoContable, b.abonoContable]);
    }
  }
  return rows;
}
