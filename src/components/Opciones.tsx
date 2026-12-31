import { WHATSAPP_COUNTRY_CODES } from '../shared/phone-utils';
import type { BusinessSegment } from '../shared/types';

type CatalogItem = Pick<BusinessSegment, 'id' | 'code' | 'name'>;

export function opcionesDeCatalogo(items: readonly CatalogItem[], value: 'id' | 'code') {
  return items.map((item) => (
    <option key={item.id} value={item[value]}>{item.code} — {item.name}</option>
  ));
}

export function opcionesDeSegmentoConEstado(segments: readonly BusinessSegment[]) {
  return segments.map((seg) => (
    <option key={seg.id} value={seg.id}>{seg.code} — {seg.name}{!seg.isActive ? ' (Inactivo)' : ''}</option>
  ));
}

export function opcionesDeEjercicio(years: readonly number[]) {
  return years.map((year) => <option key={year} value={year}>{year}</option>);
}

export function opcionesDeWhatsApp() {
  return WHATSAPP_COUNTRY_CODES.map(({ code, label }) => <option key={code} value={code}>{label}</option>);
}
