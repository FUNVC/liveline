# 不具合を防ぐための修正計画

本番再生が途中で止まる不具合、データが壊れる不具合、同じことをする処理が複数に分かれていて食い違う不具合を、まとめて直す。上から順に直す。

各項目の「確認」は、調査でどこまで確かめたかを表す。

- コードで確認: 経路をコードで追って、起きることを確かめた
- 実機未確認: コードからは起きると読めるが、実際に起こして確かめてはいない

## 1. 本番中に全部止まる不具合

本番再生（音声・3 出力・DMX）が途中で止まるものを最優先で直す。

### 1-1. 操作ウィンドウの再読み込み・閉じる操作で全部止まる

- 場所: `desktop/electron/main.mjs:197-207`、`main.mjs:24`、`main.mjs:226`
- 起きること:
  - アプリのメニューを差し替えていないので、既定メニューの Cmd/Ctrl+R（再読み込み）と Cmd+W（閉じる）が効く。`close` と `render-process-gone` のハンドラもない
  - 再生中に再読み込みすると、engine のモジュールが作り直されて AudioContext が消え、音が止まる。全出力が開始前の画像に戻り、DMX は最後のフレームを送り続ける
  - 出力ウィンドウは起動時にしか `hello` を送らない（`output/player.ts:114`）。そのため、再読み込みした操作画面では全出力が「未接続」と表示される
  - 操作ウィンドウだけを閉じた場合は、出力ウィンドウが残って音のない映像が流れ続ける。そのあとディスプレイを抜き差しすると、破棄済みの `control.webContents` を触って main で例外になる
- 直し方:
  - メニューから再読み込みと閉じるを外す
  - 再生中は `close` を `preventDefault` して確認を出す
  - `render-process-gone` を受けたら、出力に今の表示のまま止めるよう指示して通知する
- 確認: コードで確認

### 1-2. ライブページに戻ると再生計画を読み直し、1 曲の取得失敗で通知なしに待機に戻る

- 場所: `frontend/src/pages/LivePage.tsx:52-54` → `frontend/src/playback/engine.ts:200-222`（`:210` の `catch {}`）→ `playback/plan.ts:27-29` → `playback/session.ts:135-144`
- 起きること:
  - 再生中に曲ページへ移り、ヘッダーの「再生中」から戻ると、`engine.setLive` → `refresh()` で全曲の `getProject` と `listVersions` を取り直す
  - 1 曲でも取得に失敗すると、その曲は `durationSec: 0` になる。`setPlan` が計画が変わったと判断して `stop()` し、通知なしで待機に戻る
  - 曲ページ（`SongPage.tsx:50`）は同じライブなら読み直さないので、2 つのページで扱いが食い違っている
- 直し方:
  - 再生中・一時停止中は、取得に失敗した曲を前回の値のまま残す（失敗があれば `setPlan` しない）
  - 同じライブ ID なら `setLive` で読み直さない
  - `setPlan` で止めたときは理由を通知する
- 確認: コードで確認

### 1-3. 2 曲先の音源の取得に 1 回失敗すると、再試行せずに全部止まる

- 場所: `frontend/src/playback/audioDriver.ts:121-124` → `engine.ts:175-179`
- 起きること:
  - 曲 i が鳴り終わった時点で、曲 i+2 を取得・デコードする
  - 一時的なエラーで失敗するとすぐ `session.fail` になり、正常に鳴っている曲 i+1 も切られて全映像が止まる
  - 事前チェックを通っているので、ここでの失敗はほとんどが一時的なものだが、再試行していない
- 直し方:
  - 間隔をあけて数回再試行する
  - それでも失敗したら、曲 i+2 の開始時刻で止める（曲 i+1 は最後まで鳴らす）
- 確認: コードで確認

### 1-4. 開始・再開・シークのたびに、次の曲の読み込みを待つ

- 場所: `audioDriver.ts:81`（`stopSources` の `buffers.clear()`）、`:110`、`:125`、`:129-147`、`session.ts:146-164`
- 起きること:
  - 開始・再開・シークのたびに、デコード済みのバッファを捨てて今の曲と次の曲を取り直す
  - 曲の終わり近く（終わりの 0.05 秒前まで）へシークし、次の曲のデコードが「残り時間 + 0.5 秒」に間に合わないと、`:110` の例外で止まる
  - 今の曲を予約したあとで次の曲の読み込みを待つ。そのため 0.5 秒の余裕を超えると、音だけが先に鳴り、映像と照明があとから追いかけてシークする
  - 次の曲の音源が不良だと、今の曲から始められない
