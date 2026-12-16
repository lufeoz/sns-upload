// 학교·교육청·대학 공고가 AI·기획·디자인 내용을 담고 있는지 본문과 첨부파일(PDF·HWP·HWPX)까지 읽어서 판정해요.
// 결과는 공고 항목에 fit(찾은 낱말 배열, 없으면 [])과 fitAt(확인한 날)으로 저장되고, 일 탭은 fit 이 있는 학교·대학 공고만 보여줘요.
// 단독 실행: node scripts/fit-check.mjs [data.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const UA = 'sns-upload-opportunity-bot/1.0 (+https://github.com/lufeoz/sns-upload)';
// "운영상"처럼 낱말 안에 들어간 '영상'은 빼고, 학과·과목 이름에 흔한 표현을 잡아요.
export const REL = /(?<![A-Za-z])AI(?![A-Za-z])|인공지능|생성형|챗\s?GPT|ChatGPT|프롬프트|디지털\s?(?:리터러시|교육|콘텐츠|미디어|드로잉|디자인|아트)|디자인|그래픽|캔바|Canva|포토샵|일러스트레이터|(?<![운반])영상\s?(?:편집|제작|콘텐츠|디자인|미디어|촬영)|미디어\s?(?:아트|디자인|콘텐츠|교육|리터러시|커뮤니케이션)|콘텐츠\s?(?:기획|제작|디자인)|(?:교육|서비스|상품|프로그램)\s?기획|UX|UI\s?디자인|메타버스|3D\s?(?:모델링|프린팅|프린터)|웹툰|애니메이션|모션\s?그래픽/gi;
const MED = /(초빙의|임상|의료원|병원|전임의|의과대학|의학|간호|원장 초빙|혈액)/;
export const isSchoolJob = x => /학교|초등|중학교|고등학교|유치원|교원|방과후학교/.test(`${x.o || ''} ${x.t || ''}`);
export const needsFit = x => x.uni || isSchoolJob(x);

export function relWords(text = '') {
  const out = [];
  for (const m of String(text).matchAll(REL)) {
    const w = m[0].replace(/\s+/g, ' ').trim();
    const k = /^ai$/i.test(w) ? 'AI' : w;
    if (!out.includes(k)) out.push(k);
    if (out.length >= 4) break;
  }
  return out;
}

function decode(s = '') { return s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))); }
function htmlText(html = '') { return decode(String(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>|<header[\s\S]*?<\/header>|<footer[\s\S]*?<\/footer>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(); }
// 같은 사이트에 너무 자주 묻지 않도록 사이트별 간격을 둬요 (진학프로는 빠르게 물으면 429를 돌려줘요).
const lastHit = new Map();
const GAP = host => /jinhakpro\.com$/.test(host) ? 4000 : 700;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function polite(url) {
  const host = new URL(url).hostname, wait = (lastHit.get(host) || 0) + GAP(host) - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
}
async function fetchBuf(url, max = 8e6, retry = true) {
  await polite(url);
  const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(25000), redirect: 'follow' });
  if (r.status === 429 && retry) { await sleep(Math.min(Number(r.headers.get('retry-after')) || 60, 120) * 1000); return fetchBuf(url, max, false); }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > max) throw new Error('too large');
  return { buf: b, type: r.headers.get('content-type') || '', disp: r.headers.get('content-disposition') || '' };
}
async function fetchText(url) { const { buf } = await fetchBuf(url, 5e6); return buf.toString('utf8'); }

