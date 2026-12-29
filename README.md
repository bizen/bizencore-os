# bizencore terminal

Web 版は To do から始まります。タスク名をタップして、メモ、今日の予定、期限を編集できます。「ゴール」は必要なときだけ記入します。以前の完了条件もここに表示します。階層やボードは「… → 階層・ボード編集」から開けます。

- 「… → 一括編集」で複数のタスクを選び、今日の予定に追加、完了、削除ができます。変更直後の「元に戻す」で一括操作を取り消せます。
- 左にスワイプして指を離すと削除します。子タスクや進行中のBot依頼があるときは確認が出ます。
- 削除するたびにタスク名と「元に戻す」が6秒間表示されます。連続で削除すると、最新の通知が一番手前に重なります。「ほか○件」をタップすると、古い通知を開いて個別に戻せます。親子を別々に削除した場合は、先に親を戻してください。
- 一番手前の通知から戻すと、その前の通知の残り時間が6秒に戻ります。添付ファイルの同期待ち時間を確保するため、延長は最初の削除から45秒までです。添付の復元には、削除の同期から60秒以内に取り消しがサーバーに届く必要があります。
- 右スワイプか詳細の「Botに依頼」で依頼先を選びます。Dotにタイトル、メモ、ゴール、依頼後のやりとりを渡します。参考資料は選んだものだけを共有します。
- 深く右にスワイプしてペンが出たところで離すと、今回の依頼にだけメモを添えられます。メモを入力して依頼先のボタンを押すまで送信しません。回答や再試行、同じBotが自動で進めるサブタスクにも引き継ぎます。タスク本体のメモは変わりません。
- Botは必要に応じてサブタスクを作ります。例えば「VCに応募する」なら、応募条件の調査や下書きをBotが進め、内容の確認と応募は「自分」に残します。質問が届いたら「自分」で回答すると、Botに続きの依頼が届きます。
- Dotの接続後、未送信の依頼を開き「自動受取を設定してコピー」を押します。初回だけ、10分以内に受け取り先のDotの非公開チャットへ設定文を送ります。購読が成立すると、その依頼と設定中の新しい依頼を自動で通知します。「… → 自分のBot」から設定した場合は、画面に示した未送信の件数が対象です。
- 「自動受取中」になったら、この端末では右スワイプだけで新しい依頼を送れます。「… → スワイプ時に毎回確認する」で送信前の確認を戻せます。端末を変えた場合は「自分のBot」で「右スワイプでDotに依頼する」を選びます。
- 親タスクの右端の矢印で子タスクを開閉できます。以前ロックしたタスクも、ほかのタスクと同じように扱えます。

タスクはブラウザの localStorage に保存される。サインインは任意で、
した場合だけ Convex 経由で他の端末と同期する。

## 自動リスト

左上のフィルターで開きます。端末内でタスク名を既存のラベル名や手動で分類したタスク名と照合します。既存の分類に当てはまらない場合は、同じテーマや固有名詞を持つタスクが2件以上あるとリストが現れます。完了済みのタスクも照合に使い、未完了がなくなった自動リストは非表示にします。手動で作成したリストは空でも残ります。

- 詳細の「リスト」で指定を変更できます。「未分類」を選ぶと自動分類を止め、「自動」で再開します。サブタスクは親の分類に従います。
- 個人用の分類を変えても、元の並び、親子関係、パートナーとの共有先、ラベルに割り当てたBotの対象は変わりません。既存のラベルを開いて新しいタスクを作ると、従来どおりそのラベルの配下に追加されます。
- 接続済みのBotがあるときは、手動指定も進行中の依頼もない未分類のタスクを「未分類をBotに相談」から選べます。送信時に表示したタスク名（最大20件）と候補のリスト名（最大30件）だけを渡します。メモ、添付、他のタスクの本文は渡しません。返答時にタイトルや分類が変わっていたタスクには適用しません。

## モバイルの品質基準

Playwright と Chromium のある環境で `npm run test:mobile` を実行します。別の場所にある Playwright を使う場合は `PLAYWRIGHT_MODULE_PATH` にそのモジュールの絶対パスを指定します。テストには架空のデータを使い、外部の Bot への通信は行いません。

