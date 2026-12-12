# GAIA の構造と改修計画（v0.4）

この文書は、v0.2 の main を調べた結果（Phase 1：現状監査）と、v0.3 で入れた共通データモデルの設計をまとめたものです。
README やこれまでの設計書に書かれていた機能と、実際に動く機能を区別して書いています。

## 1. 調べた時点（v0.2.0、問題 677問）の構造

### 動いている機能

| 機能 | 画面（ハッシュ） | 実装 | データ |
|---|---|---|---|
| 今日の学習・演習・復習・自信度・定着度 | `#today` `#practice` `#map` | `js/app.js`・`scheduler.js`・`mastery.js` | `data/index.json`・`f-<単元>.json` |
| 自動採点（語句・数値・有効数字・選択・並べ替え）／選択式／自己採点 | 演習中 | `js/answer.js`・`parser.js` | `content/choices.json` |
| 概念の一覧・概念のページ・習熟 | `#concepts` `#concept=ID` | `app.js`・`catalog.js`（`conceptIndex`）・`mastery.js` | `content/concepts.json`（61） |
| 法則のページ（条件・根拠・導出） | `#law=ID` | `app.js` | `content/laws.json`（27） |
| 誤概念 | 概念ページの「よくある誤解」と、解答後（問題に `misconceptions` があるとき） | `app.js` | `content/misconceptions.json`（24） |
| 探究：識別（岩石・化石・天気図・地形図） | `#lab=identify` | `js/lab/identify.js`・`lab/model/maps.js`・`specimens.js` | `content/geo/identify.json` |
| 探究：地層（地史の再生・新旧の判定・柱状図の対比） | `#lab=strata` | `js/lab/strata.js`・`lab/model/strata.js` | 乱数で生成（7つの型） |
| 探究：地球現象（地震波・断熱変化・ホットスポット・アイソスタシー・放射年代） | `#lab=phenomena/…` | `js/lab/phenomena.js` | 画面の中の定数 |
| 探究：天体（天球・惑星・月・ケプラー・HR図） | `#lab=sky/…` | `js/lab/sky.js`・`lab/model/charts.js` | `content/geo/sky.json` |
| 探究：用語のつながり（636語・関係 709本・9種類） | `#lab=terms/…` | `js/lab/terms.js` | `content/geo/terms.json` |
| 問題の検索（問題文・テーマ・タグ・概念名） | `#search=…` | `catalog.js`（`searchProblems`） | `data/search.json` |
| 記録の保全・同期・オフライン | — | `store.js`・`sync.js`・`sw.js` | localStorage・Supabase（`gaia_state`） |

配信：GitHub Pages（main をそのまま配信。`pages build and deployment`）と、設定すれば Cloudflare Pages（`ci.yml`、`dist/`）。
検査：`node tests/run.mjs`（スキーマ・参照・図・採点・KaTeX・store・sync・mastery・推薦・e2e）。

### README と実際の差

- 「地図」は、天気図と地形図（等高線）の識別のこと。世界地図（プレート境界・震央・海流などのレイヤー）はない。
- タブの「定着度」の URL は `#map` で、地図の機能ではない（名前の衝突。URL は記録との互換のため変えない）。
- シミュレーションは動くが、使っているモデル・仮定・限界は画面に書かれていない。
- 計算は問題の中にだけあり、公式を動かして確かめる場所はない。

### 見つかった問題（つながりの欠け）

1. **知識が2つに分かれている**：概念（61、前提関係 `requires` だけ）と用語（636、9種類の関係）が別々で、互いに参照していない。概念のページから用語へも、用語から概念へも行けない。
2. **概念どうしの関係が「前提」だけ**：原因・結果、観測事実と解釈、比較、共通する原理などがない。
3. **機能をつなぐ ID がない**：概念 → シミュレーション・計算のつながりは、問題の `lab` を経由した間接的なものだけ。
4. **誤概念が問題に結びついていない**：677問のうち `misconceptions` を持つのは 32問。間違えても誤概念に誘導されないことが多い。誤解が生じる理由もない。
5. **検索は問題だけ**：用語・法則・探究は検索できない。
6. **`js/app.js` が 2218 行**：画面・採点後の処理・設定が1つのファイルにある（今回は新しい画面を別ファイルにし、既存部分は動かさない）。

