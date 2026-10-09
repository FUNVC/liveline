// zip の読み取り。ライブのエクスポートの取り込みと、同期の取り込みが共通で使う。

import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { text } from "node:stream/consumers";
import yauzl from "yauzl";
import { HttpError } from "./errors.ts";

export const BROKEN_ZIP = "エクスポートしたライブの zip ではありません";

const inside = (base: string, file: string) => file.startsWith(base + path.sep);

// zip 内のファイル名が書いた相対パスで、base の外へ書かせない
export function within(base: string, rel: string): string {
  const file = path.resolve(base, rel);
  if (!inside(base, file)) throw new HttpError(422, "zip のファイルパスが不正です");
  return file;
}

export async function openZip(file: string, options: yauzl.Options = {}) {
  try {
    return await yauzl.openPromise(file, { lazyEntries: true, ...options });
  } catch {
    throw new HttpError(422, "zip として読めません");
  }
}

// 型定義（@types/yauzl）に eachEntry がないので、ここで型を足す
export const entriesOf = (zip: yauzl.ZipFile) => (zip as unknown as { eachEntry(): AsyncIterable<yauzl.Entry> }).eachEntry();

/** 中身を展開せずに読める zip。ファイルは、必要なものだけ取り出す。使い終わったら close する */
export type ZipIndex = {
  entries: ReadonlyMap<string, yauzl.Entry>;
  has(name: string): boolean;
  readText(name: string): Promise<string>;
  // name の 1 ファイルを to に書く
  extract(name: string, to: string): Promise<void>;
  // prefix の下のファイル（prefix は "/" で終える）の名前
  under(prefix: string): string[];
  close(): void;
};

export async function indexZip(file: string): Promise<ZipIndex> {
  // 展開のあとで読むので、最後まで数えても閉じない
  const zip = await openZip(file, { autoClose: false });
  const entries = new Map<string, yauzl.Entry>();
  try {
    for await (const entry of entriesOf(zip)) {
      if (entry.fileName.endsWith("/")) continue;
      // 同じ名前が 2 つあると、検査したものと展開されるものが別物になりうる
      if (entries.has(entry.fileName)) throw new HttpError(422, BROKEN_ZIP);
      entries.set(entry.fileName, entry);
    }
  } catch (e) {
    zip.close();
    throw e;
  }
  const entryOf = (name: string) => {
    const entry = entries.get(name);
    if (!entry) throw new HttpError(422, BROKEN_ZIP);
    return entry;
  };
  return {
    entries,
    has: (name) => entries.has(name),
    readText: async (name) => text(await zip.openReadStreamPromise(entryOf(name))),
    extract: async (name, to) => {
      await mkdir(path.dirname(to), { recursive: true });
      await pipeline(await zip.openReadStreamPromise(entryOf(name)), createWriteStream(to));
    },
    under: (prefix) => [...entries.keys()].filter((name) => name.startsWith(prefix)),
    close: () => zip.close(),
  };
}
