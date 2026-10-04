import { resolve } from "node:path";
import { defineConfig } from "vite";

// 検証用の素材は media/ に置き、ルート直下の URL で配信する
export default defineConfig({
  publicDir: "media",
  server: { port: 5174, strictPort: true },
  build: {
    rollupOptions: {
      input: {
        controller: resolve(import.meta.dirname, "index.html"),
        output: resolve(import.meta.dirname, "output.html"),
      },
    },
  },
});
