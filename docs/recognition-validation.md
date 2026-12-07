# Recognition validation plan (PoC-02)

## Current boundaries

The tool compares local images; no actual FGO screenshots or reference images are in the repository. A reference ID represents a servant kind (Chaldea collectionNo when used with real data), not an owned individual. Same ID and distinct variants represent ascension/costume candidates. No automatic identity confirmation, ownership changes, image retrieval or recognition-to-Chaldea conversion.

## Test protocol

1. Confirm the reference images may be used for local information analysis. Use released JP content only. Do not upload actual game images, derived features, or personal backup files to GitHub.
2. Locally prepare labeled reference crops and a separate screenshot set with user-verified IDs. Include multiple ascensions/costumes, confusing lookalikes, partial edge rows, and unknown classes. Do not derive ground truth from model guesses.
3. Compare matching with pHash alone and pHash + spatial RGB; both are uncalibrated distances. Keep reference normalization, query rectangles, exact image hashes, feature version, and known correct labels. Select candidates or enter correct IDs in the review page.
4. Use disjoint tuning and holdout screenshots; avoid using the same screenshot/crop or near duplicates on both sides. Measure top-1 / top-3 by distinct kind ID, false acceptance on unknowns, and per-variant errors. Review coverage and false acceptance separately. If true IDs are unknown, report them separately. Do not set automatic acceptance thresholds before validation.
5. Test cropping in normal and append skill screens separately. Confirm whether the icon is square, what frame or class overlay is present, and where each digit lies. Real crop geometry is not inferred from synthetic examples.
6. For repeated owned individuals, align sequences across overlapping screenshots; never deduplicate by kind ID alone. Cross-screen identity may be unresolvable; leave for manual confirmation.
7. Use Chaldea test account exports and test restore on copies before integrating. Review changes, confirm all plan groups and unrelated fields remain intact after restore, and reconcile item calculations.

No reference acquisition, Pages deployment, or real-data publication is authorized by this test plan.

## PoC-03 local evaluation

Before querying candidates, use the truth-template export on the recognition page. Fill each expectedId with the independently verified collectionNo as a string, or null only for a known non-target region. Empty labels are rejected. Use whole screenshot separation between tuning and holdout; reference images must be separate from evaluation images. Open evaluation.html and load report schemaVersion 2 files plus truth files. Report fields include the feature/ranking version and reference fingerprint. Exact SHA-256/crop coordinate matching, duplicate detection and explicit unmatched counts help prevent silent exclusions. Exact-file leakage detection is not near-duplicate detection; verify capture separation manually. Coverage and Top-1/Top-3 are calculated on matched known labels, with missing reference IDs counted as misses. Unknown/negative samples are tracked, not treated as automatic rejection success. Rank ties are explicitly counted. Do not infer a calibrated probability or automatic acceptance threshold from these distances.

## Sequence overlap prototype

src/overlap.ts accepts manually verified complete or incomplete rows in ordered screenshots, one screen mode per sequence. A candidate overlap compares a complete suffix with a complete prefix by exact type ID and full skill array; repeated signatures can yield more than one candidate. A human must explicitly choose an overlap length (including zero). Source row provenance is retained and edge partials are returned separately. Uncertain rows block overlap matching; no ID-only deduplication. Real capture order, scroll direction, omitted screens and same-looking individual ambiguity require validation before integration. Normal/append identities are not linked by this prototype.
