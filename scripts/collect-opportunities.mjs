#!/usr/bin/env node
// Collect same-day Korean opportunities for the "일" tab.
import fs from 'node:fs';
import path from 'node:path';

const TZ = 'Asia/Seoul';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const file = path.join(process.cwd(), 'data.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
data.jobs ||= [];
const seen = new Set(data.jobs.map(x => canonical(x.u)).filter(Boolean));
const seenTitles = new Set(data.jobs.map(x => String(x.t||'').normalize('NFKC').replace(/\\s+/g,' ').trim().toLocaleLowerCase('ko-KR')));
const fetched = [];
const failures = [];

function canonical(url) {
  try { const u = new URL(url); u.hash = ''; for (const k of [...u.searchParams.keys()]) if (/utm_|fbclid|gclid/i.test(k)) u.searchParams.delete(k); return u.toString().replace(/\/$/, ''); }
  catch { return ''; }
}
function clean(s='') { return decode(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim(); }
function decode(s='') { return s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))); }
function dateOnly(value) {
  if (!value) return '';
  const d = new Date(value);
  if (!Number.isNaN(d.getTime())) return new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
  const m = String(value).match(/(20\d{2})[.\-/년 ]+\s*(\d{1,2})[.\-/월 ]+\s*(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}` : '';
}
function lastDate(text='') {
  const matches = [...String(text).matchAll(/20\d{2}[.\-/년 ]+\s*\d{1,2}[.\-/월 ]+\s*\d{1,2}/g)].map(m=>dateOnly(m[0])).filter(Boolean);
  return matches.at(-1) || '';
}
function category(title) {
  if (/강사|강연|멘토|교육|연수|아카데미|클래스|워크숍|레지던시/i.test(title)) return 'training';
  if (/디자인|영상|콘텐츠|공모전|전시|레지던시|예술/i.test(title)) return 'design';
  if (/지원사업|지원금|보조금|창업|사업화|입주|모집|공모|프로젝트|경진|대회/i.test(title)) return 'grant';
  return 'auto';
}
function deadline(text) {
  const re = /(?:마감|접수(?:기간)?|신청기간|모집기간)[^0-9]{0,30}(20\d{2})[.\-/년 ]+([01]?\d)[.\-/월 ]+([0-3]?\d)/g;
  let m; while ((m=re.exec(text))) return `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
  return '';
}
function makeJob({title,url,source,published,description='',due=''}) {
  const po = dateOnly(published);
  if (!title || !url || !po || po !== today) return null;
  const key = canonical(url);
  const titleKey = String(title).normalize('NFKC').replace(/\\s+/g,' ').trim().toLocaleLowerCase('ko-KR');
  if (seen.has(key) || seenTitles.has(titleKey)) return null;
  seen.add(key); seenTitles.add(titleKey);
  const text = `${title} ${description}`;
  const dueDate = due || deadline(text);
  return { t:title, o:source, src:source, ty:'모집 공고', loc:'온라인 · 상세 공고 확인', near:false, on:true,
    k:category(title), po, add:today, due:dueDate, dueUnknown:!dueDate, u:url,
    note:'오늘 게시 · 원문에서 자격·마감 확인' };
}
async function get(url) {
  const r = await fetch(url,{headers:{'user-agent':'sns-upload-opportunity-bot/1.0 (+https://github.com/lufeoz/sns-upload)'},signal:AbortSignal.timeout(25000)});
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.text();
}
async function collectKstartup() {
  const xml = await get('https://www.k-startup.go.kr/web/contents/rss/bizpbanc-ongoing.do');
  const items = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
  let count = 0;
  for (const [, , body] of items) {
    const tag = name => body.match(new RegExp(`<(?:[\\w-]+:)?${name}[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${name}>`,'i'))?.[1] || '';
    const title = clean(tag('title'));
    let url = clean(tag('link')).replace(/^<!\[CDATA\[|\]\]>$/g,'');
    if (!url) url = body.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] || '';
    // K-Startup RSS mostly lists programs for applicants; only retain actual instructor/mentor recruitment.
    if (!/(강사|강연자|교육강사|외부강사|위탁강사|멘토|튜터)/i.test(title) || !/(모집|채용|공고|공개|위촉|인력풀|등록)/i.test(title)) continue;
    const published = clean(tag('pubDate') || tag('published') || tag('updated') || tag('dc:date'));
    const item = makeJob({title,url,source:'K-Startup',published,description:clean(tag('description') || tag('summary'))});
    if (item) { fetched.push(item); count++; }
  }
  if (!items.length) throw new Error('K-Startup RSS contains no items');
  console.log(`K-Startup RSS: ${items.length} items checked, ${count} published today`);
}
async function collectBizinfo() {
  const key = process.env.BIZINFO_SERVICE_KEY;
  if (!key) { console.log('Bizinfo API skipped: BIZINFO_SERVICE_KEY is not configured'); return; }
  const url = new URL('https://apis.data.go.kr/1421000/bizinfo/pblancBsnsService');
  url.searchParams.set('serviceKey', key);
  url.searchParams.set('dataType', 'json');
  url.searchParams.set('pageNo', '1');
  url.searchParams.set('numOfRows', '100');
  url.searchParams.set('registDe', today.replaceAll('-', ''));
  const response = await fetch(url, {headers:{'user-agent':'sns-upload-opportunity-bot/1.0'},signal:AbortSignal.timeout(25000)});
  if (!response.ok) throw new Error(`HTTP ${response.status} Bizinfo API`);
  const payload = await response.json();
  const envelope = payload?.response || payload;
  const header = envelope?.header;
  if (header?.resultCode && !['00','0'].includes(String(header.resultCode))) throw new Error(`API ${header.resultCode}: ${header.resultMsg || 'request failed'}`);
  const raw = envelope?.body?.items?.item ?? envelope?.body?.items ?? envelope?.items ?? [];
  const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
  if (!items.length && Number(envelope?.body?.totalCount || 0) > 0) throw new Error('Unexpected Bizinfo response shape');
  let count = 0;
  for (const row of items) {
    const title = String(row.pblancNm || '').trim();
    const published = row.creatPnttm || row.registDe || '';
    let url = String(row.pblancUrl || '').trim();
    if (!(url.startsWith('https://') || url.startsWith('http://')) || (url.includes('bizinfo.go.kr/sii/') && !url.includes('pblancId='))) {
      const id = String(row.pblancId || '').trim();
      if (!id) continue;
      url = `https://www.bizinfo.go.kr/sii/siia/selectSIIA200Detail.do?pblancId=${encodeURIComponent(id)}`;
    }
    const due = lastDate(row.reqstBeginEndDe || '');
    const item = makeJob({title,url,source:'기업마당',published,due});
    if (!item) continue;
    item.o = String(row.excInsttNm || row.jrsdInsttNm || '중소벤처기업부');
    item.ty = '지원사업'; item.k = 'grant'; item.note = '오늘 등록 · 기업마당 원문 확인';
    fetched.push(item); count++;
  }
  console.log(`Bizinfo API: ${items.length} items checked, ${count} registered today`);
}
async function collectCareerday() {
  const html = await get('https://www.careerday.jobs/');
  const links = [...html.matchAll(/<a\b[^>]*href=["'](https?:\/\/www\.careerday\.jobs)?(\/recruitments\/[^"'?#]+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)];
  let count = 0;
  for (const m of links) {
    const url = `https://www.careerday.jobs${m[2]}`;
    const title = clean(m[3]);
    const around = html.slice(Math.max(0,m.index-500),Math.min(html.length,m.index+m[0].length+900));
    const publication = around.match(/(?:datePublished|publishedAt|createdAt|date_published|created_at|등록일|게시일|작성일)[^0-9]{0,40}(20\d{2}[.\-/년 ]+\s*\d{1,2}[.\-/월 ]+\s*\d{1,2})/i);
    const published = publication ? dateOnly(publication[1]) : '';
    if (published !== today) continue; // Only include explicit same-day publication metadata.
    const item = makeJob({title,url,source:'커리어데이',published,description:clean(around),due:deadline(around)});
    if (item) { fetched.push(item); count++; }
  }
  if (!links.length) throw new Error('CareerDay listing structure changed or no public listings found');
  console.log(`CareerDay: ${links.length} listings checked, ${count} dated today`);
}
async function collectGangsalimi() {
  const html = await get('https://www.gangsalimi.com/postings');
  const links = [...html.matchAll(/<a\b[^>]*href=["'](\/postings\/[0-9a-f-]{36})["'][^>]*>([\s\S]*?)<\/a>/gi)];
  if (!links.length) throw new Error('Gangsalimi listing contains no public posting links');
  const candidates = links.slice(0, 30);
  let count = 0;
  for (let i = 0; i < candidates.length; i += 4) {
    await Promise.all(candidates.slice(i, i + 4).map(async ([, pathName, body]) => {
      const listText = clean(body);
      const listTitle = listText.replace(/^(?:새글\s*\d+|NEW)\s*/i, '').split(/\s+·\s+/)[0].trim();
      try {
        const detailUrl = new URL(pathName, 'https://www.gangsalimi.com').toString();
        const detail = await get(detailUrl);
        const text = clean(detail);
        const publishedMatch = text.match(/게시일[^0-9]{0,20}(20\d{2}[.\-/년 ]+\s*\d{1,2}[.\-/월 ]+\s*\d{1,2})/i);
        const published = publishedMatch ? dateOnly(publishedMatch[1]) : '';
        if (published !== today) return;
        const title = clean(detail.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || listTitle).replace(/^(?:새글\s*\d+|NEW)\s*/i, '');
        const organization = detail.match(/"hiringOrganization":\{"@type":"Organization","name":"([^"]+)"/i)?.[1] || '강사알리미';
        const locationMatch = detail.match(/"addressRegion":"([^"]+)"\s*,\s*"addressLocality":"([^"]+)"/i);
        const location = locationMatch ? `${locationMatch[1]} ${locationMatch[2]}` : '전국 · 원문 확인';
        // Keep the public Gangsalimi detail page as the reliable source link.
        const dueMatch = text.match(/~\s*(20\d{2}[.\-/년 ]+\s*\d{1,2}[.\-/월 ]+\s*\d{1,2})/);
        const due = dueMatch ? dateOnly(dueMatch[1]) : deadline(text);
        const item = makeJob({title,url:detailUrl,source:'강사알리미',published,description:title,due});
undefined
        if (!item) return;
        item.o = organization; item.ty = '강사 모집'; item.loc = location; item.k = 'training'; item.on = false;
        item.note = '강사알리미 공고 · 원문에서 자격·접수 확인';
        fetched.push(item); count++;
      } catch (error) {
        console.error(`WARN Gangsalimi detail ${pathName}: ${error.message}`);
      }
    }));
  }
  console.log(`Gangsalimi: ${links.length} listings, ${candidates.length} recent details checked, ${count} published today`);
}
async function collectSeoulEducation() {
  const base = 'https://work.sen.go.kr/work/search/recInfo/BD_selectSrchRecInfo.do';
  let inspected = 0, count = 0;
  for (let page = 1; page <= 5; page++) {
    const url = new URL(base);
    if (page > 1) url.searchParams.set('q_CurrPage', String(page));
    const html = await get(url.toString());
    const links = [...html.matchAll(/<a\b[^>]*href=["']([^"']*BD_selectRecDetail\.do\?q_rcrtSn=\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)];
    if (!links.length) { if (page === 1) throw new Error('서울교육일자리포털 공개 목록을 읽지 못했습니다'); break; }
    inspected += links.length;
    for (const [, href, card] of links) {
      const title = clean(card.match(/<h4\b[^>]*class=["'][^"']*list_title[^"']*["'][^>]*>([\s\S]*?)<\/h4>/i)?.[1] || '');
      if (!/(강사|교원|교사|강연)/i.test(title)) continue;
      const summary = clean(card.match(/<span\b[^>]*class=["'][^"']*s_title[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || '');
      const pub = summary.match(/등록일\s*:\s*(20\d{2}[.\/-]\d{1,2}[.\/-]\d{1,2})/);
      const published = pub ? dateOnly(pub[1]) : '';
      if (published !== today) continue;
      const org = summary.split('|')[0].trim() || '서울교육일자리포털';
      const deadlineText = card.match(/<p\b[^>]*class=["'][^"']*tag_title[^"']*["'][^>]*>\s*접수기간\s*<\/p>\s*<span\b[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '';
      const due = lastDate(deadlineText);
      const detailUrl = new URL(href, 'https://work.sen.go.kr').toString();
      const item = makeJob({title,url:detailUrl,source:'서울교육일자리포털',published,description:clean(card),due});
      if (!item) continue;
      const district = clean(card.match(/<p\b[^>]*class=["'][^"']*tag_title[^"']*["'][^>]*>\s*모집정보\s*<\/p>\s*<span\b[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '');
      item.o = org; item.ty = '강사 모집'; item.loc = district ? `서울 ${district}` : '서울 · 학교/교육기관'; item.k = 'training'; item.on = false;
      item.note = due ? `서울교육일자리포털 · 접수 마감 ${due}` : '서울교육일자리포털 원문에서 접수기간 확인';
      fetched.push(item); count++;
    }
    if (links.length < 15) break;
  }
  console.log(`서울교육일자리포털: ${inspected}건 확인, 오늘 등록 ${count}건 수집`);
}

for (const [name, fn] of [['K-Startup',collectKstartup],['CareerDay',collectCareerday],['강사알리미',collectGangsalimi],['기업마당 API',collectBizinfo],['서울교육일자리포털',collectSeoulEducation]]) {
  try { await fn(); } catch (error) { failures.push(`${name}: ${error.message}`); console.error(`WARN ${name}: ${error.message}`); }
}
const enabledCollectorCount = process.env.BIZINFO_SERVICE_KEY ? 5 : 4;
if (failures.length === enabledCollectorCount) throw new Error(`All enabled collectors failed; keeping data.json unchanged. ${failures.join(' | ')}`);
data.jobs = [...fetched, ...data.jobs].filter((x,i,a)=>a.findIndex(y=>canonical(y.u)===canonical(x.u))===i);
data.jobsUpdated = `${today} 15:00 Asia/Seoul · K-Startup RSS + 커리어데이 + 강사알리미 + 서울교육일자리포털 + 기업마당 API${process.env.BIZINFO_SERVICE_KEY ? '' : ' (기업마당 API 키 미설정)'}${failures.length ? ` · 일부 소스 오류: ${failures.join('; ')}` : ''}`;
data.updated = today;
fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
console.log(`Added ${fetched.length} new same-day opportunities; total jobs: ${data.jobs.length}`);
