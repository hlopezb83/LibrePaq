import { expect, spyOn } from 'bun:test';
import { conPantalla, type Pantalla } from './piloto-dom';
import * as review from '../src/lib/bank-review';
import * as files from '../src/lib/formatters';
import { getRequiredSupabase } from '../src/lib/supabase';
import type { BankDocument } from '../src/lib/librecarga/recepcion-bancaria';
import { pdfSupport } from '../supabase/functions/librecarga/pdf';

const id = crypto.randomUUID(), bankId = crypto.randomUUID();
export const scope = { company: 'empresa-local', actor: 'titular-local', year: 2026, month: 9 };
export const pdf = new Blob(['%PDF-1.7\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\nstartxref\n9\n%%EOF\n'],
  { type: 'application/pdf' });
const support = (await pdfSupport(pdf))!;
const objectName = crypto.randomUUID() + '/' + id + '/' + support.slice(7) + '.pdf';
export const original: BankDocument = {
  id, version: 1, company: scope.company, bankId, bank: 'BASE', last4: '0123', currency: 'USD', support, objectName,
  from: '2026-09-01', to: '2026-09-30', status: 'received', receivedAt: '2026-10-01T15:00:01.125-06:00',
  count: 0, opening: null, closing: null, posted: 0, accountId: null, accountCode: null,
  canImport: false, integrated: false, hasMapping: false,
};
export const verified: BankDocument = { ...original, version: 2, status: 'verified', count: 1, opening: 40, closing: 31 };
export const valid: BankDocument = { ...verified, hasMapping: true, canImport: true, accountId: 'id-aux', accountCode: '102-01-005' };
export const integrated: BankDocument = { ...valid, integrated: true, canImport: false };
export const line = { id: crypto.randomUUID(), date: '2026-09-20', amount: -9, description: 'Flete local', reference: 'RC-1', page: 3 };
export const ack = { company: valid.company, accountId: valid.accountId, support, id, version: valid.version, count: 1 };
export function button(p: Pantalla, label: string) {
  const b = Array.from(p.root.querySelectorAll('button')).find(x => x.textContent?.trim() === label);
  if (!b) throw Error('Falta el control ' + label + ' en ' + p.root.textContent);
  return b;
}
export function visible(p: Pantalla, text: string) {
  return p.esperar(() => !!p.root.textContent?.includes(text));
}

interface Reply { data: unknown; error?: { code: string; message: string } }
type Request = Record<string, unknown>;
type Fake = {
  rows: unknown[];
  detail?: unknown;
  calls: Request[];
  writes: Request[];
  send: () => Promise<Reply>;
  allow: boolean;
  downloads: Array<{ name: string; content: string }>;
};
export async function operate(run: (p: Pantalla, f: Fake) => Promise<void>) {
  const f: Fake = {
    rows: [original, verified], calls: [], writes: [], downloads: [], allow: true,
    send: async () => ({ data: ack }),
  };
  const mode = spyOn(review, 'checkReviewMode').mockReturnValue(true);
  const access = spyOn(review, 'reviewAccess').mockImplementation(async () => ({ bank: f.allow, review: false, legacy: false }));
  const db = getRequiredSupabase();
  const blobs = spyOn(files, 'downloadBlobFile').mockImplementation((name, content) => {
    f.downloads.push({ name, content: String(content) });
  });
  const storage = spyOn(db.storage, 'from').mockImplementation((() => ({ download: () => ({ data: pdf }) })) as never);
  const rpc = spyOn(db, 'rpc').mockImplementation(((name: string, args: Request) => {
    if (name === 'erp27_import_statement') {
      f.writes.push(args);
      return f.send();
    }
    expect(name).toBe('erp27_inbox_statements');
    f.calls.push(args);
    const data = args.p_id ? f.detail ?? [{ ...verified, lines: [line] }] : f.rows;
    return { abortSignal: () => Promise.resolve({ data }) };
  }) as never);
  try {
    await conPantalla(p => run(p, f));
  } finally {
    rpc.mockRestore(); storage.mockRestore(); blobs.mockRestore(); mode.mockRestore(); access.mockRestore();
  }
}