- 幅 320〜1280px の検証でページに横スクロールを出さない。一括編集の主要ボタンと選択行は縦横 44 CSS px 以上にする。
- 250 件の一覧で完了と取り消しを繰り返す。各クリックから 2 回目の描画コールバックまでの中央値が 100ms 未満で、毎回状態が切り替わることを確認する。これはローカルの描画応答を調べる検査で、実機の指の反応や通信時間は含まない。
- 縦スクロール、短いスワイプ、キャンセルで削除やBot依頼を実行しない。動きを減らす設定でリストのアニメーションを止める。日本語の変換中に Enter で登録しない。
- 一括削除前に件数を示し、未選択の子タスクを巻き込むときは追加件数を明示する。一括操作は 1 回で取り消せる。
- 未送信、通知中、通知済み、作業中を区別する。自動受取が有効なときは右スワイプで1件だけ送り、再スワイプで重複依頼を作らない。

## キーボード

| キー | 動作 |
| --- | --- |
| `Enter` | 下に新しい行 |
| `↑` / `↓` | 行を移動 |
| `→` | 行末から右へ抜けてメタ欄へ |
| `← / →` | メタ欄（種別 / today / 期限 / 削除など）を歩く。`←` で本文へ戻る |
| `Tab` / `⌘→` | サブタスクにする（1段下げる） |
| `⇧Tab` / `⌘←` | 1段上げる |
| `⌘↑` / `⌘↓` | 行ごと並べ替え（子も一緒に動く） |
| `⌘Enter` | 完了 / 未完了 |
| `⇧Enter` | メモを開く |
| `⌥T` | today に入れる / 外す |
| `⌥E` | 右パネルの作業想定時間へ移動（`30` / `45m` / `1.5h` / `1h30`） |
| `⌥M` | クエスト種別（なし→橙→青）を切り替え。ラベルの行では色 |
| `⌥S` | ラベルを追加 |
| `⌥C` | 完了を整理（完了済みへ移す） |
| `⌥⇧C` | 完了を削除 |
| `⌘⌫` / 空行で `⌫` | 行を削除 |
| `⌘Z` | 取り消し |
| `⌥1` / `⌥2` / `⌥3` | all / board / today 表示（board はラベルごとの列を横に並べる） |
| `⌥4`〜`⌥9` | 追加順で先頭6件のラベルフォーカスへ切り替え |
| `⌘F` | 検索 |
| `⌘/` | ショートカット一覧 |
| `Esc` | 編集をやめる / 検索を消す |

Windows / Linux では `⌘` を Ctrl、`⌥` を Alt に読み替える。

気づきにくいキーはフッターにも小さく出してあるので、`⌘/` を開かなくても目に入る。
定義は `src/lib/shortcuts.ts` の1か所にあり、ヘルプとフッターの両方がそこを読む
（`footer` を持つものだけがフッターに並ぶ）。

> `⌥` 側に寄せているのは、`⌘T` / `⌘N` などがブラウザに奪われて
> `preventDefault()` が効かないため。

## 見た目の決めごと

**完了済みの棚** — フッターの下に置いてある。開いた状態が既定。

チェックしただけではタスクはその場に残る。フッターの `完了を整理`（`⌥C`）を
押したときに、完了したものがまとめて棚へ移る。どのラベルの下にあっても
引き上げるので、リストにはこれからやるぶんだけが残る。
`⌥⇧C` で完了を削除。どちらも `⌘Z` で戻せる。

棚の中でチェックを外すと、元いた場所へそのまま戻る（並び順は変えておらず、
`filed` の印を外すだけのため）。サブタスクは親の内訳なので棚へは移さない。

**行の形** — 左に状態、中央に本文、右にメタ欄。メタ欄は
`種別 / today / 期限 / 削除 / 詳細` のメタ欄を置く。本文の行末で `→` を押すと
メタ欄へカーソルが移り、`←` `→` で歩いて Enter で操作できる。
作業想定時間は右パネルか `⌥E` で入力する。ラベルの行には色とフォーカスの操作がある。
フッターには残っているぶんの想定時間の合計が出る。

**色の役割を分ける** — 青は「選択・today」、氷のシアン
（`--done-color`）は「完了」だけ。この2つが混ざらないようにしている。

**完了の演出** — 0.5 秒で終わる4層。塗りがわずかに行き過ぎて立ち上がり、
チェックの線が描かれ、輪がひとつ外へ抜け、行がひと呼吸だけ光って沈む。
親を完了すると子も完了するので、上から 50ms ずつずらして点く。
戻すときは演出なし。`prefers-reduced-motion` では色の変化だけ残る。