## 2. v0.3 の設計：共通 ID とデータモデル

### 共通 ID（すべて既存の ID をそのまま使う）

| 種類 | ID の形 | 例 | 定義の場所 |
|---|---|---|---|
| 概念 | 英小文字 | `isostasy` | `content/concepts.json` |
| 用語 | 英小文字 | `foehn` | `content/geo/terms.json` |
| 法則 | 英小文字 | `isostasy-airy` | `content/laws.json` |
| 誤概念 | `MC-…` | `MC-CORE-SOLID` | `content/misconceptions.json` |
| 探究（シミュレーション・図鑑） | `<ページ>/<キー>` | `phenomena/isostasy` | `content/labs.json`（新規） |
| 計算モデル | 英小文字 | `airy-root` | `content/calcs.json`（新規）＋ `js/calc/engine.js` |
| 問題 | `ABC-DEF-001` | `SOL-SHP-017` | `content/problems/…` |

### つながりは「概念」に集める

同じ情報を機能ごとに持たないよう、つながりは概念の側に1回だけ書く。

```jsonc
// content/concepts.json の1件
{
  "id": "isostasy", "name": "アイソスタシー", "field": "SOL",
  "summary": "…（1〜2文の説明）",
  "aka": ["地殻均衡"],
  "requires": ["earth-interior"],          // 前提知識（既存）
  "laws": ["isostasy-airy"],               // 既存
  "rels": [{ "to": "gravity-earth", "type": "evidence", "note": "…" }],
  "terms": ["isostasy", "crustal-root"],   // 用語 ID
  "labs": ["phenomena/isostasy"],          // 探究の ID
  "calcs": ["airy-root"]                   // 計算モデルの ID
}
```

関係の種類（`rels[].type`）：`broader`（上位概念）・`part`（構成要素）・`cause`（原因 → 結果）・`spatial`（空間的な位置関係）・`temporal`（時間的な前後）・`evidence`（観測事実 → 理論的解釈）・`math`（数学的関係）・`contrast`（比較・対照）・`principle`（共通する原理）・`application`（発展・応用）。
「前提知識」は既存の `requires`、「下位概念」は `broader` の逆向きとして画面で作る（二重に書かない）。

- 法則・誤概念・問題からも概念を指す（既存）。画面では逆向きの索引を作って、概念から法則・誤概念・問題に行けるようにする。
- 探究（`labs.json`）は、そのページの操作方法・使うモデル・前提・限界と、関係する概念を持つ。
- 計算モデル（`calcs.json`）は、公式・意味・背景・適用条件・単位・計算例と、関係する概念・法則を持つ。計算そのものは `js/calc/engine.js`（画面に依存しない）。
- 誤概念には、誤解が生じる理由（`why`）・用語・探究への参照を足す。

### 検証（`tools/validate_content.py`）

存在しない概念・用語・法則・探究・計算・問題への参照、重複 ID、関係の種類の誤り、自分自身への関係、同じ関係の重複、孤立した概念（関係も前提もない）を、ビルドの失敗として検出する。

## 3. 優先順位（個人開発で保てる範囲）

1. 共通データモデルと参照の検証（上の設計）
2. 知識の地図（全体像 → 局所の展開、関係の種類で絞り込み、習熟の状態）
3. 横断検索と、誤答後の誤概念・探究・計算への誘導
4. 計算ワークベンチ（計算エンジンを分けて独立にテスト）
5. 既存シミュレーションにモデル・前提・限界を明記
6. （次の段階）世界地図のレイヤー、観測データのワークベンチ、地質断面の編集、能力別の理解度

