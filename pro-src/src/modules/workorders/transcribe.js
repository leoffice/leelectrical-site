/** Swappable transcription. Phase 1 default reads a provided transcript or a test hook. */

export function createPassthroughTranscriber() {
  return {
    id: "passthrough",
    async transcribe({ mime, transcript, filename }) {
      const kind = String(mime || "");
      const isAudio = kind.startsWith("audio/") || kind.startsWith("video/");
      if (!isAudio) return "";
      const text = String(transcript || "").trim();
      if (text) return text;
      return `Transcript pending for ${filename || "recording"}`;
    },
  };
}
