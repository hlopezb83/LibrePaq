import { encryptPrivateKeyIfConfigured, parseAndDecryptFiel } from './crypto-helpers.ts';
import type { SatRequestPayload, SupabaseClient } from './sat-client.ts';

export type StoreFielServiceResult =
  | {
      ok: true;
      status: 200;
      message: string;
      fielStatus: {
        companyId: string;
        hasCredentials: true;
        hasPrivateKey: true;
        rfcTitular: string;
        nombreTitular: string;
        numeroSerieCertificado: string;
        validFrom: string;
        validTo: string;
        isExpired: boolean;
        sha1Fingerprint: string;
        updatedAt: string;
      };
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export async function storeFielCredentials(
  supabase: SupabaseClient,
  payload: SatRequestPayload
): Promise<StoreFielServiceResult> {
  if (!payload.passphrase || payload.passphrase.trim().length === 0) {
    return { ok: false, status: 400, error: 'Debes ingresar la contraseña de la e.firma' };
  }

  let cerBase64 = payload.cerBase64;
  let keyBase64 = payload.keyBase64;

  if (!cerBase64 || !keyBase64) {
    const { data: existing } = await supabase
      .from('fiel_credentials')
      .select('cer_base64, key_base64')
      .eq('company_id', payload.companyId)
      .maybeSingle();

    if (existing) {
      cerBase64 = cerBase64 || existing.cer_base64;
      keyBase64 = keyBase64 || existing.key_base64;
    }
  }

  if (!cerBase64 || !keyBase64) {
    return {
      ok: false,
      status: 400,
      error: 'No se encontraron los archivos .cer y .key. Selecciona ambos archivos en el formulario.'
    };
  }

  // P0-02: el RFC autoritativo es el de la empresa en BD, nunca el enviado por el cliente.
  const { data: companyRow } = await supabase
    .from('companies')
    .select('rfc')
    .eq('id', payload.companyId)
    .maybeSingle();
  const companyRfc = String(companyRow?.rfc || '').trim().toUpperCase();
  if (!companyRfc) {
    return { ok: false, status: 400, error: 'No se encontró el RFC de la empresa para validar la e.firma.' };
  }

  let fielData;
  try {
    fielData = parseAndDecryptFiel({
      cerBase64,
      keyBase64,
      passphrase: payload.passphrase,
      fallbackName: payload.companyName
    });
  } catch (fielErr: unknown) {
    const msg = fielErr instanceof Error ? fielErr.message : String(fielErr);
    return { ok: false, status: 400, error: msg };
  }

  if (String(fielData.rfcTitular || '').trim().toUpperCase() !== companyRfc) {
    return {
      ok: false,
      status: 400,
      error: `El RFC de la e.firma (${fielData.rfcTitular}) no coincide con el RFC de la empresa (${companyRfc}).`
    };
  }

  const storedPrivateKeyPem = await encryptPrivateKeyIfConfigured(fielData.privateKeyPem);
  const nowIso = new Date().toISOString();
  const { error: upsertErr } = await supabase.from('fiel_credentials').upsert(
    {
      company_id: payload.companyId,
      rfc_titular: fielData.rfcTitular,
      nombre_titular: fielData.nombreTitular,
      numero_serie: fielData.numeroSerie,
      valid_from: fielData.validFrom,
      valid_to: fielData.validTo,
      sha1_fingerprint: fielData.sha1Fingerprint,
      cer_base64: fielData.certificateBase64,
      key_base64: keyBase64.replace(/\s+/g, ''),
      private_key_pem: storedPrivateKeyPem,
      has_private_key: true,
      encryption_version: 'aes-256-gcm-v1',
      updated_at: nowIso
    },
    { onConflict: 'company_id' }
  );

  if (upsertErr) {
    return { ok: false, status: 500, error: `Error en base de datos: ${upsertErr.message}` };
  }

  return {
    ok: true,
    status: 200,
    message: `e.firma autorizada exitosamente para ${fielData.rfcTitular} (${fielData.nombreTitular}). Llave privada lista para descargas SAT.`,
    fielStatus: {
      companyId: payload.companyId,
      hasCredentials: true,
      hasPrivateKey: true,
      rfcTitular: fielData.rfcTitular,
      nombreTitular: fielData.nombreTitular,
      numeroSerieCertificado: fielData.numeroSerie,
      validFrom: fielData.validFrom,
      validTo: fielData.validTo,
      isExpired: fielData.isExpired,
      sha1Fingerprint: fielData.sha1Fingerprint,
      updatedAt: nowIso
    }
  };
}