世界地図は、出典とライセンスのはっきりした実測データ（プレート境界・震央など）を入れる必要があり、データの用意と容量の検討が先になるため、今回は入れていない。

## 4. v0.3 で実装したこと

| 機能 | 画面 | 実装 | 検査 |
|---|---|---|---|
| 共通データモデル（概念の要約・別名・関係10種類・用語・探究・計算、誤概念の理由・用語・探究・計算、探究の登録、計算モデル） | — | `content/concepts.json`・`misconceptions.json`・`labs.json`・`calcs.json`、スキーマ `tools/schema/` | `check_schema.py`・`validate_content.py`（`check_links`）・`tests/validate_links.test.py` |
| 知識の地図：全体像（4分野の小さな地図、前提の深さの段、習熟の色）と、1つの概念のまわり（上流・下流・横の図、関係の種類で絞り込み、上位・下位、たどった道、関係の説明の一覧） | `#atlas`・`#atlas=ID` | `js/knowledge/graph.js`（計算）・`js/knowledge/atlas.js`（表示） | `tests/graph.test.mjs`・e2e |
| 概念ページのつながり（要約・地図へ・確かめる探究と計算・用語・誤解の理由） | `#concept=ID` | `app.js`（`atlas.js` の `linksHTML`・`miscHTML` を共用） | e2e |
| 横断検索（概念・用語・法則・探究・計算・誤概念・問題。別名・旧称・ひらがな） | `#search=…` | `graph.js` の `searchAll` | `graph.test`・e2e |
| 誤答のあとの案内（よくある誤解・探究・計算・知識の地図） | 解答後 | `app.js` の `reviewGuideHTML` | e2e |
| 計算ワークベンチ（19 モデル） | `#calc`・`#calc=ID` | `js/calc/engine.js`（計算）・`js/calc/view.js`（表示） | `tests/calc.test.mjs`（教科書の値と、別の方法で求めた値の両方）・e2e |
| シミュレーションのモデル・前提・限界と、関係する概念・計算 | 各探究ページ | `labs.json`・`app.js` の `labInfoHTML` | e2e |
| 用語 → 概念 | `#lab=terms/ID` | `app.js` の `termConceptsHTML` | e2e |

既存の学習記録・同期・オフラインは変えていない（新しい表示の設定は、既存の `labPrefs` に `atlasOff`・`atlasHist` として入る）。問題データは変えていない。

## 5. 実装していないこと（次の段階）

- **世界地図・地球儀のレイヤー**（プレート境界・震央・火山・海流・気候など）：実測データの出典・ライセンス・取得日・座標系の管理と、スマートフォンでの容量の検討が先。今ある「地図」は天気図・地形図の模式図だけ。
- **観測データ解析ワークベンチ**（走時曲線・地震計記録・気象・海洋・恒星のスペクトル・光度曲線などの読み込み、回帰、ダウンロード）：出典のはっきりした実データの用意が必要。
- **地質断面の自由な編集**：今の「地史の再生」は7つの型を乱数で変えたもの。利用者がイベントを足す・並べ替える機能は、整合性（累重・貫入・不整合・断層）の判定をモデル側に作ってから。
- **天体シミュレーターの拡張**：経度・日付・時刻からの天体位置（暦の計算）、月の出没時刻、日食・月食の条件、逆行のループ。
- **能力別の理解度**（用語を説明できる・図を読める・計算できる・予測できる・応用できる）：問題に「どの能力を問うか」の印がないため、問題データの側の準備が必要（今回は問題データを変えない方針）。
- **`js/app.js` の分割**：新しい画面は別ファイルにしたが、既存の画面（今日・演習・設定）は 2200 行の `app.js` に残っている。

## 6. 今後の優先順位

