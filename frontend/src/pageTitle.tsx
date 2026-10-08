// ヘッダーに出す、開いているライブ・楽曲・設定の名前。名前はページが読み込むので、ページからヘッダーへ渡す

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type PageTitle = { kind: "ライブ" | "楽曲" | "設定"; name: string };

const SetTitle = createContext<(title: PageTitle | null) => void>(() => {});

export function PageTitleProvider({ children }: { children: (title: PageTitle | null) => ReactNode }) {
  const [title, setTitle] = useState<PageTitle | null>(null);
  return <SetTitle.Provider value={setTitle}>{children(title)}</SetTitle.Provider>;
}

/** name が null の間（読み込み中・見つからない）は、何も出さない */
export function usePageTitle(kind: PageTitle["kind"], name: string | null) {
  const setTitle = useContext(SetTitle);
  useEffect(() => {
    setTitle(name === null ? null : { kind, name });
    return () => setTitle(null);
  }, [kind, name, setTitle]);
}
