#!/usr/bin/env node
// Refresh upcoming 체험단 campaigns from Enjoeat's public, server-rendered closing-soon list.
import fs from 'node:fs';
import path from 'node:path';

const TZ = 'Asia/Seoul';
const now = new Date();
const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
}).formatToParts(now);
const part = key => parts.find(x => x.type === key)?.value || '';
const today = `${part('year')}-${part('month')}-${part('day')}`;
const clock = new Intl.DateTimeFormat('ko-KR', {
  timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false,
}).format(now);
const file = path.join(process.cwd(), 'data.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
data.camp2 = Array.isArray(data.camp2) ? data.camp2 : [];
data.sites = Array.isArray(data.sites) ? data.sites : [];

const ENJOEAT_CLOSING = 'https://enjoeat.com/campaign?preset=closing';
const DAY = 86400000;
const todayUTC = Date.parse(`${today}T00:00:00Z`);
const decode = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#39;|&#x27;/gi, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const plain = s => decode(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
function dateValue(month, day) {
  let year = Number(today.slice(0, 4));
  let iso = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  if (Date.parse(iso + 'T00:00:00Z') < todayUTC - 180 * DAY) iso = `${year + 1}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  return iso;
}
function valueNumber(text) {
  const m = text.match(/([\d,]+(?:\.\d+)?)\s*(만원|만 원|원|P)/i);
  if (!m) return 0;
  const n = Number(m[1].replace(/,/g, ''));
  return Math.round(m[2].startsWith('만') ? n * 10000 : n);
}
// 엔조잇은 분당·수지·죽전 공고도 '성남시'·'용인시'로만 적는 경우가 많아서, 제목의 지점명까지 함께 봐요.
function groupFor(location, title = '') {
  const value = String(location || '').replace(/\s+/g, '');
  const both = value + ' ' + String(title || '');
  if (/강남/.test(value)) return 'gangnam';
  if (/송파/.test(value)) return 'songpa';
  if (/강동/.test(value)) return 'gangdong';
  if (/중구/.test(value)) return 'jung';
  if (/종로/.test(value)) return 'jongno';
  if (/관악/.test(value)) return 'gwanak';
  if (/동작/.test(value)) return 'dongjak';
  if (/서초/.test(value)) return 'seocho';
  if (/성남|분당|판교|용인|수지|기흥/.test(value)) {
    if (/죽전|보정동|단국대/.test(both)) return 'jukjeon';
    if (/수지|성복|상현|풍덕천|동천동|신봉|고기리|고기동/.test(both)) return 'sujigu';
    if (/분당|판교|정자|서현|수내|야탑|미금|이매|오리역|구미동|백현|삼평|운중|금곡동/.test(both)) return 'bundang';
    if (/성남/.test(value)) return 'seongnam';
  }
  return 'rest';
}
function lowCompetition(row) {
  const applicants = Number(row?.[6]);
  const slots = Number(row?.[7]);
  const known = row?.[14] !== false && Number.isFinite(applicants) && Number.isFinite(slots) && slots > 0;
  return known && applicants / slots <= 2;
}
function categoryFor(sourceCategory) {
  if (/맛집/.test(sourceCategory)) return '맛집';
  if (/카페|디저트/.test(sourceCategory)) return '카페·디저트';
  if (/뷰티|건강/.test(sourceCategory)) return '뷰티';
  if (/운동|스포츠/.test(sourceCategory)) return '운동';
  if (/문화|클래스|체험/.test(sourceCategory)) return '체험·클래스';
  if (/상담|운세/.test(sourceCategory)) return '상담·운세';
  return '기타';
}
function parseCampaigns(html) {
  const cards = html.match(/<article\b[\s\S]*?<\/article>/gi) || [];
  const rows = [];
  for (const card of cards) {
    const link = card.match(/<a\b[^>]*href=["'](\/campaign\/c\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const title = plain(link[2]);
    const meta = card.match(/<span\b[^>]*title=["']([^"']+)["'][^>]*>/i);
    const bits = (meta ? plain(meta[1]) : '').split(/\s+[·•]\s+/);
    const source = bits[0] || '엔조잇';
    const sourceCategory = bits[1] || '';
    const location = (bits.slice(2).join(' ') || '전국').replace(/\s+(?:NEW|마감 연장|프리미어 전용)\b/g, '').trim() || '전국';
    const cardText = plain(card);
    const dateText = card.match(/신청\s*~\s*(\d{1,2})\/(\d{1,2})/);
    if (!dateText) continue;
    const due = dateValue(Number(dateText[1]), Number(dateText[2]));
    const offset = (Date.parse(due + 'T00:00:00Z') - todayUTC) / DAY;
    if (offset < 0 || offset > 5) continue;
    const counts = cardText.match(/([\d,]+)\s*\/\s*([\d,]+)명/);
    const slotsOnly = cardText.match(/모집\s*([\d,]+)명/);
    const applicants = counts ? Number(counts[1].replace(/,/g,'')) : 0;
    const slots = counts ? Number(counts[2].replace(/,/g,'')) : slotsOnly ? Number(slotsOnly[1].replace(/,/g,'')) : 0;
    const channelTag = card.match(/class=["'][^"']*tag[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const channel = channelTag ? plain(channelTag[1]) : '공고 원문';
    const valueTag = card.match(/<span\b[^>]*class=["'][^"']*value[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const reward = valueTag ? plain(valueTag[1]) : '';
    const review = cardText.match(/리뷰\s*~\s*(\d{1,2})\/(\d{1,2})/);
    const reviewDue = review ? dateValue(Number(review[1]), Number(review[2])) : null;
    rows.push([
      title, groupFor(location), categoryFor(sourceCategory), reward || sourceCategory || '원문에서 조건 확인',
      source, channel, applicants, slots, valueNumber(reward), due, reviewDue,
      new URL(link[1], 'https://enjoeat.com').toString(), location, null, Boolean(counts),
    ]);
  }
  return rows;
}

function parseIngramCampaigns(html) {
  const cards = html.match(/<article\b[^>]*class=["'][^"']*card[^"']*["'][\s\S]*?<\/article>/gi) || [];
  const rows = [];
  for (const card of cards) {
    const anchor = card.match(/<a\b[^>]*href=["'](\/campaigns\/[^"']+)["'][^>]*>/i);
    const titleMatch = card.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
    const title = plain(titleMatch?.[1] || card.match(/aria-label=["']([^"']+)["']/i)?.[1] || '');
    if (!anchor || !title) continue;
    const dateCell = card.match(/data-testid=["']campaign-deadline-cell["'][^>]*>([\s\S]*?)<\/span>/i);
    const dateRange = plain(dateCell?.[1] || '').match(/(20\d{2})[.\/-](\d{1,2})[.\/-](\d{1,2})\s*[–—-]\s*(20\d{2})[.\/-](\d{1,2})[.\/-](\d{1,2})/);
    if (!dateRange) continue; // Keep only campaigns with a published, verifiable application deadline.
    const due = `${dateRange[4]}-${String(dateRange[5]).padStart(2,'0')}-${String(dateRange[6]).padStart(2,'0')}`;
    const offset = (Date.parse(due + 'T00:00:00Z') - todayUTC) / DAY;
    if (offset < 0 || offset > 5) continue;
    const cardText = plain(card);
    const applicants = cardText.match(/([\d,]+)\s*명\s*신청/);
    const slots = cardText.match(/모집\s*([\d,]+)\s*명/);
    const locationMatch = card.match(/<div\b[^>]*class=["'][^"']*meta[^"']*["'][^>]*>[\s\S]*?<strong[^>]*>[\s\S]*?<\/strong>\s*<span[^>]*>([\s\S]*?)<\/span>/i);
    const location = plain(locationMatch?.[1] || '전국');
    const industry = plain(card.match(/data-testid=["']campaign-card-industry["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || '');
    const channel = plain(card.match(/data-testid=["']campaign-card-channels["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || '공고 원문');
    const summary = plain(card.match(/data-testid=["']campaign-card-summary["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] || '');
    const reward = summary || industry || '원문에서 조건 확인';
    rows.push([
      title, groupFor(location), categoryFor(industry), reward, 'INGRAM', channel,
      applicants ? Number(applicants[1].replace(/,/g,'')) : 0,
      slots ? Number(slots[1].replace(/,/g,'')) : 0,
      valueNumber(reward), due, null, new URL(anchor[1], 'https://www.ingram.co.kr').toString(),
      location, null, Boolean(applicants && slots),
    ]);
  }
  return rows;
}

const PRIORITY_REGIONS = [
  ['강남구', '11680'], ['송파구', '11710'], ['강동구', '11740'],
  ['중구', '11140'], ['종로구', '11110'], ['관악구', '11620'],
  ['동작구', '11590'], ['서초구', '11650'], ['분당', '41135'],
  ['용인', '41460'], ['성남', '41130'],
];
// 엔조잇 목록은 기본이 '최신순'이라 첫 페이지(24건)에 오늘 마감 공고가 거의 안 잡혀요.
// 마감 임박순(sort=deadline)으로, 지역마다 카테고리를 나눠(cat=) 각 목록의 첫 페이지를 모아요.
// (목록 페이지는 서버에서 첫 24건만 그려 주고, /api/ 는 robots.txt 에서 막혀 있어 쓰지 않아요.)
const ENJOEAT_CATEGORIES = ['food', 'cafe', 'beauty', 'culture', 'sports', 'etc'];
const CAMPAIGN_URLS = [
  ...PRIORITY_REGIONS.flatMap(([, code]) => [
    `https://enjoeat.com/campaign?preset=closing&region=${code}`,
    `https://enjoeat.com/campaign?preset=closing&region=${code}&sort=deadline`,
    ...ENJOEAT_CATEGORIES.map(cat => `https://enjoeat.com/campaign?preset=closing&region=${code}&sort=deadline&cat=${cat}`),
  ]),
  // 죽전·수지·분당은 시 단위로만 묶여 있어서 동네 이름으로 따로 찾아요.
  ...[['41460', '죽전'], ['41460', '보정'], ['41460', '수지'], ['41460', '성복'], ['41460', '상현'], ['41460', '동천'],
    ['41130', '분당'], ['41130', '판교'], ['41130', '정자'], ['41130', '서현'], ['41130', '수내'], ['41130', '야탑']]
    .map(([code, q]) => `https://enjoeat.com/campaign?preset=closing&region=${code}&sort=deadline&q=${encodeURIComponent(q)}`),
  'https://enjoeat.com/campaign?preset=under',
  'https://enjoeat.com/campaign?preset=under&sort=deadline',
  ...ENJOEAT_CATEGORIES.map(cat => `https://enjoeat.com/campaign?preset=under&sort=deadline&cat=${cat}`),
  'https://www.ingram.co.kr/c/instagram',
];
const headers = { 'user-agent': 'sns-upload-opportunity-refresh/1.0 (+https://sns-upload.pages.dev)' };
const resultParser = (url, html) => url.startsWith('https://www.ingram.co.kr/') ? parseIngramCampaigns(html) : parseCampaigns(html);
let fetchedRows = [];
let refreshError = '';
const failures = [];
for (let i = 0; i < CAMPAIGN_URLS.length; i += 3) {
  const batch = await Promise.all(CAMPAIGN_URLS.slice(i, i + 3).map(async url => {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const html = await response.text();
      const rows = resultParser(url, html);
      return { url, rows };
    } catch (error) {
      return { url, error: String(error?.message || error).slice(0, 100) };
    }
  }));
  await new Promise(r => setTimeout(r, 400)); // 한 사이트에 몰아서 묻지 않도록 잠깐 쉬어요
  for (const result of batch) {
    if (result.error) failures.push(`${new URL(result.url).hostname}${new URL(result.url).pathname}: ${result.error}`);
    else fetchedRows.push(...result.rows);
  }
}
if (!fetchedRows.length) {
  refreshError = failures.length
    ? `모든 엔조잇 목록 수집 실패: ${failures.slice(0, 3).join('; ')}`
    : '오늘~5일 내 마감되는 공고를 찾지 못했습니다';
  console.error(`Campaign refresh failed; keeping the existing campaign snapshot: ${refreshError}`);
}