完了しても本文に取り消し線は引かない。本文とメタだけ沈めて、
チェックの氷色は明るいまま残す（済んだ印が列として貯まっていく）。

## データモデル

タスクとラベルを1本の木で持つ。

- ルート直下にラベル（保存上の型名は互換のため `section`）とタスクが並ぶ
- ラベルには色を付けられる（`blue` / `violet` / `pink` / `amber` / `green`）。
  削除の隣のボタンから選ぶ
- 完了済みの棚は `filed` の印で表す。位置（`parentId` と `order`）は動かさない
- タスクには作業想定時間（分）と期限（日付、任意で時刻）を持たせられる
- 何も書かれていない行は、そこから離れた時点で消える（最後の1行は残る）
- タスクは子タスクを持てる（ラベルを数えず最大4段。既存の深いタスクは保持）。ラベル直下のタスクは1段目の位置に揃える。線はラベルには接続せず、タスク同士を深さに応じて色分けする
- 並び順は兄弟内の fractional order。同期しても衝突しにくい
- 削除はトゥームストーン（`deletedAt`）。同期先にも削除が伝わる
- `today` は割り当てた日付（`assignedDate`）。日付が変われば自動的に外れる

実体は `src/lib/taskModel.ts`（純粋関数）と `src/lib/taskStore.ts`
（localStorage ストア + undo）。

## 同期（任意）

サインインすると `src/components/SyncBridge.tsx` が働く。

- ローカルが正。突き合わせは**欄ごと**に新しい方を採る（`src/lib/itemMerge.ts`）。
  行ごとに採ると、AI が文言を、人がメモを同時に直したときに片方が黙って消えるため
- 欄ごとの変更時刻は `stamps` に持つ。一緒に動く欄は組にする（位置は `parentId` + `order`、
  完了は `done` + `filed`）。`stamps` の無い古い行は、どの欄も `updatedAt` とみなす
- 時刻は、それまでに見たどの時刻よりも後にする。端末の時計が遅れていても、
  他の変更を見てから書いた編集が負けないように
- 同じ規則をブラウザ（`taskStore.mergeRemote`）、サーバの push（`convex/sync.ts`）、
  MCP の書き込み（`convex/mcpTasks.ts`）の3か所で使う
- 他の端末や AI の変更で勝った欄は取り消し履歴にも写す。`⌘Z` で自分の編集を
  戻したときに、AI の変更まで巻き戻さないように
- 初回サインイン時に、旧スキーマ（`tasks` / `taskListEntries`）のタスクを
  一度だけ新しいツリーへ取り込む（旧「見出し」はそのままラベルになる）

## MCP（任意）

Claude などの AI から、このタスクリストを読み書きできる。

MCP Appsピッカーのロゴ用Instrument Serifは `src/assets/brand-fonts.css` で正体・斜体を同梱する。Google Fontsの取得ができないホストでもロゴが代替書体にならないよう、単一HTMLにフォントを含め、リソースのCSPでは `data:` を許可する。ライセンスは `src/assets/instrument-serif-OFL.txt` と配信HTMLに含める。

`/mcp` は Vercel Functions（`api/mcp.ts`）。Clerk の OAuth で人を特定し、
その userId を Convex の `/mcp/*`（`convex/http.ts`）へ渡す。共有の秘密は
Authorization ヘッダで送る。Convex の関数の引数に載せると実行ログに残るため。
書き込み先は `syncItems` なので、開いているブラウザが既存の同期で拾う。

