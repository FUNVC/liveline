// パッケージに同梱する uv を desktop/uv/ に置く。同梱した uv が、アプリの初回に AI 環境（Python と torch）を取得する。
// 通常はこの PC に入っている uv をコピーする（実行した OS 向けのものが入る）。
// --win を付けると、この PC の uv と同じバージョンの Windows 用 uv.exe を GitHub Releases から取得する（Mac から Windows 用を作るとき）。

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const forWin = process.argv.includes("--win");
const hostWin = process.platform === "win32";
const dest = path.join(import.meta.dirname, "..", "uv");
// 別の OS 向けの uv が残ると同梱物が膨らむので、毎回空にする。
// コピー元が読み取り専用（Homebrew など）だと、コピーも読み取り専用になり、上書きできないためでもある
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
const target = path.join(dest, forWin ? "uv.exe" : "uv");

if (forWin) {
  const version = execFileSync("uv", ["--version"], { encoding: "utf8" }).split(" ")[1];
  const url = `https://github.com/astral-sh/uv/releases/download/${version}/uv-x86_64-pc-windows-msvc.zip`;
  const work = mkdtempSync(path.join(tmpdir(), "uv-win-"));
  try {
    const zip = path.join(work, "uv.zip");
    execFileSync("curl", ["-fsSL", "-o", zip, url]);
    // macOS の tar（bsdtar）は zip も展開できる
    execFileSync("tar", ["-xf", zip, "-C", work, "uv.exe"]);
    copyFileSync(path.join(work, "uv.exe"), target);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
} else {
  const found = execFileSync(hostWin ? "where" : "which", ["uv"], { encoding: "utf8" }).split(/\r?\n/)[0];
  copyFileSync(realpathSync(found), target);
}
