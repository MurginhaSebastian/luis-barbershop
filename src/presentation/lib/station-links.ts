import type { StationProfile } from "@/application/ports/repositories/station-repository";
import { stationBookingMessage } from "@/core/entities/station";
import { whatsappLink } from "./whatsapp";

export function stationLinks(officialNumber: string | null, profile: StationProfile) {
  if (!officialNumber || !/^[1-9]\d{7,14}$/.test(officialNumber)) return null;
  return { whatsapp: whatsappLink(officialNumber, stationBookingMessage(profile.name, profile.area)) };
}