| ツール | 動作 |
| --- | --- |
| `list_tasks` | 残っているタスク、ラベル名、id を返す。`label`、`today`、`query` で絞り込み。`include_subtasks` で子も独立した候補にする。既定で50件、最大100件ずつ。続きは `next_offset` を `offset` に渡す |
| `get_task` | 指定IDの最新メモ、添付、完了条件、親の経路、全階層のサブタスクを読む |
| `attach_context` | 新しい資料またはリンクを添付。同一内容の再送は既存IDを返す。既存資料と同じ題名なら新規作成せず更新を促す |
| `update_context` | `attachment_id` と最新の `expected_revision` で文章資料を更新。`replace` は置換、`append` は同じ資料への追記。古い版からの更新は拒否 |
| `start_task` | bizencoreデスクトップ内の通常ターミナル専用。呼び出し元の担当へ追加、または同じタスクの検討／実行を更新する。他環境には公開しない |
| `work_on_task` | ラベル（全件も可）→未完了タスクの順に選び、最新情報と作業指示を返す。タスク選択では検索・30件ずつのページ移動・ラベル選択への戻りができる。フォーム非対応時は `task_id` で直接指定 |
| `open_task_picker` | MCP Apps対応クライアントに視覚的なタスクピッカーを開く。ラベル・Today・期限・検索で絞り、選んだIDだけを会話へ戻す。AIは `work_on_task(task_id)` で最新情報を再取得する |
| `connect_dot` | Terminalで許可したChatGPT接続を確定。タスクは読み取らない |
| `claim_dot_job` | ChatGPT Dots宛ての待機中の依頼を1件だけ作業中にする。対象がなければ `job: null` |
| `report_dot_job` | 受け取った `taskId` と `attempt` に進捗、質問、成果、失敗を返す。タスク自体は完了にしない |
| `record_task_progress` | 親は未完了のまま、検証済みサブタスクだけチェックし、残作業のサブタスクと途中経過を記録する。同名の直下サブタスクは増やさず、作業状況の資料も同じIDで更新する |
| `add_task` | 1件足す（メモ / 既存ラベル / 想定時間 / 親タスク指定） |
| `add_tasks` | まとめて足す。並びは渡した順。サブタスクも一緒に渡せる |
| `delete_task` | 削除待ち操作を作り、フォームまたはWebで本人が確認してから子も一緒に削除。`request_id` 指定時は結果の照会のみ |
| `complete_task` | 完了にする（子も一緒）。`done: false` で戻す |
| `update_task` | 文言・メモ・想定時間を直す。`today` に日付（YYYY-MM-DD）で today に入れる / 空文字で外す |
| `add_label` | ラベルを1つ作る（いちばん下に） |
| `move_task` | タスクを別のラベル、または別のタスクの下へ移す（子もついてくる） |
| `label_to_task` | ラベルをタスクに変える。中のタスクはサブタスクになる |

bizencoreデスクトップ内の通常ターミナルでは、ラベル・タスク未選択でも起動できる。
会話中に対象と「検討／実行」が決まると、AIがデスクトップ専用の `start_task(task_id, intent)` を呼び、既存の担当欄へ追加する。作成・読み取りだけでは追加しない。
同じターミナルで異なるラベルのタスクを最大3件担当でき、完了済みも外すまでは数える。4件目は既存担当を外すか別ターミナルで始める。担当を外しても実行中の作業は停止しない。
`start_task` の入力は `task_id`（既存タスクの正確なID）と `intent`（`consult` / `execute`）。成功時は `{"assigned":true,"task_id":"…"}` を返す。同じIDの再送では担当件数を増やさず、意図を更新する。検討から実行への変更はユーザーの実行合意後に通知する。
上限超過・別ペインで担当中・完了／削除／棚入り済み・終了または失効した接続・反映確認の失敗はMCPの `isError: true` と理由を返す。失敗時は着手を保留して解決し、無断で担当を外したりターミナルを増やしたりしない。応答が途切れた場合は担当表示を確認してから同じIDで再試行する。
通常のWeb MCPや外部CLIで `start_task` が提供されない場合は、既存の作業手順を継続し、ターミナルへ紐付いたとは報告しない。
担当は個別に表示・解除・保存される。起動時のラベルはタスク選択の絞り込みであり、タスクの所属や作成先を自動変更しない。専用のオーケストレーション・分解では担当を追加できない。

MCPプロンプト `work_on_task` も公開する。Claude Code CLIでは
`/mcp__bizencore__work_on_task` から起動できる。Codex CLIでは
`skills/bizencore-work-on-task` をユーザースコープにインストールすると、
`$bizencore-work-on-task` からラベル→タスクの会話選択を始められる。
このリポジトリで `mkdir -p ~/.agents/skills && cp -R skills/bizencore-work-on-task ~/.agents/skills/` を実行する。
Codex DesktopやClaude Code DesktopのCodeタブでは、チャットで
`work_on_task` の使用を依頼できる。
選択は MCP Apps ピッカー → クライアントの選択フォーム（elicitation）→ 普通の番号リストの順。
ピッカーを開いた後は選択を待ち、並行して別のフォームやリストを出さない。
MCP Apps が使えない場合だけフォームへ、フォームも使えない場合だけ
`list_tasks` でラベル（全件も可）、次にタスクを番号リストから選び、
選んだIDを `work_on_task` に渡す。どの選択方法でもAIは最新情報から目的・現状・
完了済み・残作業を整理する。詳細パネルとMCP Appsでは「検討する／実行する」を
選んでハンドオフできる（初期値は検討）。詳細パネルではこれと独立して
「MCPで進める／内容だけ渡す」を選ぶ。意図を選んだ場合はそのまま引き継ぎ、
未確認の場合だけ作業を進めたいか、方針や要件から相談したいか、
まず伝えたいことがあるかを聞いて回答を待つ。相談中は勝手に実装へ移らず、
着手の合意後に同じ会話で作業を続け、検証済みの完了か
途中経過・質問待ちの理由を記録する。MCP Apps のピッカーは本体と共通のCSS・ロゴ・タスクツリーを使う。