- 直し方:
  - 開始時は先頭の曲だけを待つ
  - 次の曲の予約は `onended` と同じ非同期の経路に回し、エラーも 1-3 と同じように扱う
  - 同じ計画のあいだは、デコード済みのバッファを残す
- 確認: コードで確認

### 1-5. ErrorBoundary がなく、描画中の例外で画面全体が白くなる

- 場所: `frontend/src/main.tsx`、`App.tsx`（ErrorBoundary がない）、`playback/LivePlayback.tsx:17`、`:33`
- 起きること:
  - `LivePreview` の `index` は rAF の中でしか更新されない
  - 「プレビュー」をオンにしたまま次のどちらかをすると、新しい計画と古い `index` で描画される。`plan.songs[index]` が undefined になって TypeError になり、画面全体が白くなる
    - 一時停止中に曲を外す（セットリストは再生中しか固定されない）
    - 通しの終了後（位置 = 最後の曲）に曲を外す
  - 再生は engine のモジュールで続くので、音は鳴り続けるのに画面からは止められなくなる。ここで再読み込みすると 1-1 になる
- 直し方:
  - `index` は state に持たず、描画するときに `songIndexAt(plan.songs, engine.position())` で求める
  - ErrorBoundary をページ単位とパネル単位に置く。ヘッダーの「再生中」と停止の操作は、パネルが落ちても残るようにする
- 確認: コードで確認

### 1-6. エクスポート中にファイルが変わると server が落ち、再起動もしない

- 場所: `backend/server/src/packages.ts:55-71`（`writeZip`）、`desktop/electron/main.mjs:177`
- 起きること:
  - yazl の `ZipFile` は、ファイルの stat の失敗・読み込みのエラー・サイズの不一致のときに、ZipFile 自身へ `error` を emit する。`writeZip` は `zip.outputStream` しか `pipeline` に渡しておらず、`zip.on("error")` がないので、uncaughtException でプロセスが終わる
  - 起きる例: エクスポート中に、次のどれかでファイルが変わる
    - 自動保存で `project.json` や `live.json` が差し替わる
    - 画像や音源を差し替えて、古いファイルが消える
    - `listFiles` が `writeJson` の一時ファイル（`*.tmp`）を拾い、それが rename で消える
  - main は server の `utilityProcess` が終了しても再起動しないので、API と音源・映像の配信が全部止まる。再生中なら 1-3 の経路で止まり、原因は「Failed to fetch」としか出ない
  - 一時ファイル名が `${zipFile}.tmp` で固定なので、同じ保存先へのエクスポートが重なると zip が壊れる
- 直し方:
  - `zip.on("error", reject)` を付けて、`pipeline` と一緒に待つ
  - エクスポート中は、そのライブへの書き込みを排他で止める
  - 一時ファイル名を毎回ユニークにする
  - main で `server.on("exit")` を受けて再起動し、操作画面に通知する
- 確認: コードで確認

### 1-7. 出力ウィンドウと DMX 子プロセスの異常終了を検知しない

- 場所:
  - `main.mjs:78-97`（出力ウィンドウは `closed` しか見ていない）
  - `main.mjs:30-60`、`:234-239`
  - `desktop/electron/dmx.mjs:21-40`（`port` に `error` と `close` のリスナーがない。drain にタイムアウトがない）
- 起きること:
  - 出力のレンダラーがクラッシュしても `closed` は来ない（例: 4K のデコードでメモリが足りなくなる）。操作画面は「出力中」のままで、通知も出ない
  - DMX の子プロセスが `opened` も `error` も送らずに死んだ場合:
    - `openDmx` の Promise が終わらず、照明の状態が「opening」のまま残る
    - 死んだ子が `dmx` に残るので、次の open は成功扱いになる。「open」と表示されても何も送られない
    - 終了時は来ない `exit` を待ち続け、`before-quit` で止めたままアプリを終了できない
