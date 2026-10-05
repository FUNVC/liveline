import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  // 映像出力ウィンドウ用のページ（output.html）も一緒にビルドする
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        output: resolve(import.meta.dirname, "output.html"),
      },
    },
  },
});
