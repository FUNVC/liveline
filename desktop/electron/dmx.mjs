// DMX の送信プロセス（Electron の utility process）。操作画面から受け取った最新のフレームを、
// USB-DMX ケーブル（FTDI の FT232R）へ送り続ける。操作画面が一瞬止まっても、照明は直前の値を保つ。
// 受信: { type: "open" } / { type: "frame", data: Uint8Array(512) } / { type: "close" }
// 送信: { type: "opened" } / { type: "error", message }

import { SerialPort } from "serialport";

const FTDI_VENDOR_ID = "0403";
const FRAME_INTERVAL_MS = 25;
const SLOTS = 512;
// 閉じるとき、最後の値が残って点きっぱなしにならないよう、消灯のフレームを数回送る
const BLACKOUT_FRAMES = 5;

const parent = process.parentPort;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let port = null;
let latest = new Uint8Array(SLOTS);
let running = false;

const call = (method, ...args) =>
  new Promise((resolve, reject) => port[method](...args, (e) => (e ? reject(e) : resolve())));

// Break/MAB は PC 側で作る（Open DMX 方式）。ms 精度で粗いが、規格の下限は超える
async function sendFrame(channels) {
  const frame = Buffer.alloc(SLOTS + 1); // 先頭はスタートコード 0x00
  frame.set(channels.subarray(0, SLOTS), 1);
  await call("set", { brk: true });
  await sleep(1);
  await call("set", { brk: false });
  await call("write", frame);
  await call("drain");
}

async function open() {
  const ports = await SerialPort.list();
  const info = ports.find((p) => p.vendorId?.toLowerCase() === FTDI_VENDOR_ID);
  if (!info) throw new Error("USB-DMX ケーブル（FTDI）が見つかりません");
  port = new SerialPort({ path: info.path, baudRate: 250000, dataBits: 8, stopBits: 2, parity: "none", autoOpen: false });
  await new Promise((resolve, reject) => port.open((e) => (e ? reject(e) : resolve())));
  // ケーブルが抜けたことを、次の送信の失敗を待たずに知らせる。error は受け手がないと例外でプロセスごと落ちる。
  // こちらから閉じたときの close も届くが、親はそのとき、もうこのプロセスの知らせを受けない
  port.on("error", (e) => fail(`DMX の送信に失敗しました: ${e.message}`));
  port.on("close", () => fail("USB-DMX ケーブルとの接続が切れました"));
}

function fail(message) {
  running = false;
  parent.postMessage({ type: "error", message });
}

async function loop() {
  running = true;
  try {
    while (running) {
      await sendFrame(latest);
      await sleep(FRAME_INTERVAL_MS);
    }
  } catch (e) {
    fail(`DMX の送信に失敗しました: ${e.message}`);
  }
}

async function close() {
  running = false;
  // 送信ループが止まるのを待ってから、消灯フレームを送る
  await sleep(FRAME_INTERVAL_MS * 2);
  try {
    for (let i = 0; i < BLACKOUT_FRAMES; i++) {
      await sendFrame(new Uint8Array(SLOTS));
      await sleep(FRAME_INTERVAL_MS);
    }
    await call("close");
  } catch {
    // 切断済みなら閉じる処理は不要
  }
  process.exit(0);
}

parent.on("message", async ({ data }) => {
  if (data.type === "open") {
    try {
      await open();
    } catch (e) {
      parent.postMessage({ type: "error", message: e.message });
      return;
    }
    parent.postMessage({ type: "opened" });
    void loop();
  } else if (data.type === "frame") {
    latest = data.data;
  } else if (data.type === "close") {
    await close();
  }
});