- 直し方:
  - 出力ウィンドウ: `webContents` の `render-process-gone` と `unresponsive` を受けて通知し、再読み込みする（`hello` で今の状態に戻れる）。engine 側でも、1 秒ごとの drift の報告が途絶えたら未接続にする
  - DMX: `child.on("exit")` で `dmx` を null に戻し、待っている open を reject して `dmx-error` を送る。`closeDmx` にタイムアウトを付ける。`dmx.mjs` で `port` の `error` と `close` を受けて親に知らせる
- 確認: コードで確認。DMX の子が死ぬ具体的なきっかけは実機未確認

### 1-8. 確認ダイアログを開いている間に曲が変わると、次の曲の頭に戻る

- 場所: `playback/LivePlayback.tsx:82-89`、`playback/useConfirm.tsx:15-19`、`session.ts:92-102`
- 起きること: 曲の終わり近くの目盛りをクリックし、確認を出したまま次の曲に入ってから「実行する」を押すと、`Session.seek` がその時点の曲（次の曲）の範囲に位置を収める。その結果、始まったばかりの次の曲が頭からやり直しになる
- 直し方: シーク先の曲の番号も渡し、`Session` 側で今の曲と違えば何もしない
- 確認: コードで確認

## 2. データが壊れる・1 件の不良で全体が止まる不具合

### 2-1. 壊れた JSON が 1 つあると、ライブ全体が開けない・保存できない

- 場所:
  - `backend/server/src/storage.ts:126-136`（`readProject`）
  - `storage.ts:167-175`（`listProjects`）
  - `storage.ts:264-272`（`readLedger`）
  - `storage.ts:300-313`（`readLive`）
  - `storage.ts:337`（`listLives`）
  - `lives.ts:47-53`（`parseSetlist`）
- 起きること:
  - 1 曲の `project.json` が空か `null` だと、`GET /api/lives/:id/songs` 全体が 500 になり、全曲の名前が出なくなる
  - セットリストの 1 曲の `versions.json` が壊れていると、`PUT /api/lives/:id` が毎回 500 になり、ライブの名前・曲順・設定を保存できない
  - `project.json` が壊れていると、「このライブにない曲です」という誤った 422 が返る
  - `live.json` にフィールドが欠けていると、一覧から何も表示されずに消える
- 直し方:
  - 読み込み・検証・マイグレーションを、ファイルの種類ごとに 1 つの関数にまとめる
  - 一覧系は、読めない 1 件を「読めない曲」として返し、全体を 500 にしない
  - `parseSetlist` は「台帳が読めない」と「曲がない」を分けて扱う
  - `writeJson`（`storage.ts:256-262`）で、rename の前に fsync する
- 確認: コードで確認。fsync がないことで電源断のあとに空のファイルが残るかは実機未確認

### 2-2. ライブの保存経路が 3 つあり、続けて操作すると前の変更が消える

- 場所:
  - `frontend/src/pages/LivePage.tsx:56-62`: 手元の古い `live` に patch を当てて PUT する。順番を守らず、応答が返るまで state も更新しない
  - `frontend/src/video/useSongVideos.ts:31-41`: 保存の直前にライブを読み直してから、その項目だけを変える
  - `frontend/src/playback/engine.ts:282-293`: 出力の設定を別の API で、順番に保存する
  - サーバー側の `backend/server/src/lives.ts:161-175`: セットリストを丸ごと置き換える
- 起きること:
  - 基本設定タブで数値を変えてすぐ別の項目を操作すると、2 回目の保存が 1 回目の結果の入っていない `live` から作られ、1 回目の変更が消える。セットリストを続けて並べ替えたときも同じ
  - 曲ページでリリックとモーションのバージョンを続けて変えると、2 回目の読み直しが 1 回目の保存より先に走り、1 回目の選択が消える
  - 開いたままのセットリスト画面で保存すると、曲ページで変えた選択を巻き戻すことがある
  - `createSong`（`setlist/SetlistPanel.tsx:93-98`）は保存を待たずに移動するので、曲ページが「セットリスト外」と表示することがある
- 直し方:
  - サーバー側で、セットリストの 1 項目だけを変える API（`PATCH /api/lives/:id/setlist/:itemId`）を作り、`updateLive` の中で読み直してから変える
  - フロントのライブの保存は、順番に送る 1 つの関数にまとめ、LivePage・useSongVideos・engine の 3 か所から使う
