import path from "node:path";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { logger } from "hono/logger";
import { createApp } from "./app.ts";

const root = path.resolve(import.meta.dirname, "../../..");

const api = createApp({
  workspace: process.env.TEXTALIVE_WORKSPACE ?? path.join(root, "workspace"),
  aiUrl: process.env.TEXTALIVE_AI_URL ?? "http://127.0.0.1:8001",
  // パッケージ化したアプリは、フロントエンドを server と別の場所に置く
  frontendDist: process.env.TEXTALIVE_FRONTEND_DIST ?? path.join(root, "frontend", "dist"),
});

// リクエストのログは、テストの出力を増やさないよう、createApp ではなくここで付ける
const app = new Hono().use(logger()).route("/", api);

serve({ fetch: app.fetch, hostname: "127.0.0.1", port: Number(process.env.TEXTALIVE_PORT ?? 8000) }, ({ port }) => {
  console.log(`http://127.0.0.1:${port}`);
});
