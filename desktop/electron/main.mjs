// フロントエンドを開くデスクトップアプリ。画面（ディスプレイ）の一覧と、映像出力ウィンドウの配置・再接続、
// DMX 送信プロセス（dmx.mjs）の起動と終了を担当する。
// 出力ウィンドウの中身（再生）は、フロントエンドの output.html が行う。

import { app, BrowserWindow, dialog, ipcMain, Menu, screen, utilityProcess } from "electron";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import * as ai from "./ai.mjs";

const require = createRequire(import.meta.url);

// dev では task dev:desktop が Vite の URL を渡す。パッケージ化したアプリでは startServer が決める
let APP_URL = process.env.APP_URL;
const ROLES = ["lyricA", "lyricB", "motion"];

// 出力ウィンドウ。role → { win, displayId, intentional }
// intentional は、こちらから閉じたとき（操作画面へ「閉じられた」と知らせない）
const outputs = new Map();
// 出力しているはずの割り当て。ディスプレイが外れて窓を閉じても残し、同じディスプレイが戻ったら開き直す
const wanted = new Map();
let control = null;

const notify = (event) => control?.webContents.send("desktop:output-event", event);

// DMX 送信プロセス。開いていないときは null
let dmx = null;

// 消灯フレームの送信がケーブルの異常で返らないと、アプリを終了できなくなる。この時間で打ち切る
const DMX_CLOSE_TIMEOUT_MS = 3000;

// 送信プロセスが終わるまで待つ。消灯フレームを送ってから閉じる
function closeDmx() {
  const child = dmx;
  if (!child) return Promise.resolve();
  dmx = null;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve();
    }, DMX_CLOSE_TIMEOUT_MS);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.postMessage({ type: "close" });
  });
}

function openDmx() {
  if (dmx) return Promise.resolve();
  const child = utilityProcess.fork(path.join(import.meta.dirname, "dmx.mjs"));
  dmx = child;
  let opened = false;
  return new Promise((resolve, reject) => {
    // 開く前の失敗は呼び出し元へ、開いた後の失敗（ケーブルが抜けた、など）は操作画面へ知らせる
    const fail = (message) => {
      dmx = null;
      if (opened) control?.webContents.send("desktop:dmx-error", message);
      else reject(new Error(message));
    };
    child.on("message", (message) => {
      if (message.type === "opened") {
        opened = true;
        resolve();
      } else if (message.type === "error") {
        // 閉じた・止めた後のプロセスからの知らせは、もう伝えた後か、こちらから閉じたもの
        if (dmx !== child) return;
        child.kill();
        fail(message.message);
      }
    });
    // 何も知らせずに終わったとき。残しておくと、次の open が成功扱いになって何も送られない
    child.on("exit", () => {
      if (dmx === child) fail("DMX の送信プロセスが終了しました");
    });
    child.postMessage({ type: "open" });
  });
}

const findDisplay = (id) => screen.getAllDisplays().find((d) => String(d.id) === id);

function closeOutput(role) {
  const entry = outputs.get(role);
  if (!entry) return;
  entry.intentional = true;
  entry.win.close();
  outputs.delete(role);
}

function openOutput(role, displayId) {
  if (!ROLES.includes(role)) throw new Error(`出力 ${role} は存在しません`);
  const display = findDisplay(displayId);
  if (!display) throw new Error(`ディスプレイ ${displayId} が見つかりません`);
  closeOutput(role);
  wanted.set(role, displayId);
  const win = new BrowserWindow({
    ...display.bounds,
    frame: false,
    backgroundColor: "#000",
    // 隠れたウィンドウの描画が間引かれると、映像の同期が崩れる
    webPreferences: { preload: path.join(import.meta.dirname, "preload.cjs"), backgroundThrottling: false },
  });
  const entry = { win, displayId, intentional: false };
  outputs.set(role, entry);
  win.on("closed", () => {
    if (outputs.get(role) !== entry) return;
    outputs.delete(role);
    if (!entry.intentional) {
      // 利用者が閉じた窓は、ディスプレイが戻っても開き直さない
      wanted.delete(role);
      notify({ role, type: "closed" });
    }
  });
  // レンダラーが落ちても closed は来ないので、ここで知らせて読み込み直す（hello で今の状態に戻る）
  win.webContents.on("render-process-gone", (_e, { reason }) => {
    if (reason === "clean-exit" || outputs.get(role) !== entry) return;
    notify({ role, type: "crashed" });
    win.webContents.reload();
  });
  // 固まったままでは戻らないので、レンダラーを落として上の経路で読み込み直す
  win.webContents.on("unresponsive", () => win.webContents.forcefullyCrashRenderer());
  void win.loadURL(`${APP_URL}/output.html?role=${role}`);
}