- 確認: コードで確認

### 2-3. 楽曲の保存を投げっぱなしにしていて、失敗に気づけない

- 場所: `frontend/src/editor/Editor.tsx:90-94`（照明の自動保存 `lighting/useLightingDraft.ts:64-79` もここを通る）、`backend/server/src/app.ts:55-63`
- 起きること:
  - `api.saveProject` の Promise を await も catch もしていないので、保存に失敗しても通知が出ない
  - ドラッグやタップで続けて PUT するとき、処理の順番が入れ替わると、古い内容がディスクに残ることがある
  - サーバーの PUT は全体の置き換えなので、2 つのタブで同じ曲を開くと、あとから保存した方が黙って勝つ
- 直し方:
  - 2-2 と同じく、順番に送って失敗を通知する
  - 必要なら、保存に revision を付け、競合したら 409 を返す
- 確認: コードで確認

### 2-4. MP4 書き出しの finish が 2 回同時に走ると、壊れた MP4 がバージョンとして登録される

- 場所: `backend/server/src/exports.ts:85-107`、`backend/server/src/versions.ts:53`
- 起きること:
  - 一時ファイル `video.mp4.tmp` と `segments.txt` の名前が固定で、排他もない
  - finish の FFmpeg が動いている間にリロードして同じ設定で書き出しをやり直すと（または 2 つ目のタブで書き出すと）、2 つの FFmpeg が同じ一時ファイルに書き込む
  - 先に終わった方が rename したあとも、もう片方が同じ inode に書き続けるので、`video.mp4` の中身が混ざる。それがそのままバージョンとしてコピーされる
- 直し方:
  - finish を `serialized("export:" + signature)` で順番に実行する
  - 一時ファイル名を毎回ユニークにする
  - `video.mp4` がすでにあれば、すぐ返す
- 確認: コードで確認

### 2-5. project.json の id とフォルダ名が違うと、音源の登録が別の曲を上書きする

- 場所: `storage.ts:139-141`（`writeProject` は `data.id` で保存先を決める）、`storage.ts:216`（`registerAudio`）。`app.ts:62` の PUT は `id: songId` で上書きしている
- 起きること: `songs/A/project.json` の中身が `id: B` のとき（フォルダの複製や zip の取り込みで起きる）に A へ音源を登録すると、`songs/B/project.json` が A の内容で上書きされる。排他のキーは `project:A` なので、B への保存とも排他にならない
- 直し方: `writeProject(liveId, songId, data)` のように保存先を引数で受ける。`readProject` で `id === songId` を確かめる
- 確認: コードで確認

### 2-6. 音源の登録が排他されておらず、古い音源を先に消している

- 場所: `storage.ts:181-217`
- 起きること:
  - 作業ファイル名（`assets/incoming<ext>`）が固定で、排他の外で処理している
  - 同じ曲へのアップロードが 2 つ重なると、`sha256` と実際のファイルが食い違うことがある。AI のキャッシュは sha256 ごとなので、違うボーカルが以後ずっと使われる
  - 古い `audio.*` を消してから `updateProject` するので、途中で失敗すると、`project.json` が消えたファイルを指したまま残る
- 直し方:
  - 処理全体を `project:<songId>` の排他の中で行う
  - 作業ファイル名をユニークにする
  - 新しいファイルを置いて `project.json` を更新してから、古いファイルを消す
- 確認: コードで確認。フロントがアップロードの多重実行を防いでいるかは未確認

### 2-7. zip の取り込みが、通常の読み込みとは別の検証になっていて抜けがある

- 場所: `backend/server/src/packages.ts:85-94`、`:118-139`、`:179-193`、`lives.ts:214-219`、`storage.ts:184-185`
- 起きること:
  - `live.json` は id と name しか確かめていない
    - `settings.images.*` に `../../../../etc/hosts` のようなパスを書くと、`GET /api/lives/:id/images/:slot` がワークスペースの外のファイルを返す
    - `settings.outputs` が欠けていても通り、2-1 のとおり一覧から消える
  - `project.json` は audio しか見ていない。id とフォルダ名の一致（2-5）や、`null` でないことを確かめていない
  - 音源のパスの規則が 2 か所で違う。`registerAudio` は `/^\.[a-z0-9]{1,8}$/`、`AUDIO_PATH` は `/^assets\/audio\.[A-Za-z0-9]+$/`
  - 既存のライブの `live.json` が壊れていると、ライブがないと判定される。そのあと、空でないフォルダへの rename が失敗し、置き換えで直すこともできない
  - 置き換えの途中（`rename(dir, old)` と `rename(staging, dir)` の間）に自動保存が `mkdir -p` で `dir` を作り直すと、2 つ目の rename が失敗する。元に戻す rename の失敗は `.catch(() => {})` で握りつぶされ、ライブが一覧から消える