コンテキストの文章は資料として扱う。一覧の短い抜粋から全文ビューを開き、
Markdownの見出し・表・箇条書きを閲覧し、本文コピーとmd/txt書き出しができる。
アプリ内編集や日誌は作らない。エージェントは既存資料を読んでから更新・追記し、
別テーマの場合だけ新規資料を作る。本文は最大100,000文字、タスクの添付データは
合計512 KiB以内（外した資料の同期用データも含む）。上限超過は拒否し、本文は切り捨てない。
`list_tasks` は長い本文を抜粋し `text_truncated` を返す。更新前には `get_task` で全文を読む。

`add_task` は既存のラベルにしか入れない。無いラベルを指定したときは
MCP のエリシテーションで既存ラベルを選んでもらい、確認できなければ書き込まない。
削除は接続方式から独立した確認待ち操作を Convex の `taskActions` に保存する。
新方式（2026-07-28）でフォーム対応を申告したリクエストには `input_required` を返す。
フォームを使えない接続には `/task-actions/:requestId` の確認リンクを返す。
現在の旧方式HTTPはリクエスト単位のステートレス接続なので、初期化時にフォーム対応を
申告していても確認リンクを使う。CLIかGUIか・アプリ名では判定しない。

確認ページはログインが必要で、依頼した本人だけが削除・キャンセルできる。
リンクを開いた段階では同期の取り込み・タスクへの書き込みをしない。
フォームの回答とWebの承認は同じ削除処理を通る。対象と配下のID・更新時刻を確認し、
変更済み・期限切れ（10分）なら実行しない。削除と実行済み記録は一つのトランザクションで
確定するので、再送や複数画面からの承認も重複実行しない。
エージェントはユーザーの操作後に同じ `task_id` と `request_id` で結果を照会できる。
承認前の自動ポーリングや、会話文・ツール引数で確認を代用することはしない。
確認記録は24時間後に回収し、アカウント削除時も消去する。

確認リンクの送り先は、本番Vercelでは `https://terminal.bizencore.com`、プレビューではその
デプロイのURL。別の構成では `MCP_CONFIRMATION_ORIGIN` に同じConvex・Clerkを使うWebの
オリジンを指定する（HTTPS、ローカル開発時のみHTTP可）。ローカルAPI未設定時と隔離した
デスクトップ開発環境はリンクを発行しない。デスクトップの `createDesktopMcp` に
`confirmationOrigin` を指定すれば同じ開発用Webへ接続できる。本番へ誤誘導しない。
Electronのプレビュー起動時は `BIZENCORE_PREVIEW_WEB_ORIGIN` でも指定できる。

必要な環境変数（Convex と Vercel の両方）:

```
MCP_SHARED_SECRET          両者で共有する秘密
CLERK_SECRET_KEY           Vercel: OAuth 検証。Convex: アカウント削除（同じ Clerk インスタンスの鍵）
CLERK_JWT_ISSUER_DOMAINS   Convex 側のみ。受け付ける Clerk のドメイン（カンマ区切り）
```

本番の Clerk は `bizencore.com`（Frontend API は `https://clerk.bizencore.com`）。
アプリは `https://terminal.bizencore.com`、`chrct.com` はそこへ転送する（`vercel.json`）。
旧 `app.bizencore.com` も同じプロジェクトに残し、画面は転送するが、設定済みのMCPクライアント・
Grok Bot・通知のため `/mcp`・`/api/`・`/grok-bot/`・`/.well-known/`・`/notifications-sw.js`・
`/version.json` は転送せずそのまま返す。

