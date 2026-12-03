/** Enlace a Google Maps: el exacto si lo hay; si no, la búsqueda por dirección. */
export function mapsHref({ address, mapsUrl }: { address?: string; mapsUrl?: string }): string | undefined {
  if (mapsUrl) return mapsUrl;
  return address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : undefined;
}
