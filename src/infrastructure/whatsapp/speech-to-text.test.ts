import { expect, test, vi } from "vitest";
import { GeminiSpeechToText, readSpeechToText } from "./speech-to-text";

test("envía el audio normalizado y la clave exclusivamente en el header", async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ candidates: [{ content: { parts: [{ text: "fade" }] } }] }));
  expect(await new GeminiSpeechToText("secreto", "gemini-flash", fetchImpl).transcribe(Buffer.from("x"), "audio/ogg; codecs=opus")).toBe("fade");
  const [url, options] = fetchImpl.mock.calls[0];
  expect(url).not.toContain("secreto");
  expect(options?.headers).toMatchObject({ "x-goog-api-key": "secreto" });
  expect(options?.body).toContain('"mimeType":"audio/ogg"');
});

test("configuración incompleta y respuesta vacía", async () => {
  expect(readSpeechToText({ STT_API_KEY: "k" })).toBeNull();
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}));
  expect(await new GeminiSpeechToText("k", "m", fetchImpl).transcribe(Buffer.from("x"), "audio/ogg")).toBe("");
  fetchImpl.mockResolvedValue(new Response(null, { status: 502 }));
  await expect(new GeminiSpeechToText("k", "m", fetchImpl).transcribe(Buffer.from("x"), "audio/ogg")).rejects.toThrow();
});
