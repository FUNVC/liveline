import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";

const root = path.resolve(import.meta.dirname, "../../..");

const app = createApp({
  workspace: process.env.TEXTALIVE_WORKSPACE ?? path.join(root, "backend", "workspace"),
  aiUrl: process.env.TEXTALIVE_AI_URL ?? "http://127.0.0.1:8001",
  frontendDist: path.join(root, "frontend", "dist"),
});

serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 8000 }, ({ port }) => {
  console.log(`http://127.0.0.1:${port}`);
});
