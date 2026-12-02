# Daily 체험단 refresh

The existing GitHub Actions workflow runs at 06:00 UTC (15:00 Asia/Seoul) and now runs `scripts/refresh-campaigns.mjs` for the 관리 tab as well as the work-tab opportunity collector.

The campaign refresh normalizes and deduplicates stored campaign links, removes campaigns whose application deadline has passed, adds the 리뷰노트 and 엔조잇 directory links when missing, and records the Korea-local refresh time in `campaignsUpdated`. The UI continues to show listings whose application deadline is today through three days away.

## Source and freshness limits

The campaign platforms in `data.json` do not provide a documented public feed/API for this project. Some discovery services' terms explicitly prohibit automated collection and republication. The refresh therefore does not scrape those sites or claim that new campaigns were discovered; it maintains the existing snapshot and directs readers to source pages to verify the current deadline and conditions. Adding true daily campaign ingestion requires source-provided feeds/APIs or permission from the relevant platforms.
