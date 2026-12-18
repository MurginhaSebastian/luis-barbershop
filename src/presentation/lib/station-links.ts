import type { StationProfile } from "@/application/ports/repositories/station-repository";
import { stationBookingMessage } from "@/core/entities/station";
import { whatsappLink } from "./whatsapp";

export function stationLinks(siteUrl: string, officialNumber: string | null, profile: StationProfile) {
  if (!officialNumber || !profile.slug) return null;
  const publicLink = new URL("/", siteUrl);
  publicLink.searchParams.set(profile.area === "SPA" ? "profesional" : "barbero", profile.slug);
  return {
    publicLink: publicLink.href,
    whatsapp: whatsappLink(officialNumber, stationBookingMessage(profile.name, profile.area)),
  };
}
