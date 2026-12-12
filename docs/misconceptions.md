# 誤概念データの仕様（v0.4）

ファイル：`content/misconceptions.json`（スキーマ `tools/schema/misconceptions.schema.json`、`gaia.misconceptions/1`）。誤概念 52（12 分野）。

## 1件の形

| 項目 | 必須 | 内容 |
|---|---|---|
| `id` | ○ | `MC-` で始まる一意の ID（変えない） |
| `area` | ○ | 分野（下の 12 種類） |
| `wrong` | ○ | 誤った理解（学習者が言いそうな言い方で） |
| `right` | ○ | 正しい理解（1〜2 文） |
| `why` | ○ | 誤解が生じる理由（日常の経験・言葉・似た概念との混同など） |
| `correction` | ○ | 理解を修正するための説明（根拠となる観測・式・考え方。解答後に「正しく考えるには」として出る） |
| `concepts` | ○ | 関連する概念 ID |
| `laws` | ○ | 関連する法則 ID（無ければ `[]`） |
| `terms` | ○ | 関連する用語 ID |
| `labs`・`calcs` |  | 確かめるのに使う探究・計算の ID |
| `remedy` | ○ | 補強問題の問題 ID（その誤解を確かめられる問題。人が選んだもの） |

**関連問題**は `content/problem_links.json` の各問題の `misconceptions` から作る（ビルドで `data/knowledge.json` の `mcProblems` に入る）。補強問題に挙げた問題、選択肢がその誤解に結びついている問題、problem.json に書かれた問題がつながる。

分野（`area`）：`earth-structure` 地球の構造・`plate-tectonics` プレートテクトニクス・`earthquake` 地震・`volcano` 火山・`rocks-minerals` 岩石・鉱物・`strata-structure` 地層・地質構造・`history-fossils` 地史・化石・`weather` 気象・`ocean` 海洋・`astronomy` 天文・`solar-system` 太陽系・`cosmology` 宇宙論。

## 選択肢と誤概念

問題の「選ぶ」欄の誤答の選択肢を、誤概念に結びつける（`content/problem_links.json` の問題ごとの `distractors`）。problem.json は書きかえない。

```json
{"option": "マグニチュードが大きい地震では、どこでも震度が大きい", "mc": "MC-MAG-INTENSITY", "certainty": "likely", "st": "auto", "by": "authored"}
```

- `option`：選択肢の文字列（問題の選択肢に含まれる文字列。検証で、その問題の選択肢にあること・正解でないことを確かめる）。
- `certainty`：`likely`（選択肢そのものがその誤解を表している）／`possible`（その誤解からも選びうるが、ほかの理由も考えられる）。
- 画面では、どちらでも**原因を断定しない**。likely は「次の誤解から選ばれることが多いものです（原因がこれとは限りません）」、possible は「次の誤解から選んだ可能性があります（ほかの理由も考えられます）」と出す。
- 選択肢から原因を1つに決められないものには対応を付けない（v0.4 で付けたのは 37）。
- 選んだ選択肢に結びついた誤概念は、学習記録の1回分に `mc: [ID]` として残す（同期される記録の形はそのまま。項目が1つ増えるだけ）。

## 状態

対応の状態（`st`）は `docs/problem-links-status.md` と同じ5種類。v0.4 の時点で、選択肢の対応はすべて AI が提案したもの（`auto`）で、人は確かめていない。管理者の確認画面（`#review`）で確かめられる。

## 追加するとき

1. `content/misconceptions.json` に足す（ID は `MC-` ＋英大文字）。`why` と `correction` は、なぜ誤解し、どう直すかを具体的に。
2. 補強問題（`remedy`）は、その誤解をはっきり確かめられる既存の問題を選ぶ。
3. 選択肢と結びつけるときは、`content/problem_links.json` の該当問題の `distractors` に足す。
4. `python3 tools/estimate_links.py`（関連問題を作り直す）→ `node tests/run.mjs`。
