# Independent planner decision and data contract

Decision 2026-12-07 JST: user approved independent Atlas Academy-driven material planner. Chaldea backup/account and application are no longer development gates. Keep old adapter optional; do not delete its tests.

## Source

Atlas Academy API documentation https://api.atlasacademy.io/docs
Schema: https://github.com/atlasacademy/fgo-game-data-api/blob/master/app/schemas/nice.py (blob 7431162c4478d102697957313b7f770973637f79).
Generator: app/core/nice/svt/svt.py (blob 797a4e9cede1fd8f2fa9e59e3a5c962cb3342036); app/core/nice/svt/append_passive.py (blob 706d52a434c77a0613d04b7e50a8127a4dbc6280).
Data attribution: Atlas Academy https://atlasacademy.io/about-us/ ; ODC-BY 1.0. Individual images have separate rights. No raw game data, game files, images, user uploads, or full exports in repository. Public released numerical metadata probe only. Static exports preferred; current planner loads a local file and filters to explicitly confirmed released collectionNos. Source SHA-256 and version are recorded, not proof of source authenticity. Automated static update and release verification pending. Do not display unreleased entries.

## Calculation semantics

- Atlas id is internal ID; collectionNo is kind ID. Individual ID is a separate opaque key. Do not merge owned copies by collectionNo. User plan is independent of reference catalog.
- skillMaterials[L] and appendSkillMaterials[L] are transitions L -> L+1; sum from current through target-1. QP comes from qp field; items from items[].item.id and amount. No hardcoded rarity costs.
- Append slot num 100..104 corresponds to slots 1..5 (verify live). UnlockMaterials are paid for a locked 0 -> >=1 goal, then add transitions starting at Lv.1. Coin IDs and amounts come from data; aggregate shared item balance across copies. Switching/previously unlocked status and refund/optimization are not inferred.
- Normal 0 is locked, not Lv.1; prerequisites require separate handling, so no full-slot cost asserted. null current is unknown. null target (or 0 append target) means excluded. Target below current is already satisfied, no refund. Missing transition or missing servant/slot => whole affected slot omitted with explicit issue; other slots computed. Result is partial and cannot be presented as exact total if issues exist.
- Unknown stock and QP are null, explicit zero is zero; shortage unknown if stock missing. Sum required per item ID across copies; no double-counting coin inventory. Alternative item selection or malformed metadata blocked. Safe integer arithmetic, no implicit zero for costs.
- Catalog import explicitly selects released servants, drops unrelated asset URLs and metadata. Imported catalog and plan are validated. Saved browser state and exported JSON remain local; planner CSP connect-src none.
- This is a manual planning PoC, not screenshot automation. Recognizer integration must supply verified individual identity, slot levels and item counts; preserve provenance, resolve duplicates and conflicting observations. Incomplete roster vs complete roster must be tracked before full-account totals.
- Future: released reference catalog sync/version cache, recognition of skill/coin/item digits, image matching, integrated batch review, robust prerequisite/exception handling, roster completeness, CSV output, optimization if needed. GitHub Pages publication only after rights/privacy review.

## Verification
- Initial independent planner CI 47674768034: 43/43 Node tests, browser test detected stale UI binding after plan validation; fix preserves individual arrays when saving stock. Regression checks editing after export/calculation.
- Live contract probe 47674768010: success. JP version b1f02a, fixed released No.268, nine normal and append transitions, five unlock slots; artificial two-copy plan required 74,400,000 QP, two lore and 240 coins. No image requests and no personal data. This is one real-source example, not full-roster certification.
- A local equivalent layout algorithm was rerun on eight provided images. An upper clipped row was missed on the additional normal image; widen first-run boundary and test a synthetic masked viewport. Revised equivalent detector found 151 complete and 58 partial visible cards in total (overlaps included). Actual screenshots stay local.
