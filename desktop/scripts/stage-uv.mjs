// パッケージに同梱する uv を、この PC に入っているものから desktop/uv/ にコピーする。
// 同梱した uv が、アプリの初回に AI 環境（Python と torch）を取得する。uv は実行した OS 向けのものが入る。

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";

const win = process.platform === "win32";
const found = execFileSync(win ? "where" : "which", ["uv"], { encoding: "utf8" }).split(/\r?\n/)[0];
const dest = path.join(import.meta.dirname, "..", "uv");
mkdirSync(dest, { recursive: true });
const target = path.join(dest, win ? "uv.exe" : "uv");
// コピー元が読み取り専用（Homebrew など）だと、コピーも読み取り専用になり、次回は上書きできない
rmSync(target, { force: true });
copyFileSync(realpathSync(found), target);