ipcMain.handle("desktop:list-displays", () =>
  screen.getAllDisplays().map((d) => ({
    id: String(d.id),
    label: d.label || "ディスプレイ",
    // 拡大率のある Windows でも、プロジェクターの解像度（物理ピクセル）で見せる
    width: Math.round(d.size.width * d.scaleFactor),
    height: Math.round(d.size.height * d.scaleFactor),
    refreshRate: d.displayFrequency,
    isPrimary: d.id === screen.getPrimaryDisplay().id,
  })),
);

const ZIP_FILTERS = [{ name: "zip", extensions: ["zip"] }];

ipcMain.handle("desktop:choose-save-zip", async (_e, defaultName) => {
  const { canceled, filePath } = await dialog.showSaveDialog(control, { defaultPath: defaultName, filters: ZIP_FILTERS });
  return canceled ? null : filePath;
});

ipcMain.handle("desktop:choose-zip", async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(control, { properties: ["openFile"], filters: ZIP_FILTERS });
  return canceled ? null : filePaths[0];
});

ipcMain.handle("desktop:open-output", (_e, role, displayId) => openOutput(role, displayId));

ipcMain.handle("desktop:close-outputs", () => {
  wanted.clear();
  for (const role of [...outputs.keys()]) closeOutput(role);
});

ipcMain.handle("desktop:dmx-open", () => openDmx());
ipcMain.handle("desktop:dmx-close", () => closeDmx());
ipcMain.on("desktop:dmx-frame", (_e, frame) => dmx?.postMessage({ type: "frame", data: frame }));

// パッケージ化したアプリは server と FFmpeg を同梱しているので、自分で server を起動する
// （dev では task dev が別に起動する）。AI 環境は使うときに取得するので、取得するまで、歌詞の分割と歌声の確認は 503 になる
let server = null;
let aiPort = null;

ipcMain.handle("desktop:ai-managed", () => app.isPackaged);

