// 解説の表示の組み立て（DOM を使わない純粋な関数）。
// v0.6.0：Lemma（kurowasan3/lemma）の js/solution.js（v0.70.18〜22）を取り込んだ。縦に読む解説（長い等式は1行1段・分数は大きく・場合分けは見出し）、
// 答の枠には答えだけ。GAIA の単位（km・℃・hPa・億年など）を枠に残す単位に足した
export const FILE_VERSION = '0.6.0';

// 解説を読みやすく：文の終わりで改行し、∫・Σ・lim を大きく表示する
export function bigOps(html) {
  return html.replace(/\$([^$]+)\$/g, (m, body) => /\\(int|iint|sum|prod|lim)\b/.test(body) && !/\\displaystyle/.test(body) ? `$\\displaystyle ${body}$` : m);
}
export function formatSolution(html) {
  if (!html) return '';
  html = verticalize(caseLists(html));
  const keep = [];
  // 数式とタグを退避してから、文末の「．」「。」の後で改行
  let t = html.replace(/\$[^$]*\$|\\\[[\s\S]*?\\\]|<[^>]+>/g, (m) => { keep.push(m); return `\u0000${keep.length - 1}\u0000`; });
  t = t.replace(/([．。])(?=\s*[^\s<\u0000)）」』．。,，、]|\s*\u0000\d+\u0000\s*[^<\s])/g, '$1<br>');
  t = clauseWrap(t, keep);
  t = t.replace(/\u0000(\d+)\u0000/g, (_, k) => keep[+k]);
  // 数式の直後の句読点だけが次の行に送られないようにする
  t = t.replace(/\$([^$]+)\$([．。，、])/g, (m, body, p) => `$${body}\\text{${p}}$`);
  t = t.replace(/(<br>\s*){2,}/g, '<br>').replace(/<br>\s*(<\/?(div|ol|ul|li|table)\b)/g, '$1').replace(/<br>\s*$/, '');
  t = caseHeads(t);
  return bigFrac(bigOps(t));
}

