// FT232R 搭載の USB-DMX ケーブルへ全チャンネルの値を送り続け、ブラウザのフェーダーから値を変えられるようにする。
// 使い方: nr start → http://localhost:5173
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { SerialPort } from "serialport";
import { EFFECT_NAMES, render } from "./effects.mjs";

const FTDI_VENDOR_ID = "0403";
const FRAME_INTERVAL_MS = 25;
const HTTP_PORT = 5173;
// 器具の台数と、1台あたりのチャンネル幅（7ch モードなら 7）。演出は各器具の CH1〜4 だけを書き換える
const FIXTURE_COUNT = Number(process.env.DMX_FIXTURES ?? 8);
const FIXTURE_CHANNELS = Number(process.env.DMX_STRIDE ?? 7);
const CHANNEL_COUNT = Math.max(16, FIXTURE_COUNT * FIXTURE_CHANNELS);

const values = new Array(CHANNEL_COUNT).fill(0);
const effect = { name: "manual", speed: 0.5, color: [255, 0, 0], brightness: 1 };

const ports = await SerialPort.list();
const info = ports.find((p) => p.vendorId?.toLowerCase() === FTDI_VENDOR_ID);
if (!info) {
  console.error("FTDI のシリアルポートが見つからない");
  process.exit(1);
}

const port = new SerialPort({
  path: info.path,
  baudRate: 250000,
  dataBits: 8,
  stopBits: 2,
  parity: "none",
});
await new Promise((resolve, reject) => port.once("open", (e) => (e ? reject(e) : resolve())));

const call = (method, ...args) =>
  new Promise((resolve, reject) =>
    port[method](...args, (e) => (e ? reject(e) : resolve())),
  );
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Break/MAB は PC 側で作る（Open DMX 方式）。ms 精度で粗いが、規格の下限は超える
async function sendFrame(channels) {
  const frame = Buffer.alloc(513); // スタートコード 0x00 + 512ch
  channels.forEach((v, i) => (frame[1 + i] = v));
  await call("set", { brk: true });
  await sleep(1);
  await call("set", { brk: false });
  await call("write", frame);
  await call("drain");
}

function buildFrame(t) {
  const frame = [...values];
  if (effect.name === "manual") return frame;
  for (let i = 0; i < FIXTURE_COUNT; i++) {
    const base = i * FIXTURE_CHANNELS;
    frame[base] = 255;
    frame.splice(base + 1, 3, ...render(effect, t, i, FIXTURE_COUNT));
  }
  return frame;
}

const html = await readFile(new URL("./index.html", import.meta.url), "utf8");

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(html);
  } else if (req.method === "GET" && req.url === "/api/state") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ values, effect, effectNames: EFFECT_NAMES }));
  } else if (req.method === "PUT" && req.url === "/api/effect") {
    let body = "";
    for await (const chunk of req) body += chunk;
    Object.assign(effect, JSON.parse(body));
    res.end();
  } else if (req.method === "PUT" && req.url === "/api/values") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const next = JSON.parse(body);
    next.forEach((v, i) => {
      if (i < CHANNEL_COUNT) values[i] = Math.max(0, Math.min(255, Math.round(v)));
    });
    res.end();
  } else {
    res.statusCode = 404;
    res.end();
  }
});
server.listen(HTTP_PORT, "127.0.0.1", () =>
  console.log(`${info.path} へ送信中: http://localhost:${HTTP_PORT}  (Ctrl+C で消灯して終了)`),
);

let running = true;
process.on("SIGINT", () => (running = false));

while (running) {
  await sendFrame(buildFrame(performance.now() / 1000));
  await sleep(FRAME_INTERVAL_MS);
}

// 終了時に最後の値が残ると点きっぱなしになるので、消灯フレームを数回送る
for (let i = 0; i < 5; i++) {
  await sendFrame(new Array(CHANNEL_COUNT).fill(0));
  await sleep(FRAME_INTERVAL_MS);
}
await call("close");
server.close();
