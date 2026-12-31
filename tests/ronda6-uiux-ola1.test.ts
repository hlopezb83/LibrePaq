import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getCompanyInitials } from '../src/components/company-switcher/companyThemes';
import { translateAuthError } from '../src/components/auth/authErrorTranslator';
import { extractCompanyFromCsfText } from '../src/shared/sat-csf-extractor';
import { fiscalBancosSearchSchema, reportesSearchSchema } from '../src/routerSearchSchemas';
import { parseNavTarget } from '../src/components/shell/parseNavTarget';
import { getQuickActionItems } from '../src/components/command-palette/commandPaletteQuickActions';

describe('Ronda 6 — Ola 1 UI/UX, Accesibilidad y Utilidades', () => {
  it('getCompanyInitials limpia prefijos [DEMO] / [EJEMPLO] en avatares', () => {
    expect(getCompanyInitials('[DEMO] Grupo Industrial del Norte')).toBe('GR');
    expect(getCompanyInitials('[EJEMPLO] Despacho Fiscal Alfa')).toBe('DE');
    expect(getCompanyInitials('[DEMO] [PRUEBA] Comercial Mexicana')).toBe('CO');
    expect(getCompanyInitials('Acme Contadores S.C.')).toBe('AC');
    expect(getCompanyInitials('')).toBe('EM');
  });

  it('translateAuthError traduce session missing y fallback genérico 100% al español', () => {
    const missing = translateAuthError('Auth session missing!');
    expect(missing.toLowerCase()).toContain('sesión');
    expect(missing.toLowerCase()).toContain('solicita un nuevo enlace');

    const fallback = translateAuthError('Unhandled internal upstream failure 502');
    expect(fallback).toBe(
      'No pudimos completar tu solicitud en este momento. Verifica tus datos e inténtalo de nuevo.'
    );
    expect(fallback).not.toContain('Unhandled');
  });

  it('los mensajes de acceso conservan las traducciones y la prioridad cuando coinciden dos motivos', () => {
    for (const [issue, fragment] of [
      ['Invalid_grant network', 'Correo o contraseña incorrectos'],
      ['User not found', 'No encontramos una cuenta'],
      ['User already exists', 'ya tiene una cuenta'],
      ['Email not confirmed', 'no ha sido verificado'],
      ['Signups not allowed', 'temporalmente deshabilitado'],
      ['Password should be different', 'debe ser distinta'],
      ['Weak_password', 'al menos 6 caracteres'],
      ['Only once every minute', 'espera 60 segundos'],
      ['Requires a valid email', 'formato de correo'],
      ['Missing session expired', 'sesión de recuperación'],
      ['Session_not_found', 'enlace o sesión expiró'],
      ['Network timed out', 'tardó demasiado'],
      ['Supabase failed to fetch', 'conectar con el servidor'],
      ['Popup closed', 'fue cancelado'],
      ['Not configured', 'servicio de acceso']
    ] as const) {
      expect(translateAuthError(issue)).toContain(fragment);
    }
  });

  it('extractCompanyFromCsfText retorna CP vacío "" cuando la CSF no trae Código Postal', () => {
    const csfSinCp = `
      SERVICIO DE ADMINISTRACIÓN TRIBUTARIA
      RFC: BBA830831LJ2
      Denominación/Razón Social: ASESORES CONTABLES DEL CENTRO
      Regímenes:
      Régimen General de Ley Personas Morales
    `;
    const result = extractCompanyFromCsfText(csfSinCp);
    expect(result).not.toBeNull();
    expect(result?.rfc).toBe('BBA830831LJ2');
    expect(result?.codigoPostal).toBe('');
  });

  it('esquemas Zod de ruta y parseNavTarget normalizan ?dossier sin comillas extra', () => {
    expect(reportesSearchSchema.parse({ tab: 'DOSSIER', dossier: '"true"' })).toEqual({
      tab: 'DOSSIER',
      dossier: 'true'
    });
    expect(fiscalBancosSearchSchema.parse({ tab: 'DIOT', ignored: 2 })).toEqual({
      tab: 'DIOT'
    });
    expect(parseNavTarget('/reportes?tab=DOSSIER&dossier=%22true%22')).toEqual({
      to: '/reportes',
      search: { tab: 'DOSSIER', dossier: 'true' }
    });
  });

  it('getQuickActionItems abre Dossier directamente con onOpenDeliverables cuando está disponible', () => {
    let routed = false;
    let openedDeliverables = false;
    const items = getQuickActionItems(
      'dossier',
      () => {
        routed = true;
      },
      undefined,
      undefined,
      () => {
        openedDeliverables = true;
      }
    );
    const dossierAction = items.find((i) => i.id === 'act-deliverables');
    expect(dossierAction).toBeDefined();
    dossierAction?.action();
    expect(openedDeliverables).toBe(true);
    expect(routed).toBe(false);
  });

  it('styles.css aplica table thead th, .erp-tabbar-wrap, foco oscuro y thumbs de 24px', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toContain('table thead th');
    expect(css).not.toMatch(/^table\s+th\s*\{/m);
    expect(css).toContain('.erp-tabbar-wrap [role="tablist"]');
    expect(css).toContain('.dark-focus-ring:focus-visible');
    expect(css).toContain('input[type="range"]::-webkit-slider-thumb');
    expect(css).toContain('input[type="range"]::-moz-range-thumb');
    expect(css).toContain('width: 24px;');
    expect(css).toContain('height: 24px;');
  });
});
