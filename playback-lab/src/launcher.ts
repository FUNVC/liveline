import type { Role } from "./protocol";

export type Display = { id: string; label: string; isPrimary: boolean };

// 出力ウィンドウを OS のディスプレイへ割り当てる。Chrome 単体と Electron で実装が違う
export type Launcher = {
  name: string;
  listDisplays(): Promise<Display[]>;
  open(role: Role, displayId: string, url: string): Promise<void>;
  closeAll(): Promise<void>;
};

declare global {
  interface Window {
    // Electron の preload が公開する
    labElectron?: {
      listDisplays(): Promise<Display[]>;
      openOutput(role: Role, displayId: string, url: string): Promise<void>;
      closeOutputs(): Promise<void>;
    };
    getScreenDetails?: () => Promise<{
      screens: {
        label: string;
        isPrimary: boolean;
        availLeft: number;
        availTop: number;
        availWidth: number;
        availHeight: number;
      }[];
    }>;
  }
}

const electronLauncher = (api: NonNullable<Window["labElectron"]>): Launcher => ({
  name: "Electron",
  listDisplays: () => api.listDisplays(),
  open: (role, displayId, url) => api.openOutput(role, displayId, url),
  closeAll: () => api.closeOutputs(),
});

// Window Management API（getScreenDetails）で画面の位置を取り、window.open で置く
function chromeLauncher(): Launcher {
  const opened: Window[] = [];
  let screens: Awaited<ReturnType<NonNullable<Window["getScreenDetails"]>>>["screens"] = [];
  return {
    name: "Chrome",
    async listDisplays() {
      if (!window.getScreenDetails) return [];
      ({ screens } = await window.getScreenDetails());
      return screens.map((s, i) => ({ id: String(i), label: s.label || `画面 ${i + 1}`, isPrimary: s.isPrimary }));
    },
    async open(role, displayId, url) {
      // ポップアップは操作（クリック）の直後でないとブロックされるので、await を挟まずに開く
      const s = screens[Number(displayId)];
      const features = `popup,left=${s.availLeft},top=${s.availTop},width=${s.availWidth},height=${s.availHeight}`;
      const w = window.open(url, `output-${role}`, features);
      if (!w) throw new Error("ポップアップがブロックされた。アドレスバーで localhost:5174 のポップアップを許可する");
      opened.push(w);
    },
    async closeAll() {
      for (const w of opened.splice(0)) w.close();
    },
  };
}

export const createLauncher = (): Launcher =>
  window.labElectron ? electronLauncher(window.labElectron) : chromeLauncher();
