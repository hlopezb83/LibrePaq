// Cuando el proveedor incluye varios motivos se muestra el primero de esta lista.
const authErrors: [string[], string][] = [
  [['invalid login', 'invalid credentials', 'invalid_grant'],
    'Correo o contraseña incorrectos. Si eres nuevo, pulsa «Crear Cuenta Gratis».'],
  [['user not found'],
    'No encontramos una cuenta registrada con ese correo electrónico.'],
  [['already registered', 'user already exists'],
    'Este correo ya tiene una cuenta registrada. Pulsa «Iniciar Sesión» o recupera tu contraseña.'],
  [['email not confirmed'],
    'Tu correo aún no ha sido verificado. Revisa tu bandeja de entrada o carpeta de Spam.'],
  [['signup disabled', 'signups not allowed'],
    'El registro de nuevas cuentas está temporalmente deshabilitado.'],
  [['same password', 'should be different'],
    'La nueva contraseña debe ser distinta a la contraseña actual.'],
  [['password should be at least', 'weak password', 'weak_password'],
    'Por seguridad fiscal, la contraseña debe tener al menos 6 caracteres.'],
  [['rate limit', 'too many requests', 'once every'],
    'Demasiados intentos seguidos. Por seguridad, espera 60 segundos antes de reintentar.'],
  [['invalid format', 'valid email'],
    'El formato de correo no es válido. Ingresa uno como contador@despacho.mx'],
  [['session missing', 'missing session'],
    'Tu sesión de recuperación expiró o no es válida. Solicita un nuevo enlace para restablecer tu contraseña.'],
  [['expired', 'invalid token', 'session_not_found'],
    'El enlace o sesión expiró. Inicia sesión o solicita un nuevo enlace.'],
  [['timeout', 'timed out', 'abort'],
    'La solicitud tardó demasiado. Verifica tu conexión e inténtalo de nuevo.'],
  [['network', 'failed to fetch'],
    'No se pudo conectar con el servidor. Revisa tu conexión a internet.'],
  [['popup closed', 'cancelled'],
    'El inicio de sesión con Google fue cancelado antes de completarse.'],
  [['supabase', 'not configured'],
    'El servicio de acceso en la nube no está disponible en este momento.']
];

export function translateAuthError(rawMessage: string): string {
  const message = rawMessage.toLowerCase();
  for (const [patterns, translation] of authErrors) {
    if (patterns.some(pattern => message.includes(pattern))) return translation;
  }
  return 'No pudimos completar tu solicitud en este momento. Verifica tus datos e inténtalo de nuevo.';
}
