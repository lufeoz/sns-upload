# Daily opportunity collection API

The "일" tab is refreshed by GitHub Actions every day at 15:00 Asia/Seoul. It collects same-day K-Startup RSS announcements and eligible public CareerDay listings. It can also collect official Bizinfo support announcements through the Ministry of SMEs and Startups open API.

## Enable Bizinfo

1. Apply for the free API on [data.go.kr dataset 15157820](https://www.data.go.kr/data/15157820/openapi.do).
2. In the repository, open **Settings → Secrets and variables → Actions** and add a repository secret named `BIZINFO_SERVICE_KEY` with the service key issued by data.go.kr.
3. GitHub Actions reads that secret at run time. The key is not stored in the repository or written to `data.json`.

The workflow already passes this secret to `scripts/collect-opportunities.mjs`. Until the secret is configured, Bizinfo is skipped and K-Startup/CareerDay collection continues. A collector failure is reported; if every configured source fails, the run fails and leaves `data.json` untouched.

The Bizinfo endpoint is `https://apis.data.go.kr/1421000/bizinfo/pblancBsnsService`. The collector requests JSON with `registDe` for today's Korea date, keeps the original announcement title and source link, and deduplicates against the existing opportunity list.

## Current limits

CareerDay does not publish a documented public listing API. Its public listing is checked for explicit publication-date metadata; cards without a trustworthy same-day publication date are skipped. K-Startup uses its official ongoing-announcements RSS feed.