- 直し方:
  - 展開したあとの作業フォルダに対して、2-1 でまとめた検証関数を通す
  - 音源のパスの規則は定数 1 つにまとめる
  - 取り込みでライブ単位の排他を取る
  - 元に戻す処理が失敗したら、握りつぶさずにログを出して 500 を返す
- 確認: コードで確認

### 2-8. 映像の比率と解像度を絞ったとき、保存済みの古い値を読み替えていない

- 場所: `frontend/src/shared/presets.ts:273-280`、`video/VideoPanel.tsx:19`、`video/renderer.ts:443-449`、`video/exporter.ts:111`
- 起きること:
  - `ASPECTS` が 64:9 と 16:9 だけになり、`Resolution` から 1200 が消えている
  - 16:10・9:16・1:1 や 1200p で保存済みの曲を開くと、`ASPECTS[aspect]` が undefined になり、プレビューも書き出しも例外になる
  - 比率と解像度の選択欄は、どれも選ばれていない表示になる
- 直し方: project を読み込むところで、未知の値は `DEFAULT_VIDEO` の値に置き換える
- 確認: コードで確認

### 2-9. TextAlive の JSON の取り込みで空のフレーズ・単語を通し、曲ページが毎回白くなる

- 場所: `frontend/src/shared/model.ts:42-63`（`normalize`）。落ちる側は `model.ts:95-99`（`spans` の `words[0].startMs`）と `timing/edit.ts:22-24`（`rangeSpan`）
- 起きること: 「保存済みの JSON から取り込む」で、`words: []` のフレーズや `characters: []` の単語を含むファイルを読むと、その内容で保存される。そのあと描画中に例外が出て画面全体が白くなる。保存済みなので、開き直しても同じことが起きる
- 直し方: `normalize` で空のフレーズ・単語を除くか、エラーにする。1-5 の ErrorBoundary も合わせて置く
- 確認: コードで確認

### 2-10. AI ジョブの id を画面のコンポーネントだけが持っている

- 場所: `frontend/src/editor/useCheckJob.ts:24-46`、`frontend/src/App.tsx:33`、`backend/ai/src/liveline_backend/jobs.py:47-54`、`:63-68`、`backend/ai/src/liveline_backend/app.py`
- 起きること:
  - 確認中に曲ページを離れると、cleanup が `runningJobs.delete` するだけで取り消さない。AI 側のジョブは動き続け、その間の新しい確認は全部 409 になる。id はもう残っていないので取り消せない
  - `runningCheckCount()` が 0 になるので、「AI 解析中は本番を開始できない」事前チェックをすり抜け、Demucs が GPU を使っている最中に本番を始められる
  - `_jobs` から終わったジョブを消さないので、結果を持ったまま増え続ける
- 直し方:
  - ジョブの状態を、`exportJobs` と同じようにモジュールの store に移す
  - AI 側に、実行中のジョブを取得する API を作る
  - 終わったジョブは消す
  - `proc.wait()` にタイムアウトを付ける
- 確認: コードで確認。`proc.wait()` が返らず running のまま残るかは実機未確認

### 2-11. セットリストに同じ曲を 2 回入れられるが、曲ページは 1 曲 1 項目が前提

- 場所: `backend/server/src/lives.ts:46`（重複を見ているのは項目 id だけ）、`frontend/src/video/useSongVideos.ts:21`（`find((i) => i.songId === songId)`）
- 起きること: API や zip の取り込みで同じ songId を 2 回入れると、曲ページでは最初の項目しか選べない。2 回目の項目のバージョンやオフセットは変えられない
- 直し方: サーバーで songId の重複を拒否する
- 確認: コードで確認