// ── 첨부파일 글자 읽기 ──
function cfbStreams(buf) {
  if (buf.readUInt32LE(0) !== 0xE011CFD0) return null;
  const ss = 1 << buf.readUInt16LE(30), mss = 1 << buf.readUInt16LE(32);
  const nFat = buf.readUInt32LE(44), dirStart = buf.readInt32LE(48), miniCut = buf.readUInt32LE(56);
  const miniFatStart = buf.readInt32LE(60), difStart = buf.readInt32LE(68);
  const sec = i => buf.subarray(512 + i * ss, 512 + (i + 1) * ss);
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(buf.readInt32LE(76 + i * 4));
  for (let d = difStart, guard = 0; d >= 0 && fatSecs.length < nFat && guard < 1000; guard++) {
    const s = sec(d); for (let i = 0; i < ss / 4 - 1 && fatSecs.length < nFat; i++) fatSecs.push(s.readInt32LE(i * 4)); d = s.readInt32LE(ss - 4);
  }
  const fat = []; for (const f of fatSecs) { const s = sec(f); for (let i = 0; i < ss / 4; i++) fat.push(s.readInt32LE(i * 4)); }
  const chain = (start, f = fat) => { const out = []; for (let c = start, g = 0; c >= 0 && g < 200000; g++) { out.push(c); c = f[c]; } return out; };
  const read = start => Buffer.concat(chain(start).map(sec));
  const dir = read(dirStart), entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nl = dir.readUInt16LE(o + 64); if (!nl) { entries.push(null); continue; }
    entries.push({ name: dir.subarray(o, o + nl - 2).toString('utf16le'), type: dir[o + 66], start: dir.readInt32LE(o + 116), size: dir.readUInt32LE(o + 120) });
  }
  const root = entries[0];
  const miniStream = root ? read(root.start) : Buffer.alloc(0);
  const miniFat = []; if (miniFatStart >= 0) { const m = read(miniFatStart); for (let i = 0; i < m.length / 4; i++) miniFat.push(m.readInt32LE(i * 4)); }
  const map = new Map();
  for (const e of entries) {
    if (!e || e.type !== 2) continue;
    let data;
    if (e.size < miniCut) data = Buffer.concat(chain(e.start, miniFat).map(i => miniStream.subarray(i * mss, (i + 1) * mss)));
    else data = read(e.start);
    map.set(e.name, data.subarray(0, e.size));
  }
  return map;
}
function hwpText(buf) {
  const st = cfbStreams(buf); if (!st) return '';
  const header = st.get('FileHeader'); const compressed = header ? (header.readUInt32LE(36) & 1) === 1 : true;
  const parts = [];
  for (const [name, data] of st) {
    if (!/^Section\d+$/.test(name)) continue;
    let b; try { b = compressed ? zlib.inflateRawSync(data) : data; } catch { continue; }
    for (let o = 0; o + 4 <= b.length;) {
      const h = b.readUInt32LE(o); o += 4; const tag = h & 0x3ff; let size = (h >>> 20) & 0xfff;
      if (size === 0xfff) { size = b.readUInt32LE(o); o += 4; }
      if (tag === 67) {
        const rec = b.subarray(o, o + size); let s = '';
        for (let i = 0; i + 1 < rec.length;) {
          const c = rec.readUInt16LE(i);
          if (c < 32) { if ([0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31].includes(c)) { s += ' '; i += 2; } else i += 16; }
          else { s += String.fromCharCode(c); i += 2; }
        }
        parts.push(s);
      }
      o += size;
    }
  }
  if (!parts.length && st.get('PrvText')) parts.push(st.get('PrvText').toString('utf16le'));
  return parts.join(' ');
}
function zipText(buf, want = /\.xml$/) {
  const parts = []; let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return '';
  let o = buf.readUInt32LE(eocd + 16); const n = buf.readUInt16LE(eocd + 10);
  for (let k = 0; k < n && buf.readUInt32LE(o) === 0x02014b50; k++) {
    const method = buf.readUInt16LE(o + 10), csize = buf.readUInt32LE(o + 20), nl = buf.readUInt16LE(o + 28), el = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32), lo = buf.readUInt32LE(o + 42);
    const name = buf.subarray(o + 46, o + 46 + nl).toString('utf8'); o += 46 + nl + el + cl;
    if (!want.test(name)) continue;
    const start = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28), raw = buf.subarray(start, start + csize);
    try { parts.push((method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8').replace(/<[^>]+>/g, ' ')); } catch { }
  }
  return parts.join(' ');
}
let pdftotext = null;
function pdfText(buf) {
  if (pdftotext === false) return '';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fit-')), f = path.join(dir, 'a.pdf'), out = path.join(dir, 'a.txt');
  try { fs.writeFileSync(f, buf); execFileSync('pdftotext', ['-enc', 'UTF-8', '-l', '30', f, out], { stdio: 'ignore', timeout: 30000 }); pdftotext = true; return fs.readFileSync(out, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') pdftotext = false; return ''; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
export function fileText(buf, name = '') {
  if (buf.readUInt32LE(0) === 0xE011CFD0) return hwpText(buf);
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return pdfText(buf);
  if (buf.readUInt32LE(0) === 0x04034b50) return zipText(buf, /^(?:word\/document|xl\/sharedStrings|Contents\/section\d+)\.xml$/);
  return '';
}
// 글자를 못 꺼낸 첨부(스캔 PDF, 받기 실패 등)는 따로 모아 "확인 못함"으로 표시해요.
let unreadFiles = [];
async function attachText(url, name = '') {
  let t = '';
  try { const { buf, disp } = await fetchBuf(url); t = fileText(buf, name || decodeURIComponent(disp.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1] || '')); }
  catch { t = ''; }
  if (t.replace(/\s+/g, '').length < 80) unreadFiles.push(url);
  return t;
}
function fileLinks(html, base) {
  const out = [];
  for (const m of String(html).matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decode(m[1]), label = htmlText(m[2]) + ' ' + (m[0].match(/title="([^"]*)"/)?.[1] || '');
    if (/\.(hwp|hwpx|pdf|docx)\b/i.test(href + ' ' + label) || /download|filedown|fileDown|atchFile|FileDown/i.test(href)) {
      if (/^javascript:/i.test(href)) continue;
      try { const u = new URL(href, base).toString(); if (!out.includes(u)) out.push(u); } catch { }
    }
  }
  // 교육청 게시판 업로더(DEXT5 등)는 첨부 경로를 스크립트 문자열로만 넣어요.
  for (const m of String(html).matchAll(/["'](\/[^"'<>\s]+\.(?:hwp|hwpx|pdf|docx))["']/gi)) {
    try { const u = new URL(m[1], base).toString(); if (!out.includes(u)) out.push(u); } catch { }
  }
  return out.filter(u => !/(지원서|신청서|동의서|서약서|확인서|이력서|양식|서식)/.test(decodeURIComponent(u))).slice(0, 5);
}
function nuxtRecruit(html) {
  const m = html.match(/<script type="application\/json"[^>]*data-nuxt-data[^>]*>([\s\S]*?)<\/script>/); if (!m) return null;
  const arr = JSON.parse(m[1]), memo = new Map(), W = new Set(['Reactive', 'ShallowReactive', 'Ref', 'ShallowRef', 'EmptyRef', 'EmptyShallowRef', 'Set', 'Map', 'Date']);
  const rev = i => { if (typeof i !== 'number') return i; if (memo.has(i)) return memo.get(i); const v = arr[i]; if (v === null || typeof v !== 'object') { memo.set(i, v); return v; }
    if (Array.isArray(v)) { if (typeof v[0] === 'string' && W.has(v[0])) { const r = rev(v[1]); memo.set(i, r); return r; } const o = []; memo.set(i, o); for (const x of v) o.push(rev(x)); return o; }
    const o = {}; memo.set(i, o); for (const [k, x] of Object.entries(v)) o[k] = rev(x); return o; };
  const i = arr.findIndex(v => v && typeof v === 'object' && !Array.isArray(v) && 'recruitData' in v && 'organIdx' in v);
  return i < 0 ? null : rev(i);
}

// 한 공고의 본문+첨부 글자를 모아요. 읽을 수 없으면 null.
export async function postingText(x) {
  const u = String(x.u || '');
  if (/hibrain\.net/.test(u)) return null; // 봇 요청 403 → 예약 작업이 내장 브라우저로 확인
  unreadFiles = [];
  const html = await fetchText(u);
  let text = '';
  if (/jinhakpro\.com\/recruit\//.test(u)) {
    const r = nuxtRecruit(html), rd = r?.recruitData || {};
    text = [rd.recruit_title, JSON.stringify(rd.major_data || ''), JSON.stringify(rd.position || ''), htmlText(rd.description || '')].join(' ');
    const files = [...(rd.recruit_file || []), ...(rd.add_file || [])].filter(f => !/서식|양식|신청서|동의서|확인서|이력서|연구실적/.test(f.original_file_name || '')).slice(0, 4);
    for (const f of files) text += ' ' + await attachText(`https://www.jinhakpro.com/api/common/assets/organ/${r.organIdx}/${f.file_name}${f.file_ext}`, f.original_file_name + f.file_ext);
  } else if (/gangsalimi\.com/.test(u)) {
    const main = html.match(/<main[\s\S]*?<\/main>/i)?.[0] || html;
    text = htmlText(main.split('강사알리미 참고 정보')[0]);
    const orig = [...html.matchAll(/href="([^"]+)"[^>]*>\s*원문 공고 보기/g)].map(m => decode(m[1]))[0];
    if (orig) { try { const oh = await fetchText(orig); text += ' ' + htmlText(oh).slice(0, 20000); for (const f of fileLinks(oh, orig)) text += ' ' + await attachText(f); } catch { } }
  } else if (/work\.sen\.go\.kr/.test(u)) {
    const main = html.match(/채용조건[\s\S]*?근무지역/)?.[0] || html;
    text = htmlText(main);
    for (const f of fileLinks(html, u)) text += ' ' + await attachText(f);
  } else {
    text = htmlText(html).slice(0, 30000);
  }
  return text;
}

// data.jobs 중 확인이 필요한 학교·대학 공고를 판정해요 (이미 확인한 건 건너뜀).
export async function fitCheck(jobs, today, { log = console.log, recheck = false } = {}) {
  let checked = 0, fit = 0, unknown = 0;
  for (const x of jobs) {
    if (!needsFit(x) || (x.due && x.due < today) || MED.test(x.t || '')) continue;
    if (!recheck && x.fitAt) continue;
    const title = relWords(String(x.t || '').replace(/디지털\s?서울문화예술대학교/g, ''));
    if (title.length) { x.fit = title; x.fitAt = today; checked++; fit++; continue; }
    let text = null;
    try { text = await postingText(x); } catch (e) { text = null; }
    if (text === null) { unknown++; continue; }
    x.fit = relWords(text.replace(/디지털\s?서울문화예술대학교/g, '')); x.fitAt = today; checked++;
    delete x.fitUnread;
    if (x.fit.length) fit++;
    else if (unreadFiles.length) { x.fit = null; x.fitUnread = unreadFiles.slice(0, 3); unknown++; }
  }
  log(`AI·기획·디자인 판정: 새로 확인 ${checked}건, 해당 ${fit}건, 본문·첨부 확인 못함 ${unknown}건`);
  return { checked, fit, unknown };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const file = process.argv[2] || path.join(process.cwd(), 'data.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  await fitCheck(data.jobs || [], today, { recheck: process.argv.includes('--recheck') });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}
