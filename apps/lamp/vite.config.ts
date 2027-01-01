import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { uiPlugin } from "../../packages/ui/src/vite-plugin.ts";

const fromHere = (file: string) => path.resolve(import.meta.dirname, file);

export default defineConfig({
  plugins: [react(), uiPlugin()],
  resolve: {
    alias: {
      "@wendoo/docs": fromHere("../../packages/docs/src"),
      "@wendoo/ui": fromHere("../../packages/ui/src"),
    },
  },
  optimizeDeps: {
    exclude: ["@wendoo/core"],
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 8000,
    rollupOptions: {
      input: [fromHere("index.html"), fromHere("vscode.html")],
    },
  },
});
