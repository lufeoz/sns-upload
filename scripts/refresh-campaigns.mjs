#!/usr/bin/env node
// Keep the current 체험단 snapshot tidy and refresh its run marker.
// Campaign sources do not expose a documented open feed for unattended ingestion.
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

function host(value) {\n  try { return new URL(value).hostname.replace(/^www\\./i, '').toLowerCase(); }\n  catch { return ''; }\n}\n\nfunction canonical(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString().replace(/\/$/, '');
  } catch { return ''; }
}

const before = data.camp2.length;
const seen = new Set();
data.camp2 = data.camp2.filter(row => {
  if (!Array.isArray(row) || row.length < 12 || !row[0] || !row[11]) return false;
  const due = String(row[10] || '');
  if (/^20\d{2}-\d{2}-\d{2}$/.test(due) && due < today) return false;
  const key = canonical(row[11]);
  if (!key || seen.has(key)) return false;
  seen.add(key);
  return true;
});

// Keep useful direct destinations visible in the site's 체험단 directory.
// These are link-only sources; their campaign data is not copied or scraped.
const addedSources = [
  ['리뷰노트', 'https://www.reviewnote.co.kr/campaigns', '맛집·배송·뷰티·생활 체험단 (원문 확인)'],
  ['엔조잇 체험단 모아보기', 'https://enjoeat.com/campaign', '여러 체험단 플랫폼의 공개 목록을 직접 확인'],
];
const sourceHosts = new Set();\ndata.sites = data.sites.filter(row => {\n  const key = host(row?.[1]);\n  if (!key || sourceHosts.has(key)) return false;\n  sourceHosts.add(key);\n  return true;\n});\nconst knownSites = new Set(sourceHosts);
for (const row of addedSources) {
  const key = host(row[1]);
  if (!knownSites.has(key)) {
    data.sites.push(row);
    knownSites.add(key);
  }
}

data.campaignsUpdated = `${today} ${clock} Asia/Seoul · ${data.camp2.length}개 목록 점검 · 마감 지난 공고 제외 · 각 원문에서 최신 조건 확인`;
data.updated = today;
fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
console.log(`Campaign list checked: ${before} before, ${data.camp2.length} active links after deduplication and expiry cleanup; ${data.sites.length} sources listed.`);