Clerk を別のインスタンスへ移すとユーザー ID が変わるので、Convex のデータを
付け替える: `npx convex run migrations:moveUser '{"from":"user_…","to":"user_…"}'`

`CONVEX_SITE_URL` は任意。無ければ `VITE_CONVEX_URL` の
`.convex.cloud` を `.convex.site` に読み替える。

### アカウント削除

設定の「アカウント」→「アカウント削除」から、確認欄に「削除」と入力して実行する。
削除するのは認証中のアカウントのみ。Google アカウントやパートナー本人のデータは対象外。
共通の端末タスク・保存テキストは保持し、対象アカウント専用の端末キャッシュだけを消す。

Convex に、フロントの認証先と同じ Clerk インスタンスの `CLERK_SECRET_KEY` が必要。
鍵は Clerk Dashboard の API Keys から取得し、Convex Dashboard の Environment Variables に保存する。
`VITE_` 環境変数や Git に秘密鍵を置かない。未設定・無効な鍵の場合、削除を開始しない。

サーバーは本人の認証と Clerk ユーザーの実在を確認してから削除を受け付ける。
受付時に共有を解除して、同期・MCP・ファイル追加などを停止する。添付の所有者台帳を使い、
アカウントの全テーブル（旧スキーマを含む）を少量ずつ消した後、Clerk アカウントを削除する。
完了までは「受付」と「完了」を区別して表示する。ブラウザを閉じても継続し、失敗は自動再試行。
アクションの異常終了は監視用の予約ミューテーションが再開する。
古いセッションによるデータ再作成を防ぐため、プロフィールやタスク内容を含まない削除済み ID と処理状態のみ保持する。
既存の公開ダウンロード URL や、通信していない端末のコピーを遠隔から消去するものではない。

テストは架空アカウントとモック通信のみ。実ユーザーの削除を動作確認に使わない。

## スタック

- React 19 + Vite + TypeScript
- React Router v7
- Clerk（任意のサインイン）
- Convex（任意の同期）
- lucide-react（アイコン）
- IBM Plex Sans / IBM Plex Sans JP（本文）、JetBrains Mono（日数・件数）

## セットアップ

```bash
npm install
```

`.env.local`（同期を使う場合だけ必要）:

```
VITE_CONVEX_URL=https://<your-project>.convex.cloud
VITE_CLERK_PUBLISHABLE_KEY=pk_test_xxx
```

> 環境変数が無くてもタスクは動く。同期 UI が出ないだけ。

## 開発

```bash
npm run dev

# 同期を使う場合は別ターミナルで（_generated を生成）
npm run convex
```

## ビルド

```bash
npm run build
npm run preview
```

## ファイル構成

```
src/
  App.tsx                     シェル + ナビ + ルーティング
  index.css                   スタイル
  lib/
    taskModel.ts              ツリーの型と純粋関数
    taskStore.ts              localStorage ストア（undo 付き）
    taskDates.ts              日付まわり
  pages/
    TasksPage.tsx             タスクリスト（キーボード操作の本体）
  components/
    SyncBridge.tsx            サインイン中だけ Convex と同期
    KeyboardHelp.tsx          ⌘/ のショートカット一覧
    task/
      TaskRow.tsx             1行
      DeadlineField.tsx       期限の入力ポップオーバー
convex/
  sync.ts                     pull / push / 旧スキーマの取り込み
  countStocks.ts              旧バージョンの保存データ用
  schema.ts
```

### Task notifications

Notifications are opt-in per signed-in account and installation, in Settings → 通知. The backend uses the saved account timezone. A minute scheduler sends time-specific deadlines within 30 minutes, a morning Today summary (count, carryover count and first actionable title), and synchronized `completedBy: ai` transitions since opt-in. Manual checks and old completions do not notify. The first actionable task title is included in the notification text; opening it shows Today. The morning send window is 30 minutes; date-only deadlines do not notify. Desktop notices require the app to be running; mobile Web Push works in the background after browser permission (iOS/iPadOS: install on the Home Screen).

