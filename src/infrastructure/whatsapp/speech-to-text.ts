import type { SpeechToTextProvider } from "@/application/ports/speech-to-text";
import type { WhatsAppConfig } from "./whatsapp-cloud";

const MAX_BYTES = 10 * 1024 * 1024;
const GRAPH_API = "https://graph.facebook.com/v27.0";

export const cleanAudioMime = (mime: string) => mime.split(";")[0].trim().toLowerCase();

export async function downloadAudio(config: WhatsAppConfig, mediaId: string, fetchImpl = fetch) {
  if (!/^\d+$/.test(mediaId)) throw new Error("Media ID inválido");
  const headers = { Authorization: `Bearer ${config.token}` };
  const signal = AbortSignal.timeout(15_000);
  const meta = await fetchImpl(`${config.apiUrl ?? GRAPH_API}/${mediaId}`, { headers, signal });
  if (!meta.ok) throw new Error("No se pudo consultar el audio");
  const { url, mime_type, file_size } = await meta.json() as { url: string; mime_type: string; file_size: number };
  const mimeType = cleanAudioMime(mime_type);
  if (!mimeType.startsWith("audio/") || !url || file_size > MAX_BYTES) throw new Error("Audio incompatible");
  const response = await fetchImpl(url, { headers, signal });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("No se pudo descargar el audio");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) throw new Error("Audio demasiado grande");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return { audio: Buffer.concat(chunks), mimeType };
}

export class GeminiSpeechToText implements SpeechToTextProvider {
  constructor(private readonly key: string, private readonly model: string, private readonly fetchImpl = fetch) {}

  async transcribe(audio: Buffer, mime: string): Promise<string> {
    const response = await this.fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": this.key, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ contents: [{ parts: [
        { text: "Transcribe literalmente en español, únicamente el texto transcrito, sin explicaciones ni comillas. Vocabulario: D'Luis Barbershop, Luis, Keyler, Miguel, Jessi, fade, clásico, diseño, botox capilar, cepillado, corte de mujer, al paso, en espera." },
        { inlineData: { mimeType: cleanAudioMime(mime), data: audio.toString("base64") } },
      ] }] }),
    });
    if (!response.ok) throw new Error("Falló la transcripción");
    const result = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    return result.candidates?.[0]?.content?.parts?.map(({ text }) => text ?? "").join(" ").trim() ?? "";
  }
}

export function readSpeechToText(env: Record<string, string | undefined>): SpeechToTextProvider | null {
  if ((env.STT_PROVIDER ?? "gemini") !== "gemini" || !env.STT_API_KEY || !env.STT_MODEL) return null;
  return new GeminiSpeechToText(env.STT_API_KEY, env.STT_MODEL);
}
