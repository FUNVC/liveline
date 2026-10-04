import { app, BrowserWindow, ipcMain, screen } from "electron";
import path from "node:path";

const BASE_URL = process.env.LAB_URL ?? "http://localhost:5174";
const preload = path.join(import.meta.dirname, "preload.cjs");
const outputs = new Map();

ipcMain.handle("lab:list-displays", () =>
  screen.getAllDisplays().map((d) => ({
    id: String(d.id),
    label: `${d.label || "ディスプレイ"} ${d.size.width}×${d.size.height} @${d.displayFrequency}Hz`,
    isPrimary: d.id === screen.getPrimaryDisplay().id,
  })),
);

ipcMain.handle("lab:open-output", (_e, role, displayId, url) => {
  const display = screen.getAllDisplays().find((d) => String(d.id) === displayId);
  if (!display) throw new Error(`ディスプレイ ${displayId} が見つからない`);
  outputs.get(role)?.close();
  const win = new BrowserWindow({
    ...display.bounds,
    frame: false,
    backgroundColor: "#000",
    // 非表示・隠れたウィンドウの描画が間引かれると、同期の計測が崩れる
    webPreferences: { backgroundThrottling: false },
  });
  win.on("closed", () => outputs.delete(role));
  outputs.set(role, win);
  void win.loadURL(new URL(url, BASE_URL).href);
});

ipcMain.handle("lab:close-outputs", () => {
  for (const win of outputs.values()) win.close();
});

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1000,
    height: 760,
    webPreferences: { preload, backgroundThrottling: false },
  });
  void win.loadURL(BASE_URL);
});

app.on("window-all-closed", () => app.quit());