Before deploying the notification backend, run `node scripts/create-push-keys.mjs` once. It creates an ignored, mode-0600 `.env.web-push.local`. Set `WEB_PUSH_PUBLIC_KEY` and `WEB_PUSH_PRIVATE_KEY` in the target Convex deployment using that file; never copy the private key into Vite variables or client code, and preserve the pair on later releases. The notification UI remains unavailable for Web Push until both server variables are present. Deploy `convex/crons.ts`, `convex/notifications.ts`, `convex/pushNotifications.ts` and the additive schema with the web/desktop clients. Serve `/notifications-sw.js` directly as JavaScript, before the SPA fallback. This worker does not intercept fetches or cache the app. Check real iOS/Android/macOS permission and background delivery after deployment; do not use another user's subscription to test.

## 設定画面

Web・デスクトップ共通の設定は「一般・外観・通知・パートナー・接続・アカウント」に分類しています。広い画面では左にカテゴリ、右に内容を表示し、700px以下ではカテゴリを上部へ移します。検索は設定名・関連キーワードからカテゴリを絞ります。カテゴリ間では編集中の入力を保持し、Escapeで閉じ、開いたボタンへフォーカスを戻します。パートナー招待リンクから開いた場合はパートナーを最初に表示します。

`node --test tests/settingsNavigation.test.mjs` で検索を検証します。`node tests/settings.browser.mjs` は認証・通知・削除APIをサンプルに置き換えたUI回帰テストです。`node tests/settings.fixture.mjs /private/tmp/bizencore-settings-preview` で同じ隔離プレビューを生成できます。実アカウントの変更やネイティブ操作は行いません。

## 自分のBotに依頼する

Web版でサインインし、右上の「…」→「自分のBot」を開きます。

**ChatGPT Dots** では、ChatGPTのBizencoreプラグインを使います。「許可してコピー」を押してから10分以内に、接続文をDotの非公開チャットに送ります。プラグインが `connect_dot` を実行すると「接続済み」に変わります。この時点では依頼の取得も定期実行も始まりません。認証の単位はTerminalのユーザーとChatGPTのOAuthクライアントです。同じ連携アカウントの別のチャットでもDot宛ての依頼を受け取れます。

Dotの自動受取を設定すると、Terminalが依頼ごとに `terminal.job.queued` を通知します。Dotはイベントの `data.request_id` をそのまま `claim_dot_job` に渡します。定期実行は不要です。新しいツールが見つからない場合は、プラグイン側でツール一覧を更新してください。

**OrcaBotとGrok Bot** では、一度だけ使える接続文を10分以内に本人のBotの非公開チャットへ貼り付けます。再発行すると古い接続文は無効になります。Bot側でHTTPS通信、トークンの安全な保存、定期実行が必要です。

解除するとその接続からの取得と報告を拒否します。すでに渡った情報の回収や外部作業の停止はできません。定期実行の停止はBot側でも確認してください。Terminalから有料モデルAPIは呼びません。Bot側の契約や実行枠は各サービスの設定に従います。

- タスクを右に引き、接続済みのBotを選びます。「次回から右スワイプだけで依頼」は同じ端末・アカウントと接続先の組み合わせに保存します。リストのメニューで解除できます。
- OrcaBotとGrok Botには15分ごとの確認を依頼します。実際の時刻はBot側の設定によります。受け取るまで「受取待ち」、取得後は「作業中」と表示します。
- 質問への回答や成果の修正依頼は同じ行を再度受取待ちにします。成果を確認して完了するのは本人です。未取得・実行中の依頼は24時間で期限切れになります。

OrcaBotとGrok Botの接続では、ConvexのHTTPアクションに対して全てPOSTします。接続時の `/agent/pair` は一回限りの接続コードをBearer認証で受け、Bot専用のトークンを返します。以降はそのトークンで認証します。`/agent/claim` は待機中の依頼を古い順に一件返し、対象がなければ `{"job":null}` を返します。`/agent/report` に `taskId`、`attempt`、`kind`（progress、question、result、failed）、`headline`、`body` をJSONで送ります。別Botや古い試行からの報告は拒否します。

### Botがサブタスクを作る条件

`job.autoPlan` が `true` のとき、Botは成果物を分けるか人に作業を引き継ぐ必要がある場合だけ、`kind=result` に要約の `body` と作業順の `steps` を返します。各項目は `{text, owner, ready}` で、2〜10件です。単純な依頼は `steps` を省きます。情報が足りずに作業が止まったら、`kind=question` の `headline` に質問を1つ返します。

