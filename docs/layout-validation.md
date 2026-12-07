# Layout validation (PoC-04)

Calibration: landscape aspect ratio 1536:707. Four manually selected screen profiles: normal 7 columns, append strengthen 8 columns, append exchange 8 columns, item list 2 columns. A fixed horizontal grid is used only for this aspect/layout. Vertical scrolling is handled via a median of RGB horizontal edge differences around card sides, smoothed in a 5-pixel window. Partial edge rows are not submitted for identification. Candidate rectangles and warning messages require visual verification. No real screenshots, hashes, ownership values or actual per-image coordinates are stored in this repository.

Known limitations:
- Sparse final row may be missed by median aggregation; nonmatching aspect or different grid density must not be treated as a complete scan.
- Card overlays (lock, class, max skill shading, status, party, acquisition date, level, star marks) remain in the crops. The portrait candidate is not a clean reference image.
- Normal skill locked '-' is distinct from unknown and Lv.1; append locked '-' is distinct from Lv.1. Do not map unknown/locked normal to a destructive Chaldea value.
- Append coin display varies. A coinCandidate rectangle does not imply the number is present.
- Item name and count have separate regions. Use OCR/template validation later, including comma separators and suffix.
- Different capture dates, ownership counts, filters and sort modes must be tracked before any cross-screen reconciliation.
- This is a local preview, not automatic recognition. Actual accuracy and Chaldea restore are unverified.