## 3. 同じことをする処理が分かれていて食い違うもの

### 3-1. パーライトの色を、プレビューと DMX で別の数え方で計算している

- 場所:
  - プレビュー: `frontend/src/lighting/stage.ts:18`。常に 8 台として数える
  - DMX: `lighting/frame.ts:70-74`。アドレスを設定した器具だけを、その中の順番と台数で数える。`lighting/fixtures.ts:4-6` の `fadeTiming` も同じ数え方
- 起きること:
  - 8 台のうち一部だけにアドレスを入れた会場では、chase・fill・wave・outward/inward・alternate・rainbow の見え方がプレビューと実機で変わる
  - 例: a〜d の 4 台だけなら、DMX では中央が b・c、プレビューでは d・e になる
  - 器具ごとのフェードと遅延も、プレビューには入っていない
  - `LightingPreview.tsx:2` のコメントは「実際に器具へ送っている色を出す」となっていて、コードと合っていない
- 直し方: 器具の設定からパーライトの並び（i, n）を決める関数を 1 つ作り、`stageAt` と `composeFrame` の両方で使う。プレビューは `fixtures` を受け取る
- 確認: コードで確認

### 3-2. 照明データの読み込み・compile が 3 か所にあり、失敗したときの扱いが違う

- 場所:
  - `playback/songData.ts:52-66`: 失敗を通知する。`lightingKey` が変わったときだけやり直す
  - `output/player.ts:203-213`: `.catch(() => {})` で、通知せずに消灯する
  - `lighting/engine.ts:130-143`: 失敗を通知する。計画が変わったときだけやり直す
  - 事前チェックの `playback/preflight.ts:27-36`: `res.json()` が通るかしか見ていない
- 起きること:
  - 一時的に取得に失敗すると、出力ウィンドウのパネルFX・スターLED だけが通知なしで消灯し、DMX とタイムラインは別のタイミングで通知・復帰する
  - 事前チェックを通っても、`upgradeLighting` や `compileLanes` で失敗するデータがある
- 直し方: 「URL → upgrade → compileLanes」を、URL をキーにしたキャッシュ付きの 1 つの関数にまとめ、3 か所と事前チェックで使う。出力ウィンドウは失敗を `error`（asset: lighting）で操作画面に報告する
- 確認: コードで確認

### 3-3. 再生計画が同じかの比較から、lightingUrl と motionLit が抜けている

- 場所: `playback/session.ts:135-144`（比較する項目を手で並べている）、`playback/protocol.ts:87-95`（出力に送る項目も別に手で並べている）
- 起きること: 一時停止中に照明のバージョンを変えると（`LightingEditor.tsx:167-171` が止めるのは再生中だけ）、リリックとモーションのときと違って待機に戻らない。再開すると、曲の途中から別の演出になる。README の「一時停止中に変えると待機に戻る」と合わない
- 直し方: 比較する項目を、出力に送る項目と lightingUrl・motionLit から作る 1 か所にまとめ、項目を足したときに比較から漏れないようにする
- 確認: コードで確認

### 3-4. ライブの「ある時刻に何を映すか」を、出力と再生タブのプレビューで別々に書いている

- 場所:
  - 出力: `output/player.ts:356-401`（`visualAt` で、フェード・クロスフェード・開始前と終了後の画像・役割ごとの補正・速度での追従を扱う）
  - 再生タブのプレビュー: `playback/LivePlayback.tsx:14-45`、`editor/LightingScreens.tsx:31-50`、`video/useSyncedVideo.ts:35-51`
  - 出力タブの iframe のプレビュー（`playback/PlaybackPanel.tsx:22-25`）は、`OutputPlayer` そのものを使っている
- 起きること: 再生タブのプレビューには、曲間のフェード・クロスフェード・開始前と終了後の画像が出ない。追従の方式も違う（0.15 秒を超えたらシーク）ので、2 つのプレビューと実際の出力で見え方が揃わない
- 直し方: `player.ts` から「状態と時刻から、役割ごとの表示内容（曲番号・曲内の位置・不透明度・クロスフェード・画像）を返す純関数」を切り出し、`LivePreview` もそれで描く。video 要素の制御（シーク・速度）は、それぞれの側に残す
- 確認: コードで確認

### 3-5. 歌詞の編集用の undo 履歴が別にあり、ほかの変更を消して戻す

