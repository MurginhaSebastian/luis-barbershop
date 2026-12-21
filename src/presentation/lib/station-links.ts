import type { StationProfile } from "@/application/ports/repositories/station-repository";
import { stationBookingMessage } from "@/core/entities/station";
import { normalizePhone } from "@/core/entities/customer";
import { whatsappLink } from "./whatsapp";

export function stationLinks(officialNumber: string | null, profile: StationProfile) {
  if (!officialNumber || !/^\+?[\d\s()-]+$/.test(officialNumber.trim())) return null;
  const normalized = normalizePhone(officialNumber);
  if (!/^[1-9]\d{7,14}$/.test(normalized)) return null;
  return { whatsapp: whatsappLink(normalized, stationBookingMessage(profile.name, profile.area)) };
}
