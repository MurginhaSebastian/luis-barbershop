export interface SpeechToTextProvider {
  transcribe(audio: Buffer, mimeType: string): Promise<string>;
}