- 場所: `frontend/src/lyrics/useLyricsEdit.ts:9-39`、`editor/Editor.tsx:88-127`
- 起きること: 歌詞タブで行の文字を消す → タイムラインでブロックをドラッグする → 「直前の編集を元に戻す」を押す、の順で操作すると、lyrics・timings・taps がまとめて歌詞を消す前の内容に戻り、ドラッグの結果が黙って消える
- 直し方: 歌詞の編集を Editor の履歴（`timing/history.ts`）に一本化し、ボタンも Cmd+Z と同じ undo を呼ぶ。同じ行を続けて直す間は 1 回にまとめる処理を、Editor の `record` 側に入れる
- 確認: コードで確認

### 3-6. 曲ページで素材バージョンの台帳を 2 か所で別々に持っている

- 場所: `video/useSongVideos.ts:16-28`、`:44-53`（映像用）、`lighting/useLightingDraft.ts:92-101`（照明用にもう一度 `listVersions` している）
- 起きること: 照明側の台帳は、曲ページを開いたときにしか読み込まない。同じ画面にいる間に追加されたバージョンが、曲ページの「最新」の表示やプレビューに出ないことがある。ライブ側の `playback/plan.ts:35` は毎回読み直すので、本番とずれる
- 直し方: 曲ページの台帳は `useSongVideos` の 1 つにまとめ、照明の一覧はそこから種類で絞り込む
- 確認: コードで確認

### 3-7. キー操作の処理が 3 か所にあり、「入力中なら無視する」条件が違う

- 場所:
  - `editor/Editor.tsx:164-186`: INPUT・TEXTAREA・SELECT を除外する
  - `editor/Timeline.tsx:159-171`: INPUT・SELECT・TEXTAREA・AUDIO を除外する。←→ は `seekTarget` を通さないので、曲の尺を超えて進める
  - `editor/Annotator.tsx:105-123`: input と select だけを除外する
- 起きること: フォーカスの場所によって、効くキーがばらばらになる。たとえば照明タブのスライダー（role=slider の div）にフォーカスがあると、←→ でスライダーと再生位置が同時に動く
- 直し方: 判定を `timing/shortcuts.ts` の `isTypingTarget(e)` 1 つにまとめる。←→ も `transportAction` と `seekTarget` に入れて、Editor のハンドラ 1 つで扱う
- 確認: コードで確認

### 3-8. サビ区間の変換と「フレーズがサビか」の判定が 3 か所にある

- 場所: `editor/Timeline.tsx:134-141`、`lyrics/LyricsPanel.tsx:38-45`、`:202`、`video/scene.ts:32-35`、`:55`。`buildScene(...)` も `video/VideoPanel.tsx:25` と `video/VersionTab.tsx:148`（sceneHash の比較に使う）で別々に呼んでいる
- 起きること: 判定の規則を 1 か所だけ変えると、歌詞一覧の「サビ」の表示と映像のサビが食い違う。`buildScene` の引数を片方だけ変えると、書き出した時点の sceneHash と比べられなくなり、「書き出し後に歌詞・タイミングが変わっています」が出続けるか、出なくなる
- 直し方: `shared/model.ts` に「project → ローカル時刻のサビ区間」と `inChorus(ms)` を置く。Scene は `sceneOf(project)` 1 つから作る
- 確認: コードで確認

### 3-9. タップのキーの文字列解析と、補正後の確定値の計算があちこちにある

- 場所:
  - キーの解析: `timing/timingsFromTaps.ts:20`、`:66`、`:107`、`timing/correct.ts:93`、`:98`、`timing/laneData.ts:90`、`:101`、`:168`、`editor/CheckPanel.tsx:22`、`:57`、`editor/Annotator.tsx:131`、`:219`。キーを作っているのは `shared/model.ts:125-145`
  - 補正後のタップから作った確定値と同じかの計算: `laneData.ts:189-190` と `CheckPanel.tsx:54`、`:63-67`
- 起きること: キーの形を変えると、直し漏れた箇所だけが黙って誤動作する（例: `split("-").length === 2` で単語か文字かを見分けている箇所）。反映済みかの判定はタイムラインと要確認の一覧で別々に計算していて、片方だけ直すと表示がずれる
- 直し方: `TapTarget` に wordIndex と種類を持たせ、文字列の解析をやめる。補正後の確定値は Editor の `correction` と一緒に 1 回だけ計算して、両方に渡す
- 確認: コードで確認