- `owner=ai` で単独で進められる作業だけ `ready=true` にします。Terminalが同じBotに個別に依頼します。後続のAI作業は、前の作業の成果が届くか、本人が作業を完了すると続きます。
- 判断、購入、応募や送信は `owner=human`、`ready=false` にします。
- 後続の依頼では、親のタイトルと、同じBotが作った先行作業の成果を直近5件まで引き継ぎます。ほかの作業のメモや添付は本人が選んだ場合だけ共有します。
- `job.remainingSteps` が届いた場合、Botは計画が変わったときだけ、成果とともに更新後の残作業をすべて `steps` に入れて返します。自動更新は親タスクごとに1回までです。本人の担当と順序は維持し、すでに開始した作業や本人が編集した作業は置き換えません。
- 以前の `job.planOnly` 付きの依頼では、本人が提案を確認してからサブタスクを作ります。

`node --test tests/agent.test.mjs` で接続・受取・回答・成果・取消をHTTP経由で検証できます。`node tests/todoList.browser.mjs` でタッチ操作を検証できます。

## ラベルにGrok Botを割り当てる

ラベルごとに担当のGrok Botを1体割り当てられます。判断依頼はタスク詳細と「受信箱」に届き、どちらからでも返信できます。作業報告は何をしたか、何が変わったか、何を確認したかを文章で残します。PRや共有ファイルなどはリンクを添えられます。

1. Terminalでラベル横のBotマークを押し、「Grok Botで設定する」を選びます。Grok Botに入力済みの依頼を送信し、Terminalの許可画面でラベルを確認して接続を許可します。別のBotを使う場合は、「別のBotを使う・アプリが開かない」からBot本人の共有リンクを指定します。
2. Botの返信からWebhook画面を開き、「POST to」と「key」をTerminalに貼り付けて「テストして接続」を押します。Grok BotからのアクセスとRoutineの呼び出し受付を両方確認すると、接続済みになります。
3. ラベル横のBotマークから「Grok Botの巡回」で出勤時刻を1日1〜6回選んで保存します。アカウントに設定したタイムゾーンで、各時刻に1回ずつ呼び出します。「今すぐ巡回させる」で時刻外にも呼び出せます。「前回」はWebhookの受付状況です。実際の進捗と完了はタスク詳細の「Botの作業報告」に表示します。

### 任せ方と Bot社員

関わり方は4段階です。「確認・監査」（初期値。実行はしない）、「まず反論・検証モックまで」（作らずに反論・分析・使い捨てモックで判断を仰ぐ）、「実行を任せ、完了は必ず確認」、「実行も任せる」。ラベルごとに「新しいタスクの既定の関わり方」を決めると、個別に変えていないタスクはすべてその既定に従います。タスク詳細で既定と違う関わり方を選んだときだけ、そのタスクの設定として残ります。

受信箱の「Bot社員」（`/inbox?view=team`）では、Botごとに接続状況・出勤時刻・未完了の件数を見ながら、既定の任せ方の変更、成し遂げたいことの追加（「追加してすぐ巡回」で即呼び出し）、担当タスクごとの関わり方の変更ができます。成し遂げたいことを書いておけば、夜の巡回で進み、朝には受信箱の「最近の成果」（直近72時間に完了・承認・マージしたもの）で確認できます。

判断を仰がれたら、納得してボツにすると理由が「ボツと学び」に残り、Botは同じ案を新しい根拠なしに再提案しません。規範（判断基準・ボツ基準・自律範囲）は全Botが行動前に読みます。確認依頼を承認するときに「この種は今後聞かずに進めてよい」を書き添えると、そのラベルの自律範囲として保存されます。

Terminalではラベル名とGrokのアイコンで接続を表示します。接続後、Botマークからスキン画像を追加・変更できます。「接続を管理」で接続をやり直すと、接続を再承認するまで巡回と返信の呼び出しが止まります。

朝の通知を有効にしている端末では、対応待ち（判断依頼・完了の確認・プルリクエストの確認）がある日の朝の通知から受信箱を開けます。返信は通知の失敗時も保存されます。受信箱から再通知するか、次の巡回で処理できます。

各コネクタの接続キーは、その担当ラベルの読み取り・起票・判断依頼・結果記録に限定されます。Grok Botでは同一アカウントの複数のBotでコネクタを共有できるため、Routineの指示で使用するコネクタを名前で指定してください。環境変数 `GROK_BOT_PILOT` で設定済みの試験接続は引き続き利用でき、その巡回時刻は 設定 › 接続 の「メインBotの巡回」で変更します。