const seen = new Set();
if (!refreshError) {
  // Replace the previous Enjoeat snapshot with the current upcoming cards; retain other sources.
  const retained = data.camp2.filter(row => !String(row?.[11] || '').startsWith('https://enjoeat.com/campaign/c/'));
  for (const row of retained) {
    const key = String(row?.[11] || '').replace(/[?#].*$/, '');
    if (key) seen.add(key);
  }
  data.camp2 = retained;
  for (const row of fetchedRows) {
    const key = String(row[11]).replace(/[?#].*$/, '');
    if (!seen.has(key)) {
      data.camp2.push(row);
      seen.add(key);
    }
  }
}

// Keep every campaign in the requested priority districts; elsewhere require a known rate at or below 2 applicants per slot.
data.camp2 = data.camp2.filter(row => {
  if (!Array.isArray(row) || row.length < 12) return false;
  row[1] = groupFor(row[12] || '', row[0] || '');
  return row[1] !== 'rest' || lowCompetition(row);
});

// Application deadline is field 9; field 10 is the separate review deadline.
const beforeCleanup = data.camp2.length;
const unique = new Set();
data.camp2 = data.camp2.filter(row => {
  if (!Array.isArray(row) || row.length < 12 || !row[0] || !row[11]) return false;
  const due = String(row[9] || '');
  if (/^20\d{2}-\d{2}-\d{2}$/.test(due) && due < today) return false;
  const key = String(row[11]).replace(/[?#].*$/, '');
  if (unique.has(key)) return false;
  unique.add(key);
  return true;
});

const sourceHosts = new Set(data.sites.map(row => {
  try { return new URL(row?.[1]).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return ''; }
}).filter(Boolean));
if (!sourceHosts.has('enjoeat.com')) {
  data.sites.push(['엔조잇 체험단 모아보기', ENJOEAT_CLOSING, '57개 플랫폼 공개 목록 · 마감 임박 체험단 갱신']);
}
if (!sourceHosts.has('ingram.co.kr')) {
  data.sites.push(['INGRAM 인스타 체험단', 'https://www.ingram.co.kr/c/instagram', '블로그·인스타그램·유튜브 공개 모집 목록 · 게시된 신청 마감일 확인']);
}
const imported = refreshError ? 0 : fetchedRows.length;
data.campaignsUpdated = refreshError
  ? `${today} ${clock} Asia/Seoul · 자동 갱신 실패 · 기존 ${data.camp2.length}개 목록 유지 · ${refreshError}`
  : `${today} ${clock} Asia/Seoul · 체험단 ${imported}건 갱신 · 신청 마감일 오늘~5일 · 우선지역 11곳 / 그 외 경쟁률 2:1 이하 · 플랫폼별 목록 + INGRAM${failures.length ? ` · 일부 수집 실패 ${failures.length}곳` : ''}`;
data.updated = today;
fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
console.log(`Campaign refresh ${refreshError ? 'failed safely' : 'complete'}: ${imported} fetched, ${data.camp2.length} active unique entries (${beforeCleanup - data.camp2.length} removed as expired or duplicate).`);