1. 概念どうしの関係の見直しと追加（いまは 90 本。分野をまたぐ関係を増やす）、誤概念を問題の `misconceptions` に結びつける（677問中 32問だけ）
2. 能力別の理解度：問題に「問う能力」の印を足す（問題データ側の作業）→ 習熟の判定に使う
3. 天体シミュレーターの日付・時刻・経度（計算エンジンを分けてテストしてから画面へ）
4. 観測データのワークベンチ（まず走時曲線と気象データ。出典つき）
5. 世界地図のレイヤー（まずプレート境界と震央。軽い形式・出典つき）
6. `app.js` の段階的な分割（今日・演習・設定を別ファイルへ）

## 7. v0.4 で実装したこと（問題・知識の地図・誤概念・能力の統合）

v0.4 の前の監査は [audit-v0.3.0.md](audit-v0.3.0.md)。

| 機能 | 実装 | データ | 検査 |
|---|---|---|---|
| 問題と知識の対応（状態つき）、主概念と「本文に出てくるだけ」の区別 | `tools/estimate_links.py`（自動推定・人の確認を残して作り直す） | `content/problem_links.json`・スキーマ | `tests/links.test.py`・`estimate_links.py --check`・`validate_content.py` |
| AI の確認候補（主概念・関連・前提・発展、能力・誤概念、削除候補） | `tools/ai_link_review.py`（人の判断を上書きしない） | `content/link_review/ai-*.json` → `problem_links.json` | `tests/ai_review.test.py`・`ai_link_review.py --check` |
| 確定した概念（習得度）と AI の提案（未確認）の分離、AI の評価 | `build_data.py` の `concepts_of`・`proposal_of`、`tools/ai_review_eval.py` | data/ の `c`・`cc` | `tests/ai_review.test.py`・e2e |
| 管理者の確認（確認・修正・弱い・主概念にする・足す）と反映 | `js/review/view.js`（`#review`、端末の `gaia.review.v1`）・`tools/apply_review.py` | — | `links.test.py`（反映 → 作り直しで人の判断が残る）・e2e |
| 誤概念データベース（12 分野・52、理由・修正の説明・法則・関連問題） | — | `content/misconceptions.json` | スキーマ・`validate_content.py`・`links.test.py` |
| 選択肢 → 誤概念（断定しない）、学習記録に `mc` | `app.js` の `wrongPicksOf`・`pickedMisconceptions`・`guideHTML` | `problem_links.json` の `distractors` | `validate_content.py`（選択肢が問題にあり、正解でない）・e2e |
| 能力ごとの理解（データ不足・暫定・不確かさの幅） | `js/ability.js`・`app.js` の `abilityHTML`（定着度） | `content/abilities.json`、`data/index.json` の `ab` | `tests/ability.test.mjs`・e2e |
| 解答後の案内（正解：次に進む、不正解：見直すとよいこと） | `app.js` の `guideHTML`・`advancedProblem`・`remedyProblem` | `data/f-*.json` の `lk`・`dm` | e2e |
| 有効数字の曖昧さ・桁数の指定・適用範囲の注意 | `js/calc/engine.js`（`sigInfo`・`LIMITS`・`run`）・`js/calc/view.js` | `calcs.json` の `sig` | `tests/calc.test.mjs`・e2e。監査は [calc-audit.md](calc-audit.md) |

学習記録の形は変えていない（解答の記録に任意の `mc` が増えるだけ。同期・バックアップ・移行はそのまま）。確認画面の結果は学習記録とは別のキーに保存し、同期しない。

## 8. v0.4 でも実装していないこと

- **人間による確認**：対応 5000 件以上はすべて自動推定のまま（人間確認済み 0）。確認の仕組みはあるが、確認の作業はこれから。
- **選択肢以外の誤答の分析**：入力した数値・語句の誤り方から誤概念を推定すること（例：震央距離と震源距離の取り違えを数値から見分ける）。`problem.json` の `answer.parts[].wrong` の欄はあるが、問題データを変えない方針のため使っていない。
- **能力の推定の改善**：言葉の手がかりによる推定のため、グラフの読解（11 問）などが少なく出ている可能性がある。図の種類（`*.fig.json`）からの推定は未実装。
- 世界地図・観測データ・地質断面の編集・暦の計算（§5 のまま）。
