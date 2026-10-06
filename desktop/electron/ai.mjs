// パッケージ化したアプリの AI 環境（backend/ai）。インストーラーには uv とコードだけを入れ、
// Python 環境（torch など）とモデルは、使うときにユーザーデータへ取得する。
// dev では task dev が ai を起動するので、ここは使わない。

import { app } from "electron";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const win = process.platform === "win32";
const resources = process.resourcesPath;
const aiDir = path.join(resources, "ai");
const uv = path.join(resources, "uv", win ? "uv.exe" : "uv");

const dataDir = () => path.join(app.getPath("userData"), "ai");
const venv = () => path.join(dataDir(), "venv");
const python = () => path.join(venv(), win ? "Scripts" : "bin", win ? "python.exe" : "python");
// 取得が済んだ印。依存（uv.lock）かモデルの取得（ml.py）が変わったら取得し直す
const marker = () => path.join(dataDir(), "ready.json");

// 取得と起動に共通の環境変数。取得したものがすべてユーザーデータの下に収まるようにする
function env() {
  return {
    ...process.env,
    UV_PROJECT_ENVIRONMENT: venv(),
    UV_PYTHON_INSTALL_DIR: path.join(dataDir(), "python"),
    // 同梱の uv が使う Python は、システムのものではなく uv が取得したものに揃える
    UV_PYTHON_PREFERENCE: "only-managed",
    TORCH_HOME: path.join(dataDir(), "models"),
    // プロジェクト自体はインストールせず、同梱のソースを直接読む（インストールにはビルドのための通信が要る）
    PYTHONPATH: path.join(aiDir, "src"),
    PYTHONUNBUFFERED: "1",
  };
}

// 取得中のプロセスと、起動した ai
let running = null;
let server = null;
let setupPromise = null;

// 出力を行に分けて渡す。進捗バーは \r で上書きされるので、\r も区切りにする
function run(command, args, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: env(), windowsHide: true });
    running = child;
    const tail = [];
    let rest = "";
    const onData = (chunk) => {
      const lines = (rest + chunk).split(/[\r\n]+/);
      rest = lines.pop() ?? "";
      for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
        tail.push(line);
        if (tail.length > 10) tail.shift();
        onLine(line);
      }
    };
    child.stdout.setEncoding("utf8").on("data", onData);
    child.stderr.setEncoding("utf8").on("data", onData);
    child.on("error", reject);
    child.on("close", (code) => {
      running = null;
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} が失敗しました（終了コード ${code}）\n${tail.join("\n")}`));
    });
  });
}

// アプリのバージョンは更新のたびに上がるとは限らないので、取得の内容を決めるファイルから求める
async function fingerprint() {
  const hash = createHash("sha256");
  for (const file of ["uv.lock", "src/textalive_backend/analysis/ml.py"]) hash.update(await readFile(path.join(aiDir, file)));
  return hash.digest("hex");
}

export async function isReady() {
  try {
    return JSON.parse(await readFile(marker(), "utf8")).fingerprint === (await fingerprint());
  } catch {
    return false;
  }
}

// port で ai を起動する。server は、この URL を TEXTALIVE_AI_URL で受け取っている
export function start(port) {
  if (server) return;
  server = spawn(python(), ["-m", "uvicorn", "textalive_backend.app:app", "--port", String(port)], {
    env: env(),
    stdio: "ignore",
    windowsHide: true,
  });
  // 取得したあとにユーザーが消すなどして起動できないときも、アプリは落とさない（使うときに、また取得を案内する）
  server.once("error", () => {
    server = null;
  });
  server.once("exit", () => {
    server = null;
  });
}

export function stop() {
  running?.kill();
  server?.kill();
}

async function waitForServer(port) {
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/openapi.json`);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error("AI 環境が起動しませんでした");
}

// Python 環境とモデルを取得して ai を起動する。取得済みの部分はすぐ終わるので、何度呼んでもよい。
// 進捗は onProgress({ label, percent })。percent は分からないとき null
export function setup(port, onProgress) {
  setupPromise ??= (async () => {
    await mkdir(dataDir(), { recursive: true });
    const report = (label) => (line) => {
      const percent = /(\d{1,3})%/.exec(line)?.[1];
      onProgress({ label: percent ? label : line.slice(0, 120), percent: percent ? Number(percent) : null });
    };
    onProgress({ label: "Python 環境を準備中（初回は数 GB の取得があります）", percent: null });
    await run(uv, ["sync", "--frozen", "--no-dev", "--no-install-project", "--project", aiDir], report("Python 環境を準備中"));
    onProgress({ label: "モデルを取得中", percent: null });
    let stage = "モデルを取得中";
    await run(python(), ["-m", "textalive_backend.analysis.ml", "prefetch"], (line) => {
      if (!/\d{1,3}%/.test(line)) stage = line;
      report(stage)(line);
    });
    await writeFile(marker(), JSON.stringify({ fingerprint: await fingerprint() }));
    start(port);
    await waitForServer(port);
  })().finally(() => {
    setupPromise = null;
  });
  return setupPromise;
}