### 3-10. ffprobe・FFmpeg の呼び出しが 7 か所に分かれている

- 場所:
  - `-protocol_whitelist` なし: `backend/server/src/storage.ts:58-66`（`probeDurationMs`）、`:69-78`（`probeAudioCodec`）、`backend/server/src/beats.ts:40`、`backend/ai/src/liveline_backend/jobs.py:88`
  - あり: `storage.ts:83-110`（`probeVideo`）、`:199`（ALAC の変換）、`exports.ts:89-100`
- 起きること:
  - アップロードした音源（中身が concat や HLS の形式）を、whitelist なしの ffprobe が読む
  - 失敗したときの扱いが、例外・`""`・`null`・NaN とばらばら
  - `jobs.py:73` はエラーメッセージに `args[2]` を使っていて、ffmpeg の呼び出しでは「-i が失敗しました」と表示される
- 直し方: server 側の ffprobe と ffmpeg の呼び出しを 1 つのヘルパーにまとめ、whitelist を必ず付けて、失敗の扱いを揃える。`jobs.py` はコマンド名を引数で受け取る
- 確認: コードで確認

### 3-11. rAF のループを登録し直す位置が箇所ごとに違う

- 場所: `output/player.ts:357`（先に登録し直すので、例外が出てもループは続く）。`stage/ScreenCanvas.tsx:13-16`、`lighting/LightingPreview.tsx:52-67`、`playback/LivePlayback.tsx:21-28`、`playback/AudioMeter.tsx:25-30` は描いたあとに登録し直すので、1 回の例外でループが止まったまま戻らない
- 直し方: 共通のフックにまとめ、先に登録し直す
- 確認: コードで確認

## 4. 出力の通知と負荷

### 4-1. play() の AbortError を出力のエラーとして報告し、本物のエラーを報告しなくなる

- 場所: `output/player.ts:313`、`:168-179`、`:235`
- 起きること: play() の Promise が解決する前に `pause()` されると（開始直後の一時停止・停止、別の publish による `activate`）、AbortError を「読み込めません（コード undefined）」として報告する。`errorReported = true` が残るので、同じ読み込みの間に起きる本当のデコードエラーは報告されない
- 直し方: `e.name === "AbortError"` は無視する。`video.error` があるときだけ報告する
- 確認: コードで確認

### 4-2. 1 つの出力の再接続や補正値の変更で、全出力が止まって再生し直す

- 場所: `playback/engine.ts:163-165`（`hello` を受けると全体へ publish する）、`engine.ts:286-293`、`output/player.ts:215-225` → `:235`
- 起きること: 再生中に映像の補正（ms）を変えたときや、1 出力だけ再試行したときに、ほかの出力の動画も一度止まってから再生し直す。速度の補正もリセットされる。README の「その出力だけをやり直す」と合わない
- 直し方: `onState` で曲・状態・anchor が変わっていなければ `activate` しない
- 確認: コードで確認。見た目への影響は実機未確認

### 4-3. drift を受けるたびに、操作画面全体を再描画する

- 場所: `playback/engine.ts:138-141`、`:160-162`
- 起きること: 3 出力 × 1 回/秒で、`useEngine` を使う全コンポーネントが再描画される（`LiveTimeline` は memo なしで照明のブロックを計算し直す）。同じスレッドで動く DMX の 25ms ごとのフレーム作成が揺れる
- 直し方: drift は別の store に分け、`OutputsPanel` だけが購読する
- 確認: コードで確認。DMX の周期への影響は実機未確認

## 実機で確かめること

コードからは判断できず、Windows の実機で確かめる。

- 音声デバイスがなくなったことは、`audioDriver.ts:53-55` の `onstatechange` だけで検知している。USB オーディオを抜いたとき、state が変わらずに無音になったり既定の出力へ移ったりして、止まらない可能性がある
- `engine.ts:68-71` の `onChange` は、update（購読者のループ）→ publish の順に呼ぶ。購読者が 1 つでも例外を投げると、出力へ状態が届かない。今のところ例外を投げる購読者は見つかっていない
