# Phase 0 / PoC-01 status

2026-12-07 JST

- Private repository initialized; no Pages publication. Initial prototype commit cb8a2f35e1c751a7bd4ad9d46a4233d2ab9555b5.
- Initial CI run 47667764930: TypeScript build and seven Node tests passed. Playwright 1.57.0 browser installation failed because ubuntu-latest resolved to Ubuntu 26.04; the browser suite was skipped.
- Commit 3e93bc3997b2acc077545a25877b961968b4671d pins Ubuntu 24.04. Follow-up run 47668621511; inspect its conclusion before claiming browser success.
- Add separate Atlas public metadata probe: only /info and JP basic_servant.json GET, and at most one HEAD for a previously released collectionNo 2 face returned in that export. No image GET, no game assets committed, no actual user data, no contact with the FGO game servers. HEAD is not proof of image GET or Canvas read access. Local HTTP origin in test is not the actual Pages origin.
- API documentation https://api.atlasacademy.io/docs ; attribution https://atlasacademy.io/about-us/ ; individual image rights review remains pending.
- Actual Chaldea restore, real screenshot matching, reference image use and Pages publication remain unverified.

## Confirmed results
- GitHub Actions run 47668621511 and 47668702774: success. Node tests 7/7, browser image comparison, Worker, IndexedDB, JSON preview/download, mocked API probe and no external requests during private processing. Chromium 143.0.7499.4. Static artifact 15995268927.
- Run 47668702762: success. /info GET 200 ACAO *, JP basic_servant.json GET 200 ACAO *, one released face HEAD 200 ACAO *. JP info contains hash and timestamp; basic servant sample contains id, collectionNo, name, classId, rarity, face and costume. No image bytes obtained.
- PoC-02 adds manually supplied local reference variants, batch manual crops, pHash/combined matching and explicit review. Real image accuracy and Chaldea restore remain gates. Do not deploy Pages until publication review.

- PoC-02 run 47669062584: success. Node tests 15/15, browser reference variants and cache, manual crop/candidate comparison/review, zero external requests during private processing. Artifact 15995622937. Real FGO images not used.
- PoC-03 adds independent truth templates, offline metrics with report schema 2 and reference fingerprints, and pure sequence-overlap logic requiring explicit decisions. Do not equate synthetic tests with real recognition accuracy.
