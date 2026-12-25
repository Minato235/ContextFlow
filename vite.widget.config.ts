import { defineConfig } from "vite";

// Programmatic content scripts must be self-contained classic scripts.
export default defineConfig({
  publicDir: false,
  build: {
    emptyOutDir: false,
    lib: { entry: "src/widget/index.ts", name: "CueFlickWidget", formats: ["iife"], fileName: () => "scripts/widget.js" },
  },
});
