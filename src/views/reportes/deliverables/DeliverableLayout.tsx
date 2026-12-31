import type { ReactNode } from 'react';
import type { Company } from '../../../shared/types';
import { c105, c107, c115, c158, c30, c37, c38, c47, c77, c8, c88 } from '../../../components/ui/cls';

interface DeliverableSignaturesBlockProps {
  preparerName?: string;
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
}

export interface DeliverableInfo extends DeliverableSignaturesBlockProps {
  company: Company;
  year: number;
  period: number;
  mesNombre: string;
  firmName: string;
  logoDataUrl?: string;
  issuanceCity?: string;
  issuanceDate: string;
  selectedSegmentLabel?: string | null;
}

interface HeaderProps {
  info: DeliverableInfo;
  code: 'BCX' | 'NIF' | 'SIT' | 'BAL' | 'FIS' | 'RES';
  title: string;
  afterRfc?: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
}

export function DeliverableHeader({ info, code, title, afterRfc, detail, children }: HeaderProps) {
  const { company, year, period, firmName, logoDataUrl, issuanceCity, issuanceDate, selectedSegmentLabel } = info;
  const segment = selectedSegmentLabel && (
    <> • <strong className={detail ? 'text-blue-900' : 'font-sans text-blue-900'}>Segmento: {selectedSegmentLabel}</strong></>
  );

  return (
    <div className={c30}>
      <div className={c115}>
        {logoDataUrl && (
          <img src={logoDataUrl} alt={`Logo ${firmName}`} width={160} height={48} loading="lazy" className={c105} />
        )}
        <div className="min-w-0 flex-1">
          <div className={code === 'RES' ? 'text-[11px] font-bold uppercase tracking-widest text-slate-600' : c47}>
            {firmName}
          </div>
          <h2 className={c37}>{company.name}</h2>
          <div className={code === 'FIS' ? `${c158} break-words` : c158}>
            RFC: <span className={c38}>{company.rfc}</span> • {afterRfc ?? company.regimenFiscal}
            {!detail && segment}
          </div>
          <div className={c107}>{title}</div>
          {detail && <div className={c8}>{detail}{segment}</div>}
        </div>
      </div>
      <div className={code === 'FIS' ? `${c77} whitespace-nowrap` : c77}>
        <div>Folio: DOC-{code}-{year}-{String(period).padStart(2, '0')}</div>
        <div>{issuanceCity ? `${issuanceCity}, ` : ''}{issuanceDate}</div>
        {children}
      </div>
    </div>
  );
}

export function FirmasEstado({ sig, companyName }: { sig: DeliverableSignaturesBlockProps; companyName: string }) {
  return [
    { name: sig.preparerName, role: 'Elaboró' },
    { name: sig.auditorName, role: `Revisó (${sig.auditorCedula})` },
    { name: sig.legalRepName || companyName, role: `Autorizó (${sig.legalRepTitle})` }
  ].map(({ name, role }) => (
    <div key={role} className="pt-8 border-t border-slate-400 max-w-xs mx-auto w-full">
      <div className={c38}>{name}</div>
      <div className={c88}>{role}</div>
    </div>
  ));
}

export function DeliverableSignaturesBlock({
  preparerName = 'Auxiliar Contable',
  auditorName,
  auditorCedula,
  legalRepName,
  legalRepTitle
}: DeliverableSignaturesBlockProps) {
  return (
    <div className="pt-8 border-t border-slate-300 grid grid-cols-1 sm:grid-cols-3 gap-6 text-center text-xs text-slate-600 avoid-page-break print-signatures">
      <div className="pt-6 border-t border-slate-400">
        <div className={c38}>{preparerName || 'Auxiliar Contable'}</div>
        <div className={c8}>Elaboró</div>
      </div>
      <div className="pt-6 border-t border-slate-400">
        <div className={c38}>{auditorName}</div>
        <div className={c8}>Revisó ({auditorCedula})</div>
      </div>
      <div className="pt-6 border-t border-slate-400">
        <div className={c38}>{legalRepName}</div>
        <div className={c8}>Autorizó ({legalRepTitle})</div>
      </div>
    </div>
  );
}
