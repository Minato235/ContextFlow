import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sidepanel: resolve(__dirname, "sidepanel.html"),
        offscreen: resolve(__dirname, "offscreen.html"),
        microphone: resolve(__dirname, "microphone.html"),
        "audio-meter": resolve(__dirname, "src/offscreen/audio-meter.ts"),
        background: resolve(__dirname, "src/background/index.ts"),
        "transcription-worker": resolve(__dirname, "src/offscreen/transcription-worker.ts"),
      },
      output: {
        entryFileNames: "scripts/[name].js",
        chunkFileNames: "scripts/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