// 失敗はメッセージで返す（invoke の例外は、メッセージに内部の経緯が付いて画面に出せない）
ipcMain.handle("desktop:ai-setup", async () => {
  try {
    await ai.setup(aiPort, (progress) => control?.webContents.send("desktop:ai-setup-progress", progress));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
});

// 楽曲の保存先。利用者が選んだ場所を settings.json に覚え、なければユーザーデータの下を使う
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
const defaultWorkspace = () => path.join(app.getPath("userData"), "workspace");

async function readWorkspace() {
  try {
    const { workspace } = JSON.parse(await readFile(settingsFile(), "utf-8"));
    return typeof workspace === "string" && workspace ? workspace : defaultWorkspace();
  } catch {
    return defaultWorkspace();
  }
}

const isInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

// 保存先を選び直して、アプリを再起動する。ドライブをまたいでもコピーできるよう、移動ではなくコピーする（元のデータは消さない）
async function changeWorkspace() {
  const current = process.env.LIVELINE_WORKSPACE;
  const { canceled, filePaths } = await dialog.showOpenDialog(control, {
    title: "楽曲の保存先フォルダを選ぶ",
    defaultPath: current,
    properties: ["openDirectory", "createDirectory"],
  });
  if (canceled) return;
  const target = path.resolve(filePaths[0]);
  if (target === path.resolve(current)) return;
  if (isInside(target, current) || isInside(current, target)) {
    await dialog.showMessageBox(control, { type: "error", message: "いまの保存先と重なるフォルダは選べません", buttons: ["閉じる"] });
    return;
  }
  // 中身があるフォルダは、すでに楽曲が入っているとみなして、そのまま使う
  await mkdir(target, { recursive: true });
  const reuse = (await readdir(target)).length > 0;
  const { response } = await dialog.showMessageBox(control, {
    type: "question",
    message: `保存先を ${target} に変更しますか？`,
    detail: reuse
      ? "このフォルダにはすでにファイルがあります。いまの楽曲はコピーせず、このフォルダの中身を使います。アプリを再起動します。"
      : "いまの楽曲をすべてコピーしてから、アプリを再起動します。元のフォルダは消しません。",
    buttons: ["変更する", "やめる"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return;
  // コピー中に書き込まれないよう、server を止める
  const child = server;
  server = null;
  child?.kill();
  try {
    if (!reuse) await cp(current, target, { recursive: true });
    await writeFile(settingsFile(), JSON.stringify({ workspace: target }), "utf-8");
  } catch (e) {
    forkServer();
    await dialog.showMessageBox(control, {
      type: "error",
      message: "保存先を変更できませんでした",
      detail: e instanceof Error ? e.message : String(e),
      buttons: ["閉じる"],
    });
    return;
  }
  app.relaunch();
  app.quit();
}

// 他のアプリと衝突しないよう、空いているポートを選ぶ
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// 起動直後に落ち続けるときに、休みなく起動し直さないよう少し待つ
const SERVER_RESTART_DELAY_MS = 1000;

// server が落ちると API と音源・映像の配信が全部止まるので、同じポートで起動し直して操作画面へ知らせる
function forkServer() {
  const child = utilityProcess.fork(path.join(process.resourcesPath, "server", "main.mjs"));
  server = child;
  child.on("exit", () => {
    // 終了時にこちらから止めたときは起動し直さない
    if (server !== child) return;
    server = null;
    control?.webContents.send("desktop:server-restart");
    setTimeout(forkServer, SERVER_RESTART_DELAY_MS);
  });
}

async function startServer() {
  const port = await freePort();
  APP_URL = `http://127.0.0.1:${port}`;
  process.env.LIVELINE_PORT = String(port);
  // asar の中からは実行できないので、展開されたほうの場所を指す
  const unpacked = (file) => file.replace("app.asar", "app.asar.unpacked");
  const binDirs = [require("ffmpeg-static"), require("@ffprobe-installer/ffprobe").path].map((file) =>
    path.dirname(unpacked(file)),
  );
  // server は ffmpeg / ffprobe を PATH から呼ぶ
  process.env.PATH = [...binDirs, process.env.PATH].join(path.delimiter);
  aiPort = await freePort();
  process.env.LIVELINE_AI_URL = `http://127.0.0.1:${aiPort}`;
  process.env.LIVELINE_WORKSPACE = await readWorkspace();
  process.env.LIVELINE_FRONTEND_DIST = path.join(process.resourcesPath, "frontend");
  forkServer();
  if (await ai.isReady()) ai.start(aiPort);
}

// dev では Vite と同時に起動するので、APP_URL が応答するまで待つ
async function waitForApp() {
  for (let i = 0; i < 120; i++) {
    try {
      await fetch(APP_URL);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`${APP_URL} に接続できません`);
}

// 本番中に操作画面を誤って再読み込み・閉じると、音声と再生の状態が消える。既定のメニューから再読み込みと閉じるを外す
function setMenu() {
  const isMac = process.platform === "darwin";
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac ? [{ role: "appMenu" }] : []),
      ...(app.isPackaged
        ? [{ label: "ファイル", submenu: [{ label: "保存先を変更…", click: () => void changeWorkspace() }] }]
        : []),
      { role: "editMenu" },
      {
        label: "表示",
        submenu: [
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      ...(isMac ? [{ role: "window", submenu: [{ role: "minimize" }, { role: "zoom" }] }] : []),
    ]),
  );
}

app.whenReady().then(async () => {
  setMenu();
  if (app.isPackaged) await startServer();
  await waitForApp();
  control = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      backgroundThrottling: false,
      // 再生の開始は操作の直後とは限らない（先読み・再開のあとに音声を鳴らす）
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  void control.loadURL(APP_URL);

  // 操作画面は再生中、beforeunload で閉じるのを止める（playback/engine.ts）。ここで確認して、閉じてよければ続ける
  control.webContents.on("will-prevent-unload", (e) => {
    const choice = dialog.showMessageBoxSync(control, {
      type: "warning",
      message: "再生中です。操作画面を閉じますか？",
      detail: "閉じると、音声・映像・照明の再生が止まります。",
      buttons: ["閉じない", "閉じる"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice === 1) e.preventDefault();
  });

  // 操作画面がないと出力を止められないので、操作画面を閉じたらアプリごと終える
  control.on("closed", () => {
    control = null;
    app.quit();
  });

  // 操作画面のレンダラーが落ちると音声が止まる。映像だけ進み続けないよう、出力を今の表示のまま止める
  control.webContents.on("render-process-gone", (_e, { reason }) => {
    if (reason === "clean-exit") return;
    for (const { win } of outputs.values()) win.webContents.send("desktop:freeze");
    void dialog
      .showMessageBox(control, {
        type: "error",
        message: "操作画面が異常終了しました",
        detail: "音声は止まり、映像出力は今の表示のまま止めています。操作画面を読み込み直します。再生はやり直してください。",
        buttons: ["読み込み直す"],
      })
      .then(() => control?.reload());
  });

  screen.on("display-removed", (_e, display) => {
    for (const [role, displayId] of wanted) {
      if (displayId !== String(display.id)) continue;
      closeOutput(role);
      notify({ role, type: "disconnected" });
    }
  });

  screen.on("display-added", (_e, display) => {
    for (const [role, displayId] of wanted) {
      if (displayId !== String(display.id) || outputs.has(role)) continue;
      openOutput(role, displayId);
      notify({ role, type: "reconnected" });
    }
  });
});

app.on("window-all-closed", () => app.quit());
app.on("quit", () => {
  const child = server;
  server = null;
  child?.kill();
  ai.stop();
});

// 終了する前に、照明を消灯してから送信プロセスを閉じる。
// 操作画面の「閉じますか」で取りやめることがあるので、窓が全部閉じた後（will-quit）に行う
let quitting = false;
app.on("will-quit", (e) => {
  if (quitting || !dmx) return;
  e.preventDefault();
  quitting = true;
  void closeDmx().then(() => app.quit());
});
