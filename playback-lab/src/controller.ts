import { expectedPos, type Anchor } from "./clock";
import { createLauncher } from "./launcher";
import { CHANNEL_NAME, nowEpochMs, ROLES, type Message, type Role, type StatsReport } from "./protocol";

const AUDIO_SRC = "/audio.wav";
const LYRIC_SRC = "/lyric.mp4";
// 出力ウィンドウが映像をシークして再生を始めるまでの余裕
const START_LEAD_SEC = 0.5;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const channel = new BroadcastChannel(CHANNEL_NAME);
const launcher = createLauncher();
const send = (msg: Message) => channel.postMessage(msg);

let ctx: AudioContext | null = null;
let buffer: AudioBuffer | null = null;
let source: AudioBufferSourceNode | null = null;
let anchor: Anchor | null = null;
let pausedPos = 0;

const currentPos = () => (anchor ? Math.max(anchor.songPosSec, expectedPos(anchor, nowEpochMs())) : pausedPos);

function play(fromSec: number) {
  if (!ctx || !buffer) return;
  source?.stop();
  const when = ctx.currentTime + START_LEAD_SEC;
  source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start(when, fromSec);
  // getOutputTimestamp は「いま出力から聞こえているサンプル」の時刻を返す。
  // when との差を足すと、出力遅延を含めて「聞こえる時刻」になる
  const ts = ctx.getOutputTimestamp();
  const perfAtStart = ts.performanceTime! + (when - ts.contextTime!) * 1000;
  anchor = { songPosSec: fromSec, atEpochMs: performance.timeOrigin + perfAtStart };
  send({ type: "transport", playing: true, anchor });
}

function pause(atSec = currentPos()) {
  source?.stop();
  source = null;
  anchor = null;
  pausedPos = atSec;
  send({ type: "transport", playing: false, songPosSec: pausedPos });
}

function seekTo(sec: number) {
  if (!buffer) return;
  const clamped = Math.max(0, Math.min(buffer.duration - 0.5, sec));
  if (anchor) play(clamped);
  else pause(clamped);
}

$("load").onclick = async () => {
  ctx ??= new AudioContext();
  await ctx.resume();
  $("loadState").textContent = "読み込み中…";
  const res = await fetch(AUDIO_SRC);
  buffer = await ctx.decodeAudioData(await res.arrayBuffer());
  $<HTMLInputElement>("seek").max = String(buffer.duration);
  $("loadState").textContent = `読み込み済み（${buffer.duration.toFixed(1)} 秒）`;
};

$("play").onclick = () => play(pausedPos);
$("pause").onclick = () => pause();
$("back").onclick = () => seekTo(currentPos() - 10);
$("forward").onclick = () => seekTo(currentPos() + 10);
$("toEnd").onclick = () => buffer && seekTo(buffer.duration - 15);
$<HTMLInputElement>("seek").oninput = (e) => seekTo(Number((e.target as HTMLInputElement).value));
$("reset").onclick = () => {
  send({ type: "reset" });
  $("stats").replaceChildren();
};

// 出力先の割り当て
const selects = new Map<Role, HTMLSelectElement>();
$("launcherName").textContent = launcher.name;
// Chrome の getScreenDetails は、クリックなどの操作の中でしか許可を求められない
$("listDisplays").onclick = async () => {
  const displays = await launcher.listDisplays();
  $("assign").replaceChildren();
  selects.clear();
  if (displays.length === 0) {
    $("displayNote").textContent =
      "ディスプレイ一覧を取得できない。Chrome のアドレスバーで「ウィンドウの管理」を許可し、もう一度押す";
    $("displayNote").className = "warn";
    return;
  }
  ROLES.forEach((role, i) => {
    const label = document.createElement("label");
    label.append(`${role} `);
    const select = document.createElement("select");
    for (const d of displays) select.add(new Option(d.label + (d.isPrimary ? "（メイン）" : ""), d.id));
    select.selectedIndex = Math.min(i + 1, displays.length - 1);
    selects.set(role, select);
    label.append(select, " ");
    $("assign").append(label);
  });
};

$("open").onclick = async () => {
  const motion = $<HTMLSelectElement>("motion").value;
  $("displayNote").textContent = "";
  try {
    for (const [role, select] of selects) {
      const src = role === "motion" ? motion : LYRIC_SRC;
      await launcher.open(role, select.value, `/output.html?role=${role}&src=${encodeURIComponent(src)}`);
    }
  } catch (e) {
    $("displayNote").textContent = String(e);
    $("displayNote").className = "warn";
  }
};
$("close").onclick = () => void launcher.closeAll();

// 出力ウィンドウからの統計
const reports = new Map<Role, StatsReport>();
channel.onmessage = (e: MessageEvent<Message>) => {
  if (e.data.type === "stats") reports.set(e.data.role, e.data);
};

setInterval(() => {
  if (buffer) {
    const pos = currentPos();
    if (anchor && pos >= buffer.duration) pause(buffer.duration);
    $<HTMLInputElement>("seek").value = String(pos);
    $("pos").textContent = `${pos.toFixed(1)} / ${buffer.duration.toFixed(1)}`;
  }
  const rows = ROLES.flatMap((role) => {
    const r = reports.get(role);
    if (!r) return [];
    const over = r.count ? ((r.overFrameCount / r.count) * 100).toFixed(2) : "0";
    const tr = document.createElement("tr");
    const cells = [
      role,
      r.count,
      r.maxAbsMs.toFixed(1),
      r.p95AbsMs.toFixed(1),
      `${over}%`,
      r.seekCount,
      `${r.droppedFrames} / ${r.totalFrames}`,
      r.rate.toFixed(3),
    ];
    for (const c of cells) tr.append(Object.assign(document.createElement("td"), { textContent: String(c) }));
    return [tr];
  });
  if (rows.length) $("stats").replaceChildren(...rows);
}, 250);
