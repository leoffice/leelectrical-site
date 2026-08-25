# DMV — data sources (soft launch)

## Automated now (public / permitted)

| Need | Source | How |
|------|--------|-----|
| Year / make / model from VIN | **NHTSA vPIC** `vpic.nhtsa.dot.gov` | Free public API |
| NYC parking + camera open tickets by plate | **NYC Open Data** dataset `nc67-uf89` | Free SODA JSON API |
| License fields from photo / barcode text | Upload front/back → **in-app OCR** (or paste) → AAMVA parse → **human confirm** | No DMV portal |
| Registration fields from photo / text | Upload photo → in-app OCR → parse; VIN then hits NHTSA → confirm | No DMV portal |

## Not automated without paid/legal access

| Need | Reality |
|------|---------|
| NY driver abstract (points, suspensions, statewide tickets) | NY DMV **Record Search Service** — paid, DPPA-restricted |
| NY registration owner abstract by plate/VIN | Same — not a free public scrape |
| NJ MVC license / reg / tickets | No NYC-style open ticket feed; portal automation needs explicit approval |
| Plate → owner name (privacy) | Blocked by **Driver’s Privacy Protection Act (DPPA)** for casual lookup |

## Soft-launch rule

Photos create a **review** draft. Nothing overwrites a person/car until you confirm the fields.
