import { toDataURL } from "qrcode";

export function stationQr(url: string): Promise<string> {
  return toDataURL(url, { width: 640, margin: 4, errorCorrectionLevel: "M" });
}
