#!/usr/bin/env node
// Collect same-day Korean opportunities for the "일" tab.
const fs = require('node:fs');
const path = require('node:path');

const TZ = 'Asia/Seoul';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const file = path.join(process.cwd(), 'data.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
data.jobs ||= [];
const seen = new Set(data.jobs.map(x => canonical(x.u)).filter(Boolean));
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
  if (seen.has(key)) return null;
  seen.add(key);
  const text = `${title} ${description}`;
  return { t:title, o:source, src:source, ty:'모집 공고', loc:'온라인 · 상세 공고 확인', near:false, on:true,
    k:category(title), po, add:today, due:due || deadline(text), u:url,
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
    const published = clean(tag('pubDate') || tag('published') || tag('updated') || tag('dc:date'));
    const item = makeJob({title,url,source:'K-Startup',published,description:clean(tag('description') || tag('summary'))});
    if (item) { fetched.push(item); count++; }
  }
  if (!items.length) throw new Error('K-Startup RSS contains no items');
  console.log(`K-Startup RSS: ${items.length} items checked, ${count} published today`);
}
async function collectCareerday() {
  const html = await get('https://www.careerday.jobs/');
  const links = [...html.matchAll(/<a\b[^>]*href=["'](https?:\/\/www\.careerday\.jobs)?(\/recruitments\/[^"'?#]+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)];
  let count = 0;
  for (const m of links) {
    const url = `https://www.careerday.jobs${m[2]}`;
    const title = clean(m[3]);
    const around = html.slice(Math.max(0,m.index-500),Math.min(html.length,m.index+m[0].length+900));
    const dates = [...around.matchAll(/(?:20\d{2})[.\-/년 ]+\s*\d{1,2}[.\-/월 ]+\s*\d{1,2}(?:[^\d]{0,10}\d{1,2}[:시]\d{0,2})?/g)].map(x=>x[0]);
    const published = dates.map(dateOnly).find(d=>d===today);
    if (!published) continue; // Include only items whose nearby page metadata confirms today's publication.
    const item = makeJob({title,url,source:'커리어데이',published,description:clean(around),due:deadline(around)});
    if (item) { fetched.push(item); count++; }
  }
  if (!links.length) throw new Error('CareerDay listing structure changed or no public listings found');
  console.log(`CareerDay: ${links.length} listings checked, ${count} dated today`);
}
for (const [name, fn] of [['K-Startup',collectKstartup],['CareerDay',collectCareerday]]) {
  try { await fn(); } catch (error) { failures.push(`${name}: ${error.message}`); console.error(`WARN ${name}: ${error.message}`); }
}
if (failures.length === 2) throw new Error(`All collectors failed; keeping data.json unchanged. ${failures.join(' | ')}`);
data.jobs = [...fetched, ...data.jobs].filter((x,i,a)=>a.findIndex(y=>canonical(y.u)===canonical(x.u))===i);
data.jobsUpdated = `${today} 15:00 Asia/Seoul · K-Startup RSS + 커리어데이 공개 공고${failures.length ? ` · 일부 소스 오류: ${failures.join('; ')}` : ''}`;
data.updated = today;
fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
console.log(`Added ${fetched.length} new same-day opportunities; total jobs: ${data.jobs.length}`);
