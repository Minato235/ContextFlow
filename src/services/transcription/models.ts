export const TRANSCRIPTION_MODEL_KEY = "cueflick.transcription.model";
export type TranscriptionModel = "tiny" | "base";

export function transcriptionModel(value: unknown): TranscriptionModel {
  return value === "base" ? "base" : "tiny";
}

export function modelLabel(model: TranscriptionModel): string {
  return model === "base" ? "Whisper Base q8" : "Whisper Tiny q8";
}
