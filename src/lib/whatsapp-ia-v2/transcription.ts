// Server-side transcription adapter for an already authorized recording.
// No download, persistence, customer lookup or WhatsApp sending.
export type TranscriptionOptions = { apiKey: string; fetcher?: typeof fetch; model?: string };
const formats: Record<string, string> = {
  "audio/ogg": "ogg", "audio/opus": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm", "audio/flac": "flac",
};
const MAX_BYTES = 16 * 1024 * 1024;
export async function transcribeRecording(recording: Blob, options: TranscriptionOptions): Promise<string> {
  const mime = recording.type.toLowerCase().split(";")[0].trim();
  const extension = formats[mime];
  if (!extension || recording.size <= 0 || recording.size > MAX_BYTES)
    throw new Error("unsupported_recording");
  if (!options.apiKey.trim()) throw new Error("transcription_not_configured");
  const form = new FormData();
  form.append("file", recording, "recording." + extension);
  const model = options.model?.trim() || "gpt-transcribe";
  form.append("model", model);
  if (model === "gpt-transcribe" || model.startsWith("gpt-transcribe-")) {
    form.append("languages[]", "pt");
    form.append("prompt", "Conversa comercial em português brasileiro sobre refeições congeladas. Transcreva fielmente, sem completar informações ausentes.");
    for (const keyword of ["SaborosaMente", "marmitas", "São Bento do Sul", "Rio Negrinho", "Corupá", "Campo Alegre", "Piên", "Mafra", "Rio Negro"]) form.append("keywords[]", keyword);
  } else {
    form.append("language", "pt");
  }
  const response = await (options.fetcher ?? fetch)("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST", headers: { Authorization: "Bearer " + options.apiKey },
    body: form, signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error("transcription_http_" + response.status);
  const result = await response.json();
  if (typeof result.text !== "string" || !result.text.trim() || result.text.length > 10_000)
    throw new Error("transcription_invalid");
  return result.text.trim();
}