// ---- 縦に読む解説（v0.71）：計算は別行立てで「=」をそろえて1行1段，分数は本文の中でも大きく，場合分けは見出しを1行に
// 文中の分数を表示用の大きさに（指数・添字の中は KaTeX が自動で小さくする）
export function bigFrac(html) {
  return html.replace(/\$([^$]+)\$/g, (m, body) => /\\frac(?![a-zA-Z])/.test(body) && !/\\displaystyle/.test(body) ? `$\\displaystyle ${body}$` : m);
}
const NO_SPLIT = /&|\\\\|\\(begin|end|q?quad|iff|implies|Longrightarrow|Longleftrightarrow|therefore|because|cdots\s*=|ldots)\b|\\text\s*\{[^}]*[\u3040-\u30ff\u4e00-\u9fff]/;
function topLevelComma(tex) {
  let d = 0;
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i];
    if (c === '\\') { i++; continue; }
    if ('{(['.includes(c)) d++; else if ('})]'.includes(c)) d--;
    else if (c === ',' && d === 0) return true;
  }
  return false;
}
// 「A=B=C=…」の連なりを，左辺を1回だけ書いて「=」でそろえた行に分ける。分けないときは null
function alignChain(body, minLen) {
  if (NO_SPLIT.test(body) || topLevelComma(body)) return null;
  const parts = topLevelEq(body).map(x => x.trim());
  if (parts.length < 3 || parts.some(x => !x) || body.length < minLen) return null;
  return `\\begin{aligned}${parts[0]} &= ${parts[1]}${parts.slice(2).map(x => ` \\\\ &= ${x}`).join('')}\\end{aligned}`;
}
// 表の中は変えない。文中の長い式・連なった等式は別行立てにする
// GAIA：式のすぐ後ろの単位（km/s・℃・億年など）は、式を別行立てにするとき式の中に入れる（単位だけが次の行に残らないように。v0.6.0）
const UNIT_AFTER = '(\\s*(?:[A-Za-zμ°℃%％/²³]+|時間|億年前?|万年前?|年前?|光年|倍|日|等級?|分|秒)(?=\\s*(?:[．。，、]|<br|$)))?';
const VERT_RE = new RegExp('<table\\b[\\s\\S]*?<\\/table>|\\$\\$[\\s\\S]*?\\$\\$|\\$([^$]+)\\$' + UNIT_AFTER + '\\s*([．。，、]?)|\\\\\\[([\\s\\S]*?)\\\\\\]([．。，、]?)', 'g');
function verticalize(html) {
  return html.replace(VERT_RE, (m, ib, iu, ip, db, dp) => {
    if (ib === undefined && db === undefined) return m;
    const inline = ib !== undefined, body = (inline ? ib : db).trim(), punct = inline ? ip : dp;
    // \textbf{50 mW/m$^2$} のように $ が入れ子になっている式は、区切りを正しく読めないので変えない（GAIA v0.6.0）
    const depth = (body.match(/(?<!\\)\{/g) || []).length - (body.match(/(?<!\\)\}/g) || []).length;
    if (depth !== 0) return m;
    const unit = inline && iu ? `\\ \\text{${iu.trim()}}` : '';
    const tail = unit + (punct ? `\\text{${punct}}` : '');
    const chain = alignChain(body, inline ? 24 : 40);
    if (chain) return `\\[${chain.replace(/\\end\{aligned\}$/, `${tail}\\end{aligned}`)}\\]`;
    if (inline && !NO_SPLIT.test(body) && !topLevelComma(body) && topLevelEq(body).length === 2 && body.length >= 60) return `\\[${body}${tail}\\]`;
    return m;
  });
}
// 長い1行を，読点（括弧の外）のところで折り返す。1行はおよそ 20〜40 字
function clauseWrap(t, keep) {
  const vis = (s) => s.replace(/\u0000(\d+)\u0000/g, (_, k) => /^</.test(keep[+k]) ? '' : 'x'.repeat(Math.ceil(keep[+k].length / 3))).length;
  return t.split('<br>').map(line => {
    if (vis(line) <= 40) return line;
    let out = '', cur = '', depth = 0;
    const toks = line.split(/(\u0000\d+\u0000)/);
    for (const tk of toks) {
      if (/^\u0000\d+\u0000$/.test(tk)) {
        const raw = keep[+tk.slice(1, -1)];
        if (/^\\\[/.test(raw) || /^<(br|div|ol|ul|li|table|\/div|\/ol|\/ul|\/li|\/table)\b/.test(raw)) { out += cur + tk; cur = ''; continue; }
        cur += tk; continue;
      }
      for (const ch of tk) {
        cur += ch;
        if ('（('.includes(ch)) depth++; else if ('）)'.includes(ch)) depth = Math.max(0, depth - 1);
        else if ((ch === '，' || ch === '、') && depth === 0 && vis(cur) >= 18) { out += cur + '<br>'; cur = ''; }
      }
    }
    out += cur;
    // 最後の行が短すぎるときは前の行につなぐ
    return out.replace(/<br>([^<]*)$/, (all, last) => vis(last) < 10 ? last : all);
  }).join('<br>');
}
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
const CASE_COND = /のとき|とき[，、]|の場合|場合[，、]|ならば/;
const plainText = (h) => h.replace(/\$[^$]*\$|\\\[[\s\S]*?\\\]/g, 'x').replace(/<[^>]+>/g, '');
// 場合分けの箇条書き（itemize）を (i)(ii)… の見出しに
function caseLists(html) {
  return html.replace(/<ul>((?:(?!<\/?ul\b)[\s\S])*?)<\/ul>/g, (m, inner) => {
    const items = inner.split(/<li\b[^>]*>/).slice(1).map(x => x.replace(/<\/li>\s*$/, '').trim());
    if (items.length < 2 || items.length > ROMAN.length) return m;
    const caseLike = items.filter(x => CASE_COND.test(plainText(x).slice(0, 80)) || /^[^：．$<]{1,30}：/.test(plainText(x))).length;
    if (caseLike < Math.ceil(items.length * 0.6)) return m;
    return items.map((x, i) => `<div class="caseh">(${ROMAN[i]})</div>${x.replace(/^([^：．$<]{1,30})：\s*/, '$1<br>')}`).join('<br>') + '<br>';
  });
}
// 行頭の (i)(ii)…・[1][2]…・「・」で始まる場合分けの行を見出しに（2つ以上あるときだけ）
function caseHeads(t) {
  const re = /(^|<br>|<br class="p">|<\/div>)(\s*)(\((?:i|ii|iii|iv|v|vi|vii|viii|ix|x)\)|\[\d\]|・)\s*(?=([^]*?)(?:<br|$))/g;
  const hits = [...t.matchAll(re)].filter(m => CASE_COND.test(plainText(m[4].split(/[．。]/)[0])));
  if (hits.length < 2) return t;
  let dot = 0, out = '', last = 0;
  for (const m of hits) {
    const label = m[3] === '・' ? `(${ROMAN[Math.min(dot++, ROMAN.length - 1)]})` : m[3];
    out += t.slice(last, m.index) + m[1] + `<div class="caseh">${label}</div>`;
    last = m.index + m[0].length;
  }
  return out + t.slice(last);
}

// 「答」の枠に入れるのは答えだけにする。太字（\boldsymbol）の答えを含む1文を，途中の計算（枠の上にふつうの文として出す）と
// 答え（枠の中）に分ける。
//   ・太字の数式より前に数式があれば，そこまでは計算として枠の外へ。前が短い言葉だけ（「よって最大値は」など）なら枠に残す
//   ・太字と同じ数式の中に計算があるとき（$a+b=\frac12+\frac13=\boldsymbol{\frac56}$ など）は，その数式を（太字をはずして）枠の外に出し，
//     枠には「左辺＝答え」（左辺が短い名前のときだけ）か答えだけを入れる
const ANSWER_BOLD = /\\boldsymbol/;
const MATH_SEG = /\$[^$]*\$|\\\[[\s\S]*?\\\]/g;
function stripBold(tex) {
  let out = '', i = 0;
  while (i < tex.length) {
    const k = tex.indexOf('\\boldsymbol', i);
    if (k < 0) { out += tex.slice(i); break; }
    out += tex.slice(i, k); let j = k + 11;
    while (tex[j] === ' ') j++;
    if (tex[j] !== '{') { i = j; continue; }
    let d = 0, e = j;
    for (; e < tex.length; e++) { if (tex[e] === '{') d++; else if (tex[e] === '}' && --d === 0) break; }
    out += tex.slice(j + 1, e); i = e + 1;
  }
  return out;
}
// 数式の中の，入れ子の外にある「=」で分ける
function topLevelEq(tex) {
  const parts = []; let d = 0, last = 0;
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i];
    if (c === '{' || c === '(' || c === '[') d++;
    else if (c === '}' || c === ')' || c === ']') d--;
    else if (c === '=' && d === 0 && tex[i - 1] !== '\\') { parts.push(tex.slice(last, i)); last = i + 1; }
  }
  parts.push(tex.slice(last));
  return parts;
}
// 左辺が「名前」と言える短い式か（S，V(l)，P_n，f(0)+f(1)，\mathrm{MQ} など。分数・積分などの計算を含まない）
const simpleLHS = (t) => { const x = t.trim(); return !!x && x.length <= 24 && !/\\(d?frac|t?frac|int|sum|lim|cdot|times|log|sqrt|left|right|binom)\b/.test(x); };
// 入れ子の外の「\\」（別行立ての数式の改行）で行に分ける
function splitRows(tex) {
  const rows = []; let d = 0, last = 0;
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i];
    if (c === '{') d++; else if (c === '}') d--;
    else if (c === '\\' && tex[i + 1] === '\\' && d === 0) {
      rows.push(tex.slice(last, i)); i++;
      const m = tex.slice(i + 1).match(/^\s*\[[^\]]*\]/); if (m) i += m[0].length;
      last = i + 1;
    }
  }
  rows.push(tex.slice(last));
  return rows.map(r => r.trim()).filter(Boolean);
}
const tidyEnd = (t) => t.replace(/(\\text\{[．。，、]\}|\\quad|\\qquad|[.,．，;\s])+$/, '');
// 1つの式（行）から枠に入れる答えを取り出す。太字がなければ null（計算の行）。calc は「この行に計算が含まれる」
function answerPiece(row) {
  const k = row.indexOf('\\boldsymbol');
  if (k < 0) return { piece: null, calc: true };
  let calc = false, piece = row;
  const before = row.slice(0, k);
  if (before.trim()) {
    const eq = topLevelEq(before);                         // 末尾が「=」なら最後は空
    const lhs = eq.length >= 2 && !eq[eq.length - 1].trim() ? eq[0] : null;
    if (!(lhs !== null && eq.length === 2 && simpleLHS(lhs))) {   // 同じ式の中に計算がある
      calc = true;
      piece = (lhs !== null && simpleLHS(lhs) ? lhs.trim() + '=' : '') + row.slice(k);
    }
  }
  piece = tidyEnd(piece);
  // 太字の中が「A=（計算）=答え」のときは，最初の左辺と最後の値だけを枠に（a=b=1 のような短い連なり・並べた答えはそのまま）
  piece = piece.replace(/\\boldsymbol\s*\{([\s\S]*)\}$/, (all, inner) => {
    const eqs = topLevelEq(inner);
    if (eqs.length < 3 || /\\q?quad|\\text|[,;]/.test(inner) || eqs.slice(1, -1).every(x => /^[A-Za-z0-9_'{}\\ ]{1,8}$/.test(x.trim()))) return all;
    calc = true;
    return `\\boldsymbol{${eqs[0].trim()}=${eqs[eqs.length - 1].trim()}}`;
  });
  return { piece: balanceLR(tidyEnd(piece)), calc };
}
// 途中で切った式の \left・\right の数をそろえる（相手のないものは外す）
function balanceLR(t) {
  const L = (t.match(/\\left\b/g) || []).length, R = (t.match(/\\right\b/g) || []).length;
  if (R > L) { let n = R - L; t = t.replace(/\\right\s*(\\[{}|]|\\[a-z]+|[)\]|.])/g, (m) => n-- > 0 ? '' : m); }
  if (L > R) { let n = L - R; t = t.replace(/\\left\s*(\\[{}|]|\\[a-z]+|[(\[|.])/g, (m) => n-- > 0 ? '' : m); }
  return t;
}
// 答の枠には答えだけを入れる（v0.70.18）。行の中の太字の式の最初から最後までを枠にし，
// その前の「よって」「以上より」「最小値は」などの文は枠の前に，後ろの句読点は外す（「個」「通り」などの単位は枠に残す）。
const BOX_UNIT = /^(個|通り|本|枚|回|人|日|組|種類|桁|台|冊|匹|頭|点|か所|箇所|度|倍|秒|分|時間|cm|m|km|g|kg|mm|μm|nm|℃|K|%|％|hPa|Pa|年|年前|万年|万年前|億年|億年前|光年|パーセク|pc|天文単位|au|等|等級|倍|W\/m²|J|kJ|m\/s|km\/s|km\/h|g\/cm³|kg\/m³|mL|L)$/;   // GAIA の単位を足した（v0.6.0）
const BOX_UNIT_ANY = /(^|\s)(個|通り|本|枚|回|人|日|組|種類|桁|台|冊|匹|頭|点|か所|箇所|度|倍|秒|分|時間)(?=\s|$|，)/g;
const isBoldSeg = (m) => /\\boldsymbol/.test(m.replace(/\\boldsymbol\s*(\{\s*[A-Za-z]\s*\}|[A-Za-z](?![A-Za-z]))/g, ''));
const tagsBalanced = (h) => {
  const st = [];
  for (const m of h.matchAll(/<(\/?)([a-zA-Z]+)\b[^>]*?(\/?)>/g)) {
    const [, close, t0, self] = m; const t = t0.toLowerCase();
    if (self || /^(br|hr|img|wbr)$/.test(t)) continue;
    if (!close) st.push(t); else if (st.pop() !== t) return false;
  }
  return !st.length;
};
const boxText = (h) => h.replace(MATH_SEG, '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
const PUNCT = /^[\s．。，、.,:：;]*$/;
// 太字の式どうしの間の文が「そのとき」「よって」や「…は」のように新しい文を始めるなら，枠を分ける
const BOX_SPLIT = { test: (t) => { const u = t.replace(/^[\s，、,]+|[\s，、,]+$/g, ''); return u !== '' && !BOX_UNIT.test(u); } };
const trimEndPunct = (a) => a.replace(/(?:\\text\s*\{[．。，、]\}|\\[,;!]|\\q?quad|[．。，、.,]|\s)+(\$|\\\])((?:\s*<\/div>)?)$/, '$1$2');
// 返り値：枠の外の文（items の type 'text'）と枠（type 'box'）の並び。分けられないときは null
// 枠の中の式：「$90+80=\\boldsymbol{170}$」のように途中の計算が付いているときは，答えの部分（と簡単な左辺）だけにする
function slimBox(h) {
  return h.replace(/\$([^$]*)\$/g, (all, body) => {
    if (!/\\boldsymbol/.test(body) || /^\s*\\boldsymbol/.test(body)) return all;
    const k = body.indexOf('\\boldsymbol'), before = body.slice(0, k).trim();
    const lhs = before.match(/^([A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?(?:\^\{?[0-9]\}?)?|\\[a-zA-Z]+(?:_\{?[A-Za-z0-9]+\}?)?)\s*=$/);
    return `$${lhs ? lhs[1] + '=' : ''}${tidyEnd(body.slice(k))}$`;
  });
}
function cutBox(h) {
  const segs = [...h.matchAll(MATH_SEG)].filter(m => isBoldSeg(m[0]));
  if (!segs.length) return null;
  const span = (m) => {
    let s0 = m.index, e0 = m.index + m[0].length;
    const open = h.slice(0, s0).match(/<div class="dm">\s*$/), close = h.slice(e0).match(/^\s*<\/div>/);
    if (open) s0 -= open[0].length;
    if (close) e0 += close[0].length;
    return [s0, e0];
  };
  const groups = [];
  for (const m of segs) {
    const [s0, e0] = span(m);
    const g = groups[groups.length - 1];
    if (g && !BOX_SPLIT.test(boxText(h.slice(g[1], s0)).replace(/[\s，、,]+$/, ''))) g[1] = e0;
    else groups.push([s0, e0]);
  }
  const items = []; let at = 0;
  for (const [s0, e0] of groups) {
    items.push({ type: 'text', h: h.slice(at, s0) }, { type: 'box', h: h.slice(s0, e0) }); at = e0;
  }
  items.push({ type: 'text', h: h.slice(at) });
  if (!items.every(x => tagsBalanced(x.h))) return null;
  // 枠の中で開いた「（」は，すぐ後ろの「）」まで枠に入れる
  for (let i = 1; i + 1 < items.length; i += 2) {
    const t = boxText(items[i].h), open = (t.match(/（/g) || []).length - (t.match(/）/g) || []).length;
    const m = open > 0 && items[i + 1].h.match(/^\s*）/);
    if (m) { items[i].h += '）'; items[i + 1].h = items[i + 1].h.slice(m[0].length); }
  }
  for (let i = 0; i < items.length; i++) {
    const x = items[i];
    if (x.type === 'box') { x.h = trimEndPunct(x.h); continue; }
    const t = boxText(x.h);
    if (PUNCT.test(t)) {
      if (MATH_SEG.test(x.h)) { MATH_SEG.lastIndex = 0; x.h = x.h.replace(/^[\s．。，、.,]+|[\s．。，、.,]+$/g, ''); continue; }
      x.h = /<[^>]+>/.test(x.h) ? x.h.replace(/[．。，、.,]/g, '').trim() : ''; continue;
    }
    // 枠のすぐ後ろの単位（「個」「通り」など）は枠に入れる
    const u = t.replace(/[．。，、.,\s]+$/, '');
    // GAIA：単位が太字（<b>年前</b>）でも枠に入れる（v0.6.0）
    if (i > 0 && BOX_UNIT.test(u) && !/<|\$|\\\[/.test(x.h.replace(/<\/?(b|strong)>/g, ''))) { items[i - 1].h += ' ' + u; x.h = ''; continue; }
    x.h = x.h.replace(/^[\s．。，、.,]+/, i ? '' : '$&').replace(/\s+$/, '');
    // 枠の直前の「よって」「以上より」「答えは」は枠と重なるので外す（「よって最小値は」は「最小値は」に）
    if (i + 1 < items.length && !/<[^>]+>|\$|\\\[/.test(x.h.slice(Math.max(0, x.h.lastIndexOf('。'), x.h.lastIndexOf('．'))))) {
      x.h = x.h.replace(/(^|[．。]\s*)(?:(?:よって|以上より|以上から|したがって|ゆえに|これより|すなわち|ゆえ)[，、\s]*)+(?:答えは)?[，、\s]*$|(^|[．。]\s*)答えは[，、\s]*$/, '$1$2')
        .replace(/(^|[．。]\s*)(?:よって|以上より|以上から|したがって|ゆえに|これより)[，、\s]*(?=[^，、\s])/, '$1');
    }
  }
  return items.filter(x => x.h);
}
function splitAnswerLine(h) {
  if (/\\text\s*\{[^}]*\$/.test(h)) return { pre: '', ans: h };   // \text{$x$ …} のように数式が入れ子：分けずにこれまでどおり
  const segs = [...h.matchAll(MATH_SEG)];
  const pieces = []; let clean = true;
  for (const m of segs) {
    const display = m[0].startsWith('\\[');
    let body = display ? m[0].slice(2, -2) : m[0].slice(1, -1);
    if (!body.includes('\\boldsymbol')) { clean = false; continue; }   // 太字のない数式＝途中の計算
    if (display) {
      clean = false;                                       // 別行立ての数式は枠の外に残し，枠には答えだけを1行で
      body = body.replace(/\\(begin|end)\{(gathered|aligned|align\*?|gather\*?|split)\}/g, '');
      if (/\\begin\{/.test(body)) return { pre: '', ans: h };            // cases・array など：分けずにこれまでどおり
    }
    const rows = display ? splitRows(body) : [body];
    for (let row of rows) {
      row = row.replace(/&amp;|&(?!(?:lt|gt|amp|quot|#\d+);)/g, '').trim();
      const r = answerPiece(row);
      if (r.calc) clean = false;
      if (r.piece) pieces.push(r.piece);
    }
  }
  const text = h.replace(MATH_SEG, '').replace(/<[^>]+>/g, '').trim();
  if (text.length > 24) clean = false;                     // 長い説明の文も枠の外へ
  // 行の式がすべて太字の行内の式なら，文は cutBox で枠の外に出せるので行ごと渡す（v0.70.18）
  const allBold = segs.some(m => m[0].includes('\\boldsymbol')) && segs.every(m => !m[0].startsWith('\\[') &&
    (m[0].includes('\\boldsymbol') || (m[0].length <= 14 && !/[=<>]|\\le|\\ge|&lt;|&gt;/.test(m[0]))));   // 太字でない式は「$z$ の最小値」のような名前だけ
  if (clean || allBold || !pieces.length) return { pre: '', ans: h };
  return { pre: h.replace(MATH_SEG, (m) => m.includes('\\boldsymbol') ? stripBold(m) : m), ans: pieces.map(x => `$${x}$`).join('，') };
}

// 解説を小問ごとの枠に分ける（見出しバー・別解の枠・点線の区切り・答の枠）。
// 区切るのは入れ子の外の改行だけで、数式とタグの中では区切らない。
const SUBQ_HEAD = /^(?:<b>\s*\((\d+)\)\s*<\/b>|\((\d+)\)|<b>\s*\((\d+)\)|（(\d+)）)\s*/;
const SUBQ = /^\s*(?:<b>\s*)?[(（]\d+[)）]/;
export function solutionSections(html) {
  if (!html) return '';
  const lines = []; let cur = '', depth = 0, sep = null;
  // 太字・斜体などの中で改行しているとき（<b>…<br>…</b>）は，行の終わりでいったん閉じ，次の行の頭で開き直す（行ごとにタグの開閉をそろえる）
  const inline = [];
  const re = /\$[^$]*\$|\\\[[\s\S]*?\\\]|<br\b[^>]*>|<\/?([a-zA-Z]+)\b[^>]*>|[^$<\\]+|[\s\S]/g;
  for (const m of html.matchAll(re)) {
    const tok = m[0];
    if (/^<br\b/i.test(tok) && depth === 0) {
      lines.push({ sep, html: cur + inline.map(x => `</${x.tag}>`).reverse().join('') });
      cur = inline.map(x => x.open).join(''); sep = /class="p"/.test(tok) ? 'p' : 'br'; continue;
    }
    const tag = m[1] && m[1].toLowerCase();
    if (tag && /^(div|ol|ul|li|table|tr|td|span|details|p)$/.test(tag) && !tok.endsWith('/>')) {
      depth += tok[1] === '/' ? -1 : 1;
      // 別行立ての数式などの枠（<div>…</div>）の直後に小問の番号が続くときは，そこで行を分ける（番号を行の頭にして見出しにする）
      if (tok[1] === '/' && depth === 0 && /^(div|ol|ul|table)$/.test(tag) && SUBQ.test(html.slice(m.index + tok.length))) {
        cur += tok;
        lines.push({ sep, html: cur + inline.map(x => `</${x.tag}>`).reverse().join('') });
        cur = inline.map(x => x.open).join(''); sep = 'br'; continue;
      }
    }
    else if (tag && depth === 0 && /^(b|strong|em|i|u)$/.test(tag)) {
      if (tok[1] !== '/') inline.push({ tag, open: tok });
      else { const k = inline.map(x => x.tag).lastIndexOf(tag); if (k >= 0) inline.splice(k, 1); }
    }
    cur += tok;
  }
  lines.push({ sep, html: cur });
  const secs = []; let sec = null, next = 1;
  for (const ln of lines) {
    const t = ln.html.replace(/^\s+/, '');
    // 小問の見出しは次の番号の (n) だけ（まとめの「(1)：…」などで区切らない）
    // 番号の形：(1)・<b>(1)</b>・<b>(1) …（太字は残す）・（1）
    let num = t.match(SUBQ_HEAD), keepB = false;
    if (num) { keepB = !!num[3]; num = { 0: num[0], 1: num[1] || num[2] || num[3] || num[4] }; }
    if (num && +num[1] !== next) num = null;
    const alt = t.match(/^<b>\s*(別解[^<]*)<\/b>\s*[：:．.]?\s*/) || t.match(/^（(別解\d*)[：:]\s*/);
    if (num || alt || !sec) {
      if (num) next++;
      const back = sec && sec.kind !== 'bekkai' ? sec : null;
      sec = { head: num ? `(${num[1]})` : alt ? alt[1].trim() : '', kind: alt ? 'bekkai' : '', paren: !!(alt && t.startsWith('（')), lines: [] };
      secs.push(sec);
      if (num || alt) { ln.html = (num && keepB ? '<b>' : '') + t.slice((num || alt)[0].length); ln.sep = null; }
    }
    if (ln.html.trim()) sec.lines.push(ln);
    // 「（別解：…）」は閉じ括弧で枠を終え、続きは元の小問に戻す
    if (sec.paren && /）\s*$/.test(ln.html)) {
      ln.html = ln.html.replace(/）\s*$/, '');
      sec.paren = false;
      const prev = secs.slice(0, -1).reverse().find(x => x.kind !== 'bekkai');
      sec = { head: '', kind: 'cont', lines: [], ofHead: prev ? prev.head : '' };
      secs.push(sec);
    }
  }
  const lineHTML = (h) => {
    // 「<b>答：…</b>」のように太字が答えまで続くときは，「答：」だけを外して太字は残す（タグの開閉をそろえる）
    const a = h.replace(/^\s*(<b>)?答[：:](<\/b>)?\s*/, (all, ob, cb) => ob && !cb ? '<b>' : '');
    const box = (x) => `<div class="ansrow"><span class="al">答</span><span class="aa">${slimBox(x)}</span></div>`;
    const boxes = (x) => { const it = cutBox(x); return it ? it.map(y => y.type === 'box' ? box(y.h) : y.h).join('') : box(x); };
    if (a !== h) return boxes(a);
    // 太字はふつう答えの印。ただし \boldsymbol u・\boldsymbol{v} のような1文字はベクトルの記号なので，それだけの文は答えにしない
    if (!/\\boldsymbol/.test(h) || !ANSWER_BOLD.test(h.replace(/\\boldsymbol\s*(\{\s*[A-Za-z]\s*\}|[A-Za-z](?![A-Za-z]))/g, ''))) return h;
    const { pre, ans } = splitAnswerLine(h);
    if (pre) return `${pre}${box(ans)}`;
    return boxes(ans);
  };
  return secs.filter(x => x.lines.length || (x.head && x.kind !== 'cont')).map(x => {
    let body = '';
    x.lines.forEach((ln, i) => {
      const h = lineHTML(ln.html), box = h.startsWith('<div class="ansrow">');
      if (i) body += ln.sep === 'p' ? '<hr class="sdash">' : box || body.endsWith('</div>') ? '' : '<br>';
      body += h;
    });
    return `<section class="solsec${x.kind ? ' ' + x.kind : ''}${x.head ? '' : ' nohead'}"${x.kind === 'bekkai' ? ' aria-label="別解"' : ''}>${x.head ? `<div class="sh">${x.head}</div>` : ''}<div class="sb">${body}</div></section>`;
  }).join('');
}
