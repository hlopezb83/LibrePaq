const GUEST_DEMO_STORAGE_KEY = 'librepaq_guest_demo_active';

let guestDemoEnabled = false;

export function setGuestDemoMode(enabled: boolean): void {
  guestDemoEnabled = enabled;
  if (!enabled) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.removeItem(GUEST_DEMO_STORAGE_KEY);
    } catch {
      // Ignorar errores de almacenamiento en contextos restringidos
    }
  }
}

export function isGuestDemoMode(): boolean {
  if (guestDemoEnabled) return true;
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(GUEST_DEMO_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}
