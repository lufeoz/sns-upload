#!/usr/bin/env node
// Collect same-day Korean opportunities for the "일" tab.
import fs from 'node:fs';
import path from 'node:path';
import { fitCheck } from './fit-check.mjs';

const TZ = 'Asia/Seoul';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const file = path.join(process.cwd(), 'data.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
data.jobs ||= [];
const seen = new Set(data.jobs.map(x => canonical(x.u)).filter(Boolean));
const seenTitles = new Set(data.jobs.map(x => String(x.t||'').normalize('NFKC').replace(/\s+/g,' ').trim().toLocaleLowerCase('ko-KR')));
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
function recentlyPosted(value, windowDays = 7) {
  const po = dateOnly(value);
  const firstDay = dateOnly(Date.now() - (windowDays - 1) * 86400000);
  return Boolean(po && po >= firstDay && po <= today);
}
function makeJob({title,url,source,published,description='',due='',windowDays=7}) {
  const po = dateOnly(published);
  if (!title || !url || !recentlyPosted(po, windowDays)) return null;
  const key = canonical(url);
  const titleKey = String(title).normalize('NFKC').replace(/\s+/g,' ').trim().toLocaleLowerCase('ko-KR');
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
async function collectSaramin() {
  const key = process.env.SARAMIN_ACCESS_KEY;
  if (!key) { console.log('Saramin API skipped: SARAMIN_ACCESS_KEY is not configured'); return false; }
  const terms = ['AI 강사','인공지능 강사','기업교육 강사','생성형AI 교육','디지털 교육 강사','교육 콘텐츠'];
  let checked = 0, count = 0;
  for (const keyword of terms) {
    const url = new URL('https://oapi.saramin.co.kr/job-search');
    url.searchParams.set('access-key', key);
    url.searchParams.set('keywords', keyword);
    url.searchParams.set('published', today);
    url.searchParams.set('sort', 'pd');
    url.searchParams.set('start', '0');
    url.searchParams.set('count', '110');
    url.searchParams.set('fields', 'posting-date,expiration-date');
    const response = await fetch(url, {headers:{accept:'application/json','user-agent':'sns-upload-opportunity-bot/1.0'},signal:AbortSignal.timeout(25000)});
    if (!response.ok) throw new Error(`HTTP ${response.status} Saramin API`);
    const payload = await response.json();
    if (payload?.code) throw new Error(`API ${payload.code}: ${payload.message || 'request failed'}`);
    const raw = payload?.jobs?.job ?? payload?.jobs ?? [];
    const jobs = Array.isArray(raw) ? raw : raw ? [raw] : [];
    checked += jobs.length;
    for (const row of jobs) {
      const title = String(row.position?.title || '').trim();
      const detail = [title, row.position?.['job-code']?.name, row.position?.['job-mid-code']?.name, row.keyword].filter(Boolean).join(' ');
      if (!/(강사|강의|교육|연수|멘토|코치|클래스|콘텐츠)/i.test(detail) ||
          !/(AI|인공지능|디지털|IT|코딩|소프트웨어|데이터|컴퓨터|디자인|업무자동화|생성형)/i.test(detail)) continue;
      const published = dateOnly(row['posting-date'] || (row['posting-timestamp'] ? Number(row['posting-timestamp'])*1000 : ''));
      if (!recentlyPosted(published) || String(row.active) === '0') continue;
      const link = String(row.url || '').trim().replace(/^http:\/\//i,'https://');
      const item = makeJob({title,url:link,source:'사람인',published,due:dateOnly(row['expiration-date'] || (row['expiration-timestamp'] ? Number(row['expiration-timestamp'])*1000 : ''))});
      if (!item) continue;
      item.o = String(row.company?.detail?.name || row.company?.name || '사람인 등록 기업').trim();
      item.ty = String(row.position?.['job-type']?.name || '채용 공고');
      item.loc = String(row.position?.location?.name || '지역·상세 조건 확인');
      item.k = category(detail);
      item.note = '사람인 공식 API · 오늘 등록';
      fetched.push(item); count++;
    }
  }
  console.log(`Saramin API: ${checked} postings checked across ${terms.length} searches, ${count} relevant posted in the last 7 days`);
  return true;
}
async function collectJobKorea() {
  const endpoint = process.env.JOBKOREA_API_URL;
  if (!endpoint) { console.log('JobKorea API skipped: JOBKOREA_API_URL is not configured'); return false; }
  const response = await fetch(endpoint, {headers:{accept:'application/xml, text/xml','user-agent':'sns-upload-opportunity-bot/1.0'},signal:AbortSignal.timeout(25000)});
  if (!response.ok) throw new Error(`HTTP ${response.status} JobKorea API`);
  const contentType = response.headers.get('content-type') || '';
  const charset = /euc-kr|ks_c_5601/i.test(contentType) ? 'euc-kr' : 'utf-8';
  const body = new TextDecoder(charset).decode(await response.arrayBuffer());
  let rows = [];
  try {
    const payload = JSON.parse(body);
    const raw = payload?.jobs?.job ?? payload?.jobs ?? payload?.items ?? payload?.data ?? [];
    rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  } catch {
    rows = [...body.matchAll(/<(?:Items|items|job|Job|RecruitInfo|recruitInfo)\b[^>]*>([\s\S]*?)<\/(?:Items|items|job|Job|RecruitInfo|recruitInfo)>/g)].map(m=>m[1]).filter(row=>/<(?:GI_Subject|title)\b/i.test(row));
  }
  if (!rows.length && /<(?:job-search|jobs)\b/i.test(body)) throw new Error('JobKorea API returned no parseable job records');
  let count = 0;
  const value = (row, names) => {
    if (typeof row !== 'string') {
      for (const name of names) { const v=row?.[name] ?? row?.[name.toLowerCase()]; if (v != null && typeof v !== 'object') return String(v); }
      return '';
    }
    for (const name of names) {
      const re = new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${name}>`,'i');
      const hit = row.match(re); if (hit) return clean(hit[1]);
    }
    return '';
  };
  for (const row of rows) {
    const title = value(row,['GI_Subject','RecruitTitle','recruitTitle','title','Title','subject']);
    const company = value(row,['C_Name','CompanyNm','CompanyName','companyName','company','o']);
    const text = `${title} ${value(row,['GI_Keyword','JobType','JobCategory','WorkDetail','description'])}`;
    if (!title || !/(강사|강의|교육|연수|멘토|코치|클래스|콘텐츠)/i.test(text) ||
        !/(AI|인공지능|디지털|IT|코딩|소프트웨어|데이터|컴퓨터|디자인|업무자동화|생성형)/i.test(text)) continue;
    const published = dateOnly(value(row,['posting-date','PostingDate','RegDt','RegDate','GI_W_Date','GI_RegDate','regDate']));
    if (!recentlyPosted(published)) continue;
    const href = value(row,['JK_URL','GI_URL','RecruitURL','url','URL','Link','link']);
    const url = href.startsWith('http') ? href : '';
    const item = makeJob({title,url,source:'잡코리아',published,due:dateOnly(value(row,['expiration-date','ExpirationDate','EndDate','GI_End_Date','GI_EndDate','DueDate']))});
    if (!item) continue;
    item.o = company || '잡코리아 등록 기업';
    item.ty = value(row,['JobTypeName','WorkType','employmentType']) || '채용 공고';
    item.loc = value(row,['Location','location','AreaName']) || '지역·상세 조건 확인';
    item.k = category(text);
    item.note = '잡코리아 공식 채용정보 API · 오늘 등록';
    fetched.push(item); count++;
  }
  console.log(`JobKorea API: ${rows.length} records checked, ${count} relevant posted in the last 7 days`);
  return true;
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
  console.log(`K-Startup RSS: ${items.length} items checked, ${count} published in the last 7 days`);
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
  console.log(`Bizinfo API: ${items.length} items checked, ${count} registered in the last 7 days`);
}
async function collectZighang() {
  const html = await get('https://zighang.com/recruitment');
  const paths = [...new Set([...html.matchAll(/(?:https?:\/\/(?:www\.)?zighang\.com)?(\/recruitment\/[0-9a-f-]{36})/gi)].map(m=>m[1]))];
  if (!paths.length) throw new Error('직행 공개 목록에서 공고 링크를 찾지 못했습니다');
  let inspected = 0, count = 0;
  for (let i = 0; i < paths.slice(0, 30).length; i += 5) {
    await Promise.all(paths.slice(0, 30).slice(i, i + 5).map(async pathName => {
      try {
        const url = new URL(pathName, 'https://zighang.com').toString();
        const detail = await get(url);
        inspected++;
        const text = clean(detail);
        const title = clean(detail.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '');
        const publishedMatch = text.match(/(20\d{2}[.\-/년 ]+\s*\d{1,2}[.\-/월 ]+\s*\d{1,2}\.?\s*게시)/i) ||
          detail.match(/"datePublished"\s*:\s*"([^"]+)"/i);
        const published = publishedMatch ? dateOnly(publishedMatch[1]) : '';
        if (!recentlyPosted(published) || !title) return;
        const due = deadline(text) || lastDate(text.match(/마감기한[\s\S]{0,80}/i)?.[0] || '');
        if (due && due < today) return;
        const region = text.match(/지역\s*([가-힣·\s]{1,18}?)\s*(?:마감일|출처|담당업무|지원자격)/i)?.[1]?.trim() || '';
        const online = /재택|원격|온라인 근무|전국 온라인/i.test(text);
        const loc = online ? '재택·온라인' : region || (/(서울|경기|인천|부산|대구|대전|광주|울산|세종|강원|충북|충남|전북|전남|경북|경남|제주)/.exec(text)?.[0] || '지역·상세 조건 확인');
        const item = makeJob({title,url,source:'직행',published,description:text,due});
        if (!item) return;
        const employer = text.match(/([^|]{2,40})\|\s*20\d{2}[.\-/년]/)?.[1]?.trim();
        item.o = employer || '직행 등록 기업';
        item.ty = /프리랜서/.test(text) ? '프리랜서' : /계약직/.test(text) ? '계약직' : /인턴/.test(text) ? '인턴' : '채용 공고';
        item.loc = loc;
        item.on = online;
        item.near = /서울|경기/.test(loc);
        item.note = '직행 원문 · 게시일·마감일 확인';
        fetched.push(item); count++;
      } catch (error) {
        console.error(`WARN 직행 detail ${pathName}: ${error.message}`);
      }
    }));
  }
  console.log(`직행: ${paths.length}개 링크 확인, 상세 ${inspected}건 열람, 오늘 등록 ${count}건`);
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
    if (!recentlyPosted(published)) continue; // Only include explicitly dated postings from the last 7 days.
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
        if (!recentlyPosted(published)) return;
        const title = clean(detail.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || listTitle).replace(/^(?:새글\s*\d+|NEW)\s*/i, '');
        const organization = detail.match(/"hiringOrganization":\{"@type":"Organization","name":"([^"]+)"/i)?.[1] || '강사알리미';
        const locationMatch = detail.match(/"addressRegion":"([^"]+)"\s*,\s*"addressLocality":"([^"]+)"/i);
        const location = locationMatch ? `${locationMatch[1]} ${locationMatch[2]}` : '전국 · 원문 확인';
        // Keep the public Gangsalimi detail page as the reliable source link.
        const dueMatch = text.match(/~\s*(20\d{2}[.\-/년 ]+\s*\d{1,2}[.\-/월 ]+\s*\d{1,2})/);
        const due = dueMatch ? dateOnly(dueMatch[1]) : deadline(text);
        const item = makeJob({title,url:detailUrl,source:'강사알리미',published,description:title,due});
        if (!item) return;
        item.o = organization; item.ty = '강사 모집'; item.loc = location; item.k = 'training'; item.on = false;
        item.note = '강사알리미 공고 · 원문에서 자격·접수 확인';
        fetched.push(item); count++;
      } catch (error) {
        console.error(`WARN Gangsalimi detail ${pathName}: ${error.message}`);
      }
    }));
  }
  console.log(`Gangsalimi: ${links.length} listings, ${candidates.length} recent details checked, ${count} published in the last 7 days`);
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
      if (!recentlyPosted(published)) continue;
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

const RELEVANT_ROLE = /(강사|강의|교육|연수|멘토|코치|튜터|클래스|훈련교사|콘텐츠 ?기획)/i;
const RELEVANT_FIELD = /(AI|인공지능|생성형|디지털(?!단지)|IT|코딩|SW|소프트웨어|데이터|디자인|영상|모션|업무자동화|콘텐츠|챗GPT|프롬프트|캔바|숏폼)/i;
const JK_OFF = /(숙식|채용연계|직무교육만|홍보팀장|교육홍보|큐레이터|촬영자|UI\/UX 디자이너|제품교육|교육생|훈련생|수강생|무료취업|국비 ?전액|선착순|제과|제빵|요리|조리|바리스타|안경|화장품|에스테틱|의료기기|CS ?강사|엔지니어|백엔드|개발자 채용|그룹코치|교육상담|영업|(?<![A-Za-z])AP(?![A-Za-z])|(?<![A-Za-z])IB(?![A-Za-z])|유치원|어린이집|놀이수업|애니|만화|양자|포렌식|정보보안|Java|자바|건축|CAD|캐드|컴활|ITQ|OA강사|전산회계|통합사회|체육|안전|운전|간호|요양|보험|세무|회계)/i;
const OFF_TOPIC = /(과외|내신|채용담당|입시|미술|헤어|미용|영어|일본어|중국어|스페인어|수학|국어|논술|SAT|유아|영유아|반도체|이차전지|패션)/;

// 잡코리아 공개 검색 결과(서울 I·경기 B 지역코드)를 최신 등록순으로 읽는다. 등록 후 30일 이내 + 마감 전 공고만.
async function collectJobKoreaSearch() {
  const terms = ['AI 강사','생성형 AI 강사','AI 교육 강사','AI 교육','생성형 AI 교육','챗GPT 강사','프롬프트 강사','업무자동화 강사','디지털 강사','디지털 교육','디자인 강사','캔바 강사','영상편집 강사','숏폼 강사','콘텐츠 제작 강사','교육 콘텐츠 기획','교육기획','기업교육 강사','온라인 강의','재택 강사','AI 튜터','코딩 강사'];
  const area = { I:'서울', B:'경기' };
  let checked = 0, count = 0;
  for (const keyword of terms) for (const page of [1, 2, 3]) {
    const url = `https://www.jobkorea.co.kr/Search/?stext=${encodeURIComponent(keyword)}&tabType=recruit&Ord=RegDtDesc&Page_No=${page}`;
    let html; try { html = await get(url); } catch (error) { console.error(`WARN 잡코리아 ${keyword} p${page}: ${error.message}`); continue; }
    const flight = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map(m => { try { return JSON.parse(`"${m[1]}"`); } catch { return ''; } }).join('');
    const seenIds = new Set();
    for (const m of flight.matchAll(/\{"id":"\d+","legacyJobNo"/g)) {
      const row = objectAt(flight, m.index);
      if (!row || seenIds.has(row.id)) continue;
      seenIds.add(row.id); checked++;
      const title = String(row.title || '').trim();
      const text = `${title} ${row._internal_featureWorkCode || ''} ${row._internal_featureIndustryCode || ''}`;
      if (!RELEVANT_ROLE.test(title) || !RELEVANT_FIELD.test(title + ' ' + (row._internal_featureSkillCode || '')) || OFF_TOPIC.test(title) || JK_OFF.test(title) || /수시채용|상시채용|신입\/경력/.test(title)) continue;
      const codes = row.areaCodeList || [];
      const places = String(row._internal_featureLocationCode || '').split(',').filter(Boolean);
      const remote = /재택|원격|화상|온라인/.test(title);
      const first = codes.map(c => area[String(c)[0]]).find(Boolean);
      if (!first && !remote) continue;
      const due = dateOnly(row.applicationPeriod?.end || '');
      const item = makeJob({ title, url:`https://www.jobkorea.co.kr/Recruit/GI_Read/${row.id}`, source:'잡코리아', published:row.createdAt, due: due && due < '2060' ? due : '', windowDays:30 });
      if (!item) continue;
      if (item.due && item.due < today) continue;
      item.o = String(row.postingCompanyName || row.companyName || '잡코리아 등록 기업');
      item.ty = /프리랜서/.test(text) ? '프리랜서' : '채용 공고';
      const letters = new Set(codes.map(c => String(c)[0]));
      const district = letters.size === 1 ? places.find(p => /^[가-힣]{1,4}(구|시)$/.test(p) && !/입구$/.test(p)) : '';
      item.loc = remote ? `재택·온라인 · ${first || '전국'}` : `${first}${district ? ' ' + district : ''}`;
      item.on = remote;
      item.near = /강남|서초|송파|강동|성남|분당|판교/.test(places.join(' '));
      item.k = category(title);
      if (!due || due >= '2060') { item.due = ''; item.dueUnknown = false; }
      item.note = '잡코리아 검색 · 등록일·마감일 원문 기준';
      fetched.push(item); count++;
    }
  }
  console.log(`잡코리아 검색: ${checked}건 확인, 서울·경기·재택 ${count}건 추가`);
}
function objectAt(s, start) {
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < s.length; k++) {
    const c = s[k];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++;
    else if (c === '}') { depth--; if (!depth) { try { return JSON.parse(s.slice(start, k + 1)); } catch { return null; } } }
  }
  return null;
}
// 팀스파르타 튜터 채용(나인하이어) — 열린 공고(closedAt 없음)만, 상시 모집으로 표시.
async function collectSparta() {
  const base = 'https://tutorteamsparta.ninehire.site';
  const html = await get(`${base}/`);
  const ids = [...new Set([...html.matchAll(/job_posting\/([A-Za-z0-9]+)/g)].map(m => m[1]))];
  if (!ids.length) throw new Error('팀스파르타 채용 페이지에서 공고 링크를 찾지 못했습니다');
  let count = 0;
  for (const id of ids) {
    try {
      const url = `${base}/job_posting/${id}`;
      const detail = await get(url);
      const title = clean(detail.match(/<title>([^<]*)<\/title>/i)?.[1] || '').replace(/\s*\|\s*팀스파르타 튜터\s*$/, '');
      if (!title || /^팀스파르타|알림/.test(title) || !/모집|채용/.test(title)) continue;
      const closed = detail.match(/"closedAt":"([^"]+)"/);
      if (closed && dateOnly(closed[1]) <= today) continue;
      const created = detail.match(/"createdAt":"(20[^"]+)"/)?.[1] || '';
      const addr = detail.match(/"addressName":"([^"]+)"/)?.[1] || '';
      const item = makeJob({ title, url, source:'팀스파르타', published:created, windowDays:3650 });
      if (!item) continue;
      item.o = '팀스파르타 (스파르타코딩클럽)'; item.ty = '프리랜서 튜터';
      item.loc = addr ? addr.replace(/^대한민국\s*/, '').replace(/특별시/, '').split(' ').slice(0, 2).join(' ') : '서울';
      item.near = /강남/.test(detail); item.on = false; item.k = 'training';
      item.due = ''; item.dueUnknown = false;
      item.note = '채용 시 마감 · 시급제 프리랜서';
      fetched.push(item); count++;
    } catch (error) { console.error(`WARN 팀스파르타 ${id}: ${error.message}`); }
  }
  console.log(`팀스파르타: ${ids.length}개 링크, 열린 공고 ${count}건`);
}

// 대학 강사·교원 공고 (하이브레인넷·진학프로) — 서울·경기만, 일 탭에서 별도 섹션(uni)으로 보여줘요.
const UNI_ROLE = /(강사|겸임|초빙|비전임|교원|교수|강의)/;
const UNI_OFF = /(Post-?Doc|박사후|연구원|직원|변호사|조교|행정|사무|간호|의사|약사|기사 모집|인턴|초빙의|임상|의료원|병원|전임의|의과대학|의학|원장 초빙|혈액)/i;
function uniKind(title) {
  if (/AI|인공지능|데이터|디지털|SW|소프트웨어|컴퓨터/i.test(title)) return 'ai';
  if (/디자인|영상|미디어|콘텐츠|예술|애니/.test(title)) return 'design';
  return 'training';
}
function uniJob({ title, url, source, org, region, place='', posted, due }) {
  if (!UNI_ROLE.test(title) || UNI_OFF.test(title)) return null;
  if (due && due < today) return null;
  const item = makeJob({ title, url, source, published: posted, due, windowDays: 60 });
  if (!item) return null;
  item.o = org || source; item.ty = '대학 강사·교원'; item.uni = true;
  item.loc = place ? `${region} · ${place}` : region; item.on = false; item.near = false;
  item.k = uniKind(title); item.due = due || ''; item.dueUnknown = !due;
  item.note = `${source} · 과목·자격은 원문 확인`;
  return item;
}
// 하이브레인넷은 자동 요청(봇)에 403을 돌려줘서 수집기에서는 쓰지 않아요. 예약 작업이 내장 브라우저로 같은 목록을 읽어 반영해요.
// 아래 함수는 목록 구조 참고용으로 남겨 둬요.
async function collectHibrain() {
  const base = 'https://www.hibrain.net';
  const regions = [['A01', '서울'], ['A02', '경기']];
  const terms = ['강사', '겸임', '초빙', 'AI', '디자인', '영상'];
  const ymd = s => { const m = String(s).match(/(\d{2})\.(\d{2})\.(\d{2})/); return m ? `20${m[1]}-${m[2]}-${m[3]}` : ''; };
  let rows = 0, count = 0;
  for (const [code, region] of regions) for (const keyword of terms) {
    const url = `${base}/recruitment/recruits?listType=ING&keyword=${encodeURIComponent(keyword)}&aragpRelCds=${code}&limit=100&sortType=SORTDTM&displayType=TIT`;
    let html; try { html = await get(url); } catch (error) { console.error(`WARN 하이브레인넷 ${region} ${keyword}: ${error.message}`); continue; }
    for (const li of html.split('<li class="row sortRoot">').slice(1)) {
      const id = li.match(/\/recruitment\/recruits\/(\d+)/)?.[1];
      const title = clean(li.match(/<span class="title[^"]*">([\s\S]*?)<\/span>/)?.[1] || '');
      if (!id || !title) continue;
      rows++;
      const receipt = [...(li.match(/<span class="td_receipt">([\s\S]*?)<\/span>\s*<span class="td_rdtm/)?.[1] || '').matchAll(/\d{2}\.\d{2}\.\d{2}/g)].map(m => ymd(m[0]));
      const posted = ymd(li.match(/<span class="td_rdtm[^"]*">([^<]*)/)?.[1] || '');
      const org = title.match(/^(\S+?(대학교|대학원대학교|대학|교육원|연수원|재단|공단|공사|진흥원))/)?.[1] || '';
      const item = uniJob({ title, url: `${base}/recruitment/recruits/${id}`, source: '하이브레인넷', org, region, posted, due: receipt[1] || '' });
      if (item) { fetched.push(item); count++; }
    }
  }
  if (!rows) throw new Error('하이브레인넷 목록에서 공고를 찾지 못했습니다');
  console.log(`하이브레인넷: 목록 ${rows}행, 새 공고 ${count}건`);
}
function nuxtRows(html, has) {
  const m = html.match(/<script type="application\/json"[^>]*data-nuxt-data[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return [];
  const arr = JSON.parse(m[1]), memo = new Map();
  const wrap = new Set(['Reactive', 'ShallowReactive', 'Ref', 'ShallowRef', 'EmptyRef', 'EmptyShallowRef', 'Set', 'Map', 'Date']);
  const rev = i => {
    if (typeof i !== 'number') return i;
    if (memo.has(i)) return memo.get(i);
    const v = arr[i];
    if (v === null || typeof v !== 'object') { memo.set(i, v); return v; }
    if (Array.isArray(v)) {
      if (typeof v[0] === 'string' && wrap.has(v[0])) { const r = rev(v[1]); memo.set(i, r); return r; }
      const out = []; memo.set(i, out); for (const x of v) out.push(rev(x)); return out;
    }
    const o = {}; memo.set(i, o); for (const [k, x] of Object.entries(v)) o[k] = rev(x); return o;
  };
  const out = [];
  arr.forEach((v, i) => { if (v && typeof v === 'object' && !Array.isArray(v) && has.every(k => k in v)) out.push(rev(i)); });
  return out;
}
async function collectJinhakpro() {
  const base = 'https://www.jinhakpro.com';
  const terms = ['강사', '겸임', '초빙', 'AI', '디자인', '영상', '미디어'];
  const done = new Set();
  let rows = 0, count = 0;
  for (const keyword of terms) for (let page = 1; page <= 8; page++) {
    const url = `${base}/search?searchText=${encodeURIComponent(keyword)}&isIncludeEndRecruit=false&currentPage=${page}`;
    await new Promise(r => setTimeout(r, 2500)); // 진학프로는 빠르게 물으면 429를 돌려줘요
    let html; try { html = await get(url); } catch (error) { console.error(`WARN 진학프로 ${keyword} ${page}: ${error.message}`); break; }
    const list = nuxtRows(html, ['recruitIdx', 'recruitTitle']);
    const fresh = list.filter(r => !done.has(r.recruitIdx));
    if (!fresh.length) break;
    for (const r of fresh) {
      done.add(r.recruitIdx); rows++;
      const regs = (Array.isArray(r.regionData) ? r.regionData : []).filter(x => /^(서울|경기)$/.test(x?.region || ''));
      if (!regs.length) continue;
      const region = regs.some(x => x.region === '서울') ? '서울' : '경기';
      const place = regs.find(x => x.region === region)?.address || '';
      const item = uniJob({ title: clean(String(r.recruitTitle)), url: `${base}/recruit/${r.recruitIdx}`, source: '진학프로',
        org: clean(String(r.organName || '')), region, place: /본교/.test(place) ? '' : place,
        posted: String(r.registerTime || '').slice(0, 10), due: String(r.originApplyEndTime || '').slice(0, 10) });
      if (item) { fetched.push(item); count++; }
    }
    if (list.length < 16) break;
  }
  if (!rows) throw new Error('진학프로 검색에서 공고를 찾지 못했습니다');
  console.log(`진학프로: 검색 ${rows}건, 새 공고(서울·경기) ${count}건`);
}

let enabledCollectorCount = 0;
for (const [name, fn, enabled] of [
  ['K-Startup',collectKstartup,true],['직행',collectZighang,true],['잡코리아 검색',collectJobKoreaSearch,true],['팀스파르타',collectSparta,true],['진학프로',collectJinhakpro,true],['CareerDay',collectCareerday,true],['강사알리미',collectGangsalimi,true],
  ['기업마당 API',collectBizinfo,Boolean(process.env.BIZINFO_SERVICE_KEY)],
  ['서울교육일자리포털',collectSeoulEducation,true],
  ['사람인 API',collectSaramin,Boolean(process.env.SARAMIN_ACCESS_KEY)],
  ['잡코리아 API',collectJobKorea,Boolean(process.env.JOBKOREA_API_URL)]
]) {
  if (enabled) enabledCollectorCount++;
  else continue;
  try { await fn(); } catch (error) { failures.push(`${name}: ${error.message}`); console.error(`WARN ${name}: ${error.message}`); }
}

if (failures.length === enabledCollectorCount) throw new Error(`All enabled collectors failed; keeping data.json unchanged. ${failures.join(' | ')}`);
data.jobs = [...fetched, ...data.jobs].filter((x,i,a)=>a.findIndex(y=>canonical(y.u)===canonical(x.u))===i);
// 학교·교육청·대학 공고는 본문·첨부에서 AI·기획·디자인 내용을 확인해 둬요 (일 탭은 해당 공고만 보여줘요).
try { await fitCheck(data.jobs, today); } catch (error) { console.error(`WARN AI·기획·디자인 판정: ${error.message}`); }
const boardStatus = `사람인 API ${process.env.SARAMIN_ACCESS_KEY ? '연결됨' : '키 미설정'} · 잡코리아 API ${process.env.JOBKOREA_API_URL ? '연결됨' : '승인 URL 미설정'}`;
const updatedTime = new Intl.DateTimeFormat('en-GB',{timeZone:TZ,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
data.jobsUpdated = `${today} ${updatedTime} Asia/Seoul · 잡코리아 검색 + 팀스파르타 + 진학프로 + K-Startup RSS + 직행 + 커리어데이 + 강사알리미 + 서울교육일자리포털 + 기업마당 API${process.env.BIZINFO_SERVICE_KEY ? '' : ' (기업마당 API 키 미설정)'} · ${boardStatus}${failures.length ? ` · 일부 소스 오류: ${failures.join('; ')}` : ''}`;
data.updated = today;
fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
console.log(`Added ${fetched.length} new same-day opportunities; total jobs: ${data.jobs.length}`);
