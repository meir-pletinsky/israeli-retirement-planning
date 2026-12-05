# Israeli Pension Products Caching & Portfolio Integration Spec

*Original caching spec v1 · 4 Dec 2026 (facts verified against `data.gov.il` on 3–4 Dec 2026). Updated 5 Dec 2026 with Step 1 implementation notes and Phase 2 research findings.*

**Status:**
- **Step 1 (Daily caching pipeline):** **Implemented** (commit `a10e8ee`). See [Implementation notes & deviations](#implementation-notes--deviations-step-1) below.
- **Step 2 (Account linking, cross-checks, and Portfolio Deal Finder):** **Research & design in progress** (not yet implemented). See [Phase 2 research & design findings](#phase-2-research--design-findings-account-linking-cross-checks--deal-finder).

> **Privacy rule for this repo.** The Mislaka (Pension Clearing House) XML verification in the Phase 2 research section used real personal reports for structural validation only. **No personal values, account numbers, fees, balances, or holdings appear in this document.** All XML and track examples below are synthetic or drawn strictly from public `data.gov.il` catalogue records.

---

## Implementation notes & deviations (Step 1)

Code:
- Shared format types & constants: `app/src/pensionProducts/format.ts`
- Refresh script: `app/scripts/pension-data/{config,http,build,hash,sync,cli}.ts`
- JSON Schema (Appendix A): `app/scripts/pension-data/pension-products.schema.json`
- Tests: `app/scripts/pension-data/{schemaValidator,build.test,hash.test,sync.test}.ts` (18 tests covering Acceptance Criteria #1–#8)
- Workflow & scripts: `.github/workflows/deploy.yml`, `app/package.json` (`npm run pension-data`), `app/.gitignore`

### Deviations from the original Step 1 spec

| Original spec | Implemented | Why |
|---|---|---|
| Commit `pension-products.json` and `pension-products.state.json` to git | Persisted in GitHub Actions cache (`actions/cache/restore@v6` + `actions/cache/save@v6`) and gitignored in `app/.gitignore` | Matches `stock-data` in `deploy.yml` and preserves `contents: read` workflow permissions without automated commits to `main`. |
| Output path left open ("next to the files the existing job already caches") | `app/public/pension-data/pension-products.json` and `app/public/pension-data/pension-products.state.json` | Served directly from the static Vite build alongside `public/stock-data/`. |
| Daily schedule "after 05:30 UTC if you can" | Shifted `deploy.yml` cron from `17 5 * * *` to `37 5 * * *` (05:37 UTC) | Runs after `data.gov.il`'s ~05:00 UTC daily upload while still covering `stock-data`. Added `workflow_dispatch` boolean input `force_pension_refresh`. |
| Download CSV directly from `resources[].url` | `normalizeDataGovCsvUrl` in `http.ts` rewrites host `e.data.gov.il` → `data.gov.il` | **Live API finding (4 Dec 2026):** `package_show` returns CSV `url`s on `https://e.data.gov.il/...` (an internal IAP-protected editor host that redirects to a Google Sign-In HTML page). Rewriting the host to `data.gov.il` downloads the real Windows-1255 CSV whose byte length and MD5 match the catalogue's `size` and `hash` (reproducing AC #6 exactly). |

### Live verification summary

- Initial live run against `data.gov.il` produced **768 Gemel-Net**, **293 Pension-Net**, and **201 Bituach-Net** tracks (1,262 total; `newestMonth: 202610`), **785 KB** compact JSON, passing `pension-products.schema.json` and all output invariants.
- Immediate second run against the same output directory issued only the **3 `package_show` catalogue requests** and wrote neither file.
- `deploy.yml` runs the pension refresh with `continue-on-error: true` and saves the cache only when `steps.pension-refresh.outputs.changed == 'true'`, so upstream failures never block `stock-data` or GitHub Pages deployment.

---

## Summary

I want to add more functionality around yield returns and fees for different pension products. It will be done in a few steps.
For now I want to start by caching this data using the GitHub Action we already have, which runs once a day for other caching purposes.

### What to build in this step

1. A data-refresh script, added as a new step to the existing daily GitHub Action.
2. Once a day, the script checks the regulator's catalogue for the three datasets below. When the figures really changed, it downloads the last 12 months. It keeps only the fields listed in [Data format for saving](#data-format-for-saving) and writes **one JSON file**, `pension-products.json`.
3. A small state file, `pension-products.state.json`, remembers what was last downloaded. On quiet days the job then makes only three small catalogue requests and commits nothing.
4. Both files are persisted only when they change (via the Actions cache; see [Implementation notes & deviations](#implementation-notes--deviations-step-1)). Expect a few updates a month.

**Out of scope for Step 1:**
- any UI;
- ranking or comparison logic;
- grouping companies into brands across datasets;
- a single investment-type label shared by all datasets;
- fee-adjusted returns.

Formulas and design research for later steps are listed in [Notes for later steps](#notes-for-later-steps-not-part-of-step-1) and [Phase 2 research & design findings](#phase-2-research--design-findings-account-linking-cross-checks--deal-finder).

Use the language and tooling of the existing caching job. Nothing below depends on a particular stack.

## API to retrieve/cache data

There is an API to download official, free datasets about pension products in Israel from data.gov.il. It is a CKAN portal; the API base is `https://data.gov.il/api/3/action/`. The publisher is the Capital Market, Insurance and Savings Authority (רשות שוק ההון, ביטוח וחיסכון).

### About datasets

**The three datasets**

| Key in our JSON | Dataset | `package_show` id | Products covered | Current resource ("לשנים 2024-היום") | Official field descriptions (resource) |
|---|---|---|---|---|---|
| `gemelNet` | Gemel-Net (גמל-נט) | `gemelnet` | Provident and study funds. `FUND_CLASSIFICATION` values: תגמולים ואישית לפיצויים, קרנות השתלמות, קופת גמל להשקעה, קופת גמל להשקעה - חסכון לילד, מרכזית לפיצויים, מטרה אחרת | `a30dcbea-a1d2-482c-ae29-8f781f5025fb` | `76ad9eed-d076-46d6-96e2-a4eb8e045444` |
| `pensiaNet` | Pension-Net (פנסיה-נט) | `pensia-net` | New pension funds. `FUND_CLASSIFICATION`: קרנות חדשות (comprehensive) or קרנות כלליות (general). **Does not include old defined-benefit pension funds (קרנות ותיקות).** | `6d47d6b5-cb08-488b-b333-f1e717b1e1bd` | `b58b5a80-84b7-490d-ab02-bff12f1941b2` |
| `bituachNet` | Bituach-Net (ביטוח-נט) | `insurance` | Investment tracks of insurance savings policies, e.g. ביטוח מנהלים. `FUND_CLASSIFICATION` is the policy issue period: 1990–1991, 1992–2003, from 2004 | `c6c62cc7-fe02-4b18-8f3e-813abfbb4647` | `388992c7-0280-48d8-b147-13e636bd804d` |

The official field descriptions are in Hebrew. Read them with `datastore_search?resource_id=<field-description resource>`; the useful columns are `MDS_Name`, `MDS_Info_Name` and `MDS_Des`.

**Size on 4 Dec 2026** (newest month 2026-10)

| Dataset | Rows in current resource | Rows for the last 13 months (2025-10 to 2026-10) | Tracks reporting in 2026-10 | Companies |
|---|---|---|---|---|
| gemelNet | 24,568 | 9,496 | 768 | 59 managing companies in 32 controlling groups |
| pensiaNet | 9,602 | 3,829 | 293 | 9 managing companies running 18 pension funds |
| bituachNet | 6,706 | 2,586 | 201 | 8 insurers |

**How the data is organised**

- **Rows:** one row is one investment track (מסלול) in one report month. `REPORT_PERIOD` is the month as an integer `YYYYMM`.
- **Track identity:** `FUND_ID` identifies a track **within one dataset only**. For example, 103 is a Meitav provident-fund track in Gemel-Net and an unrelated Phoenix track in Bituach-Net. Always key tracks by `(dataset, FUND_ID)`.
- **`_id`:** only the API's row counter. Never use it to identify anything.
- **Units** (from the official field lists):
  - Amounts are in ₪ millions.
  - Returns are in percent, nominal and gross (before management fees).
  - Fees are in percent.
- **Exposure fields:** `STOCK_MARKET_EXPOSURE`, `FOREIGN_EXPOSURE` and `FOREIGN_CURRENCY_EXPOSURE` are **amounts in ₪ millions, not percentages**.
  - Example: Gemel-Net track 103 has stock exposure 12,545.65 and total assets 25,969.87, so 48% is in stocks.
  - Foreign exposure can be larger than total assets; up to 1.87 × assets was seen.
- **Encoding:** the API returns UTF-8 JSON. The CSV download of the same data is Windows-1255. The job uses the CSV only to compute hashes and never parses it.

**How the publisher updates the data** (seen on 3 and 4 Dec 2026)

- **Daily re-upload:** the three current resources are re-uploaded every day at about 05:00 UTC (07:00 Israel winter time), even when no figure changed.
- **Why the catalogue changes every day:** each re-upload changes `last_modified`, `metadata_modified` and `hash`. Every row carries `CURRENT_DATE`, the upload date, which is the same on all rows.
- **What `hash` and `size` are:** `hash` is the MD5 (hex) of the CSV file at `resources[].url` (after rewriting `e.data.gov.il` → `data.gov.il`), and `size` is that file's length in bytes.
  - Checked on the Bituach-Net file of 4 Dec 2026: 1,722,279 bytes, MD5 `e91488ebf5c8f47d7b0b0cf04f3b0399`, equal to that day's catalogue hash.
  - Putting `2026-12-03` back into that file's date stamp gives `c8839780662fdd90bf7b42e629159b98`, exactly the 3 Dec catalogue hash. So **only the stamp changed overnight**.
  - Confirmed live across all three datasets (Gemel-Net, Pension-Net, Bituach-Net) on 4 Dec 2026: all three CSV files matched their catalogue `size`, `hash`, and `CURRENT_DATE` stamp.
- **New months and corrections:** new report months arrive about once a month. Earlier months may be corrected; how often is not known.
- **Older years:**
  - The older-year resources (1999–2022 and 2023) have not changed since July 2024, and their `hash` is empty.
  - The ids of the current resources have not changed since 2018.
  - Older years were split off into new resources before (in April 2023 and March 2024), so a future split must be detected. See [Validation and error handling](#validation-and-error-handling).

### To retrieve descriptors

```text
https://data.gov.il/api/3/action/package_show?id=gemelnet
https://data.gov.il/api/3/action/package_show?id=pensia-net
https://data.gov.il/api/3/action/package_show?id=insurance
```

In the response, use these properties of `result.resources[]`:

| Property | Use |
|---|---|
| `id` (same value as `resource_id`) | find the configured resource |
| `hash` | change detection. **It changes every day**, so it can't be compared with yesterday's value directly; see [Daily update logic](#daily-update-logic) |
| `size` | check the CSV download |
| `url` | CSV download, used only to predict the next days' hashes (rewrite host `e.data.gov.il` → `data.gov.il`) |
| `last_modified` | freshness alarm: it should move every day (UTC timestamp without trailing `Z`) |

Also keep the full list of resource ids in each package. If that list changes, the publisher has reorganised the files.

Relevant `resource_id` values for לשנים 2024-היום:

- Bituach-Net: `c6c62cc7-fe02-4b18-8f3e-813abfbb4647`
- Pension-Net: `6d47d6b5-cb08-488b-b333-f1e717b1e1bd`
- Gemel-Net: `a30dcbea-a1d2-482c-ae29-8f781f5025fb`

### To retrieve dataset

To retrieve a single resource by its id, use `https://data.gov.il/api/3/action/datastore_search?resource_id={id}`.
For example: `https://data.gov.il/api/3/action/datastore_search?resource_id=c6c62cc7-fe02-4b18-8f3e-813abfbb4647`

Tracks are under `result.records` and field names and types are under `result.fields`. More pages may follow, linked from `_links.next`.

**Use these two requests per dataset** (all were tested on the portal on 4 Dec 2026). URL-encode the parameter values.

1. **Newest month**

   ```text
   datastore_search?resource_id={id}&fields=REPORT_PERIOD,CURRENT_DATE&sort=REPORT_PERIOD desc&limit=1
   ```

   `result.records[0].REPORT_PERIOD` is the newest month, for example `202610`.

2. **Rows for the 13 months ending at that month.** That is the 12-month window plus one spare month for the completeness check in step D.

   ```text
   datastore_search?resource_id={id}&fields={fields}&filters={"REPORT_PERIOD":[202510,202511,...,202610]}&sort=_id&limit=100000
   ```

   - A list value in `filters` means "any of these values".
   - Check that `result.total` equals the number of rows received. If it is larger, page with `offset`.
   - The default page size is 32,000 and `limit` up to 100,000 is accepted. Today each dataset fits in one page: 9,496, 3,829 and 2,586 rows, about 8.6, 3.3 and 1.7 MB.
   - `fields` per dataset is listed below. `_id` and `CURRENT_DATE` are only used for checks and are not saved.

| Dataset | `fields` to request (join with commas, no spaces) |
|---|---|
| gemelNet | `_id, FUND_ID, FUND_NAME, FUND_CLASSIFICATION, CONTROLLING_CORPORATION, MANAGING_CORPORATION, MANAGING_CORPORATION_LEGAL_ID, REPORT_PERIOD, INCEPTION_DATE, TARGET_POPULATION, SPECIALIZATION, SUB_SPECIALIZATION, TOTAL_ASSETS, AVG_ANNUAL_MANAGEMENT_FEE, AVG_DEPOSIT_FEE, YEAR_TO_DATE_YIELD, YIELD_TRAILING_3_YRS, YIELD_TRAILING_5_YRS, STANDARD_DEVIATION, SHARPE_RATIO, STOCK_MARKET_EXPOSURE, FOREIGN_EXPOSURE, FOREIGN_CURRENCY_EXPOSURE, MONTHLY_YIELD, CURRENT_DATE` |
| pensiaNet | `_id, FUND_ID, FUND_NAME, PARENT_COMPANY_ID, PARENT_COMPANY_NAME, FUND_CLASSIFICATION, CONTROLLING_CORPORATION, MANAGING_CORPORATION, MANAGING_CORPORATION_LEGAL_ID, REPORT_PERIOD, INCEPTION_DATE, ACTUARIAL_ADJUSTMENT, TOTAL_ASSETS, AVG_ANNUAL_MANAGEMENT_FEE, AVG_DEPOSIT_FEE, YEAR_TO_DATE_YIELD, YIELD_TRAILING_3_YRS, YIELD_TRAILING_5_YRS, STANDARD_DEVIATION, SHARPE_RATIO, STOCK_MARKET_EXPOSURE, FOREIGN_EXPOSURE, FOREIGN_CURRENCY_EXPOSURE, MONTHLY_YIELD, CURRENT_DATE` |
| bituachNet | `_id, FUND_ID, FUND_NAME, PARENT_COMPANY_NAME, PARENT_COMPANY_LEGAL_ID, FUND_CLASSIFICATION, REPORT_PERIOD, TOTAL_ASSETS, AVG_ANNUAL_MANAGEMENT_FEE, AVG_DEPOSIT_FEE, YEAR_TO_DATE_YIELD, YIELD_TRAILING_3_YRS, YIELD_TRAILING_5_YRS, STANDARD_DEVIATION, SHARPE_RATIO, STOCK_MARKET_EXPOSURE, FOREIGN_EXPOSURE, FOREIGN_CURRENCY_EXPOSURE, MONTHLY_YIELD, CURRENT_DATE` |

**HTTP settings for every request**, including the CSV download:
- Send the header `User-Agent: datagov-external-client`. Third-party users report that requests without it can be blocked; this is not in the official documentation.
- Use a 120-second timeout.
- Retry 3 times with backoff (10, 30 and 90 seconds) on network errors, HTTP 429 and HTTP 5xx.
- Rewrite CSV download host `e.data.gov.il` → `data.gov.il` (the catalogue's `e.data.gov.il` URL redirects to an internal Google IAP login page).

Example response to `datastore_search?resource_id=a30dcbea-a1d2-482c-ae29-8f781f5025fb` with no other parameters. It is reduced to a single track; Gemel-Net track 15996, a brand-new study fund, shows many blanks.

```json
{
  "help": "https://data.gov.il/api/3/action/help_show?name=datastore_search",
  "success": true,
  "result": {
    "include_total": true,
    "limit": 32000,
    "records_format": "objects",
    "resource_id": "a30dcbea-a1d2-482c-ae29-8f781f5025fb",
    "total_estimation_threshold": null,
    "records": [
      {
        "_id": 24568,
        "FUND_ID": 15996,
        "FUND_NAME": "איילון קרן השתלמות כספי (שקלי)",
        "FUND_CLASSIFICATION": "קרנות השתלמות",
        "CONTROLLING_CORPORATION": "איילון חברה לביטוח בע\"מ",
        "MANAGING_CORPORATION": "איילון קופות גמל בע\"מ",
        "REPORT_PERIOD": 202610,
        "INCEPTION_DATE": "2026-05-27T00:00:00",
        "TARGET_POPULATION": "כלל האוכלוסיה",
        "SPECIALIZATION": "מתמחים בניהול אקטיבי",
        "SUB_SPECIALIZATION": "כספי (שקלי)",
        "DEPOSITS": 0,
        "WITHDRAWLS": 0,
        "INTERNAL_TRANSFERS": 1.72,
        "NET_MONTHLY_DEPOSITS": 1.72,
        "TOTAL_ASSETS": 1.72,
        "AVG_ANNUAL_MANAGEMENT_FEE": null,
        "AVG_DEPOSIT_FEE": null,
        "MONTHLY_YIELD": null,
        "YEAR_TO_DATE_YIELD": null,
        "YIELD_TRAILING_3_YRS": null,
        "YIELD_TRAILING_5_YRS": null,
        "AVG_ANNUAL_YIELD_TRAILING_3YRS": null,
        "AVG_ANNUAL_YIELD_TRAILING_5YRS": null,
        "STANDARD_DEVIATION": null,
        "ALPHA": null,
        "SHARPE_RATIO": null,
        "LIQUID_ASSETS_PERCENT": 89.8,
        "STOCK_MARKET_EXPOSURE": 0,
        "FOREIGN_EXPOSURE": 0,
        "FOREIGN_CURRENCY_EXPOSURE": 0,
        "MANAGING_CORPORATION_LEGAL_ID": 517085874,
        "CURRENT_DATE": "2026-12-04T00:00:00"
      }
    ],
    "fields": [
      {"id": "_id", "type": "int"},
      {"id": "FUND_ID", "type": "numeric"},
      {"id": "FUND_NAME", "type": "text"},
      {"id": "FUND_CLASSIFICATION", "type": "text"},
      {"id": "CONTROLLING_CORPORATION", "type": "text"},
      {"id": "MANAGING_CORPORATION", "type": "text"},
      {"id": "REPORT_PERIOD", "type": "numeric"},
      {"id": "INCEPTION_DATE", "type": "text"},
      {"id": "TARGET_POPULATION", "type": "text"},
      {"id": "SPECIALIZATION", "type": "text"},
      {"id": "SUB_SPECIALIZATION", "type": "text"},
      {"id": "DEPOSITS", "type": "numeric"},
      {"id": "WITHDRAWLS", "type": "numeric"},
      {"id": "INTERNAL_TRANSFERS", "type": "numeric"},
      {"id": "NET_MONTHLY_DEPOSITS", "type": "numeric"},
      {"id": "TOTAL_ASSETS", "type": "numeric"},
      {"id": "AVG_ANNUAL_MANAGEMENT_FEE", "type": "numeric"},
      {"id": "AVG_DEPOSIT_FEE", "type": "numeric"},
      {"id": "MONTHLY_YIELD", "type": "numeric"},
      {"id": "YEAR_TO_DATE_YIELD", "type": "numeric"},
      {"id": "YIELD_TRAILING_3_YRS", "type": "numeric"},
      {"id": "YIELD_TRAILING_5_YRS", "type": "numeric"},
      {"id": "AVG_ANNUAL_YIELD_TRAILING_3YRS", "type": "numeric"},
      {"id": "AVG_ANNUAL_YIELD_TRAILING_5YRS", "type": "numeric"},
      {"id": "STANDARD_DEVIATION", "type": "numeric"},
      {"id": "ALPHA", "type": "numeric"},
      {"id": "SHARPE_RATIO", "type": "numeric"},
      {"id": "LIQUID_ASSETS_PERCENT", "type": "numeric"},
      {"id": "STOCK_MARKET_EXPOSURE", "type": "numeric"},
      {"id": "FOREIGN_EXPOSURE", "type": "numeric"},
      {"id": "FOREIGN_CURRENCY_EXPOSURE", "type": "numeric"},
      {"id": "MANAGING_CORPORATION_LEGAL_ID", "type": "numeric"},
      {"id": "CURRENT_DATE", "type": "text"}
    ],
    "_links": {
      "start": "/api/3/action/datastore_search?resource_id=a30dcbea-a1d2-482c-ae29-8f781f5025fb",
      "next": "/api/3/action/datastore_search?resource_id=a30dcbea-a1d2-482c-ae29-8f781f5025fb&offset=32000"
    },
    "total": 24568,
    "total_was_estimated": false
  }
}
```

## Data format for saving

### File

- **One file for all three datasets:** `app/public/pension-data/pension-products.json`, about 0.8 MB, or about 110 KB gzip-compressed, which is small enough for the browser to load in one request.
- **Encoding and layout:**
  - UTF-8 without BOM.
  - Hebrew is stored as is, not `\u`-escaped (escaping would add about 42%).
  - Compact JSON with no indentation, ending with one newline.
- **Deterministic: the same input must give a byte-identical file.**
  - Keys appear in the order of the tables below.
  - Tracks are sorted by `id`. Keys of `companies` and `pensionFunds` are in ascending numeric order.
  - Numbers are copied exactly as received: no rounding and no unit conversion.
  - The only timestamps are the per-dataset `updatedAt` values, which change only when that dataset's content changes.

### Structure

```text
{
  schemaVersion: 1,
  source:   { publisher, site },
  units:    { amounts, returns, fees },             // fixed text, see the example
  datasets: {
    gemelNet | pensiaNet | bituachNet: {
      package, resourceIds,                          // from the configuration
      updatedAt,                                     // UTC "YYYY-MM-DDTHH:MM:SSZ"; changes only when this section's content changes
      newestMonth,                                   // YYYYMM; every single value of a track is for this month
      months: [12 × YYYYMM, oldest first],
      companies:    { "<legal id>": { name, controllingCorporation } },
      pensionFunds: { "<fund id>": { name } },        // pensiaNet only
      tracks: [ { …track fields… } ]                  // only tracks reporting in newestMonth, sorted by id
    }
  }
}
```

### Track fields

Every key is always present; a missing value is `null`. All values except `monthlyYield` and the actuarial pair come from the track's row for `newestMonth`.

| JSON key | Source field | In | Type | Meaning, unit |
|---|---|---|---|---|
| `id` | `FUND_ID` | all | integer | track number, unique within its dataset only |
| `name` | `FUND_NAME` | all | string | cleaned, see rules |
| `classification` | `FUND_CLASSIFICATION` | all | string | product type in Gemel-Net; new or general fund in Pension-Net; policy issue period in Bituach-Net |
| `managerId` | `MANAGING_CORPORATION_LEGAL_ID` (G, P) or `PARENT_COMPANY_LEGAL_ID` (B) | all | string of digits | company registration number (ח.פ.); key into `companies` |
| `pensionFundId` | `PARENT_COMPANY_ID` | P | string of digits | the pension fund the track belongs to; key into `pensionFunds` |
| `targetPopulation` | `TARGET_POPULATION` | G | string | `כלל האוכלוסיה` means open to everyone; other values are limited to one sector or employer |
| `specialization` | `SPECIALIZATION` | G | string | main investment type, 13 values |
| `subSpecialization` | `SUB_SPECIALIZATION` | G | string | secondary type, 33 values |
| `inceptionDate` | `INCEPTION_DATE` | G, P | `"YYYY-MM-DD"` or null | the time part is dropped |
| `totalAssets` | `TOTAL_ASSETS` | all | number or null | ₪ millions |
| `managementFee` | `AVG_ANNUAL_MANAGEMENT_FEE` | all | number or null | % of assets per year, average actually charged; changes only in the January report |
| `depositFee` | `AVG_DEPOSIT_FEE` | all | number or null | % of each deposit; both `null` and `0` occur, keep them as published |
| `yearToDateYield` | `YEAR_TO_DATE_YIELD` | all | number or null | % since January of `newestMonth`'s year |
| `yield3Years` | `YIELD_TRAILING_3_YRS` | all | number or null | cumulative % over 36 months |
| `yield5Years` | `YIELD_TRAILING_5_YRS` | all | number or null | cumulative % over 60 months |
| `standardDeviation` | `STANDARD_DEVIATION` | all | number or null | over 60 months, as published |
| `sharpeRatio` | `SHARPE_RATIO` | all | number or null | over 60 months |
| `stockExposure` | `STOCK_MARKET_EXPOSURE` | all | number or null | **₪ millions**, not % |
| `foreignExposure` | `FOREIGN_EXPOSURE` | all | number or null | **₪ millions**; can be larger than `totalAssets` |
| `foreignCurrencyExposure` | `FOREIGN_CURRENCY_EXPOSURE` | all | number or null | **₪ millions** |
| `actuarialAdjustment` | `ACTUARIAL_ADJUSTMENT` | P | number or null | %; the latest non-null value within `months` (reported quarterly, months late) |
| `actuarialAdjustmentMonth` | `REPORT_PERIOD` of that value | P | integer or null | e.g. `202606` |
| `monthlyYield` | `MONTHLY_YIELD` | all | array of number or null | %; `monthlyYield[i]` belongs to `months[i]`; `null` when there is no row or no value that month |

G = gemelNet, P = pensiaNet, B = bituachNet. A key not listed for a dataset must not appear in it.

### Company and pension-fund fields

| Object | JSON key | Source field | Notes |
|---|---|---|---|
| `companies["<managerId>"]` | `name` | `MANAGING_CORPORATION` (G, P) or `PARENT_COMPANY_NAME` (B) | each legal id had exactly one name over the 12 months |
| | `controllingCorporation` | `CONTROLLING_CORPORATION` (G, P); `null` for B | constant per managing company. Useful for grouping by owner later |
| `pensionFunds["<pensionFundId>"]` (P only) | `name` | `PARENT_COMPANY_NAME` | 18 funds; each has one managing company and one classification |

Include only the companies and funds that the section's tracks reference.

### Fields not saved

| Source field | Why |
|---|---|
| `_id`, `CURRENT_DATE` | technical: the row counter and the upload date. They are requested only for checks |
| `REPORT_PERIOD` | stored once per dataset as `months` and `newestMonth` |
| `AVG_ANNUAL_YIELD_TRAILING_3YRS`, `AVG_ANNUAL_YIELD_TRAILING_5YRS` | can be recalculated from the cumulative values; the formula is in Notes for later steps |
| `DEPOSITS`, `WITHDRAWLS`, `INTERNAL_TRANSFERS`, `NET_MONTHLY_DEPOSITS` | money flowing in and out; not needed to compare offers |
| `LIQUID_ASSETS_PERCENT` | describes the fund's own assets and is easily misread as "when can I withdraw" |
| `ALPHA` | hard to explain; the benchmark is not documented |
| `PARENT_COMPANY_ID` (Bituach-Net only) | the insurer's licence number; the legal id is used instead |

### Rules for values

- **`null` stays `null`.**
  - Never replace it with 0.
  - Never carry a value forward from an earlier month. The only exception is `actuarialAdjustment`, which is defined as the latest reported value in the window.
- **Text cleaning**, applied to every text value:
  - Collapse runs of whitespace to one space and trim. Double spaces are common, for example in 730 Pension-Net `PARENT_COMPANY_NAME` values.
  - Replace `S1;P`, in any letter case, with `S&P`. Pension-Net delivers "S&P" this way, for example `מיטב פנסיה מקיפה עוקב מדד S1;P500` (600 occurrences in the 2024–today data, in upper or lower case).
  - Keep everything else as is, including `"` inside Hebrew abbreviations such as `בע"מ`.
- **Dates:** `INCEPTION_DATE` `"2015-12-31T00:00:00"` becomes `"2015-12-31"`.
- **Ids:** `managerId` and `pensionFundId` are numbers in the API. Convert them to strings of digits, since they are also object keys.
- **Descriptive fields** (name, classification, company, specialisation, target population, inception date): they were constant for every track over the last 12 months in all three datasets. Take them from the newest-month row.
- **Which tracks:** include only tracks with a row for `newestMonth`. Tracks that stopped reporting were closed or merged and are not offered any more.

### Blanks are normal

The builder must not treat these as errors:

| Blank | Why |
|---|---|
| fees on new tracks | in Gemel-Net none of the 58 tracks opened after 1 Jan 2025 had a fee yet; in Pension-Net some young tracks already have one |
| `yearToDateYield` | the track started after 1 January |
| `yield3Years`, `yield5Years`, `standardDeviation`, `sharpeRatio` | they appear after about 36 months (3-year figure) or about 60 months (the others). In 2026-10 the 5-year figures were blank for 37% of Gemel-Net, 50% of Pension-Net and 35% of Bituach-Net tracks |
| `depositFee` | empty for every study fund (245 tracks) and every central severance fund (53 tracks) |
| `monthlyYield` for 2026-10 | missing for 20 Gemel-Net tracks: 9 yield-guaranteed tracks (`SPECIALIZATION` = `מבטיח תשואה`), 7 old central severance funds and 4 brand-new tracks |
| `actuarialAdjustment` | published once a quarter and late: on 4 Dec 2026 the newest value was for 2026-06 |

### Example

The example below is pretty-printed for reading; the real file is compact. It uses real values, with one or two tracks per dataset:
- Pension-Net 15840 is a young track and shows the nulls.
- Gemel-Net 103 and Bituach-Net 103 show that the same id is used by unrelated tracks in different datasets.

```json
{
  "schemaVersion": 1,
  "source": {
    "publisher": "רשות שוק ההון, ביטוח וחיסכון (Capital Market, Insurance and Savings Authority)",
    "site": "https://data.gov.il"
  },
  "units": {
    "amounts": "ILS millions (totalAssets and the three exposure fields)",
    "returns": "percent, nominal, gross (before management fees)",
    "fees": "percent (managementFee: of assets per year; depositFee: of each deposit)"
  },
  "datasets": {
    "gemelNet": {
      "package": "gemelnet",
      "resourceIds": ["a30dcbea-a1d2-482c-ae29-8f781f5025fb"],
      "updatedAt": "2026-12-04T06:21:07Z",
      "newestMonth": 202610,
      "months": [202511, 202512, 202601, 202602, 202603, 202604, 202605, 202606, 202607, 202608, 202609, 202610],
      "companies": {
        "512065202": {
          "name": "מיטב גמל ופנסיה בע\"מ",
          "controllingCorporation": "מיטב דש השקעות בע\"מ"
        }
      },
      "tracks": [
        {
          "id": 103,
          "name": "מיטב גמל לבני 50 עד 60",
          "classification": "תגמולים ואישית לפיצויים",
          "managerId": "512065202",
          "targetPopulation": "כלל האוכלוסיה",
          "specialization": "מדרגות",
          "subSpecialization": "50-60",
          "inceptionDate": "1970-01-01",
          "totalAssets": 25969.87,
          "managementFee": 0.53,
          "depositFee": 0.05,
          "yearToDateYield": 6.68,
          "yield3Years": 47.99,
          "yield5Years": 44.22,
          "standardDeviation": 5.85,
          "sharpeRatio": 1,
          "stockExposure": 12545.65,
          "foreignExposure": 12862.27,
          "foreignCurrencyExposure": 5236.31,
          "monthlyYield": [1.05, 1.19, 2.08, 0.73, -2.49, 3.95, 1.82, -0.46, -0.48, 1.68, 0.03, -0.23]
        }
      ]
    },
    "pensiaNet": {
      "package": "pensia-net",
      "resourceIds": ["6d47d6b5-cb08-488b-b333-f1e717b1e1bd"],
      "updatedAt": "2026-12-04T06:21:07Z",
      "newestMonth": 202610,
      "months": [202511, 202512, 202601, 202602, 202603, 202604, 202605, 202606, 202607, 202608, 202609, 202610],
      "companies": {
        "512065202": {
          "name": "מיטב גמל ופנסיה בע\"מ",
          "controllingCorporation": "מיטב דש השקעות בע\"מ"
        },
        "513173393": {
          "name": "אלטשולר שחם גמל ופנסיה בע\"מ",
          "controllingCorporation": "אלטשולר שחם פיננסים בע\"מ"
        }
      },
      "pensionFunds": {
        "163": {
          "name": "מיטב פנסיה מקיפה"
        },
        "1328": {
          "name": "אלטשולר שחם פנסיה מקיפה"
        }
      },
      "tracks": [
        {
          "id": 1589,
          "name": "מיטב פנסיה מקיפה עוקב מדדי מניות",
          "classification": "קרנות חדשות",
          "managerId": "512065202",
          "pensionFundId": "163",
          "inceptionDate": "2015-12-31",
          "totalAssets": 6070.76,
          "managementFee": 0.11,
          "depositFee": 1.25,
          "yearToDateYield": 11.43,
          "yield3Years": 72.96,
          "yield5Years": 90.41,
          "standardDeviation": 11.92,
          "sharpeRatio": 0.97,
          "stockExposure": 4229.56,
          "foreignExposure": 4229.56,
          "foreignCurrencyExposure": 101.38,
          "actuarialAdjustment": 0.02,
          "actuarialAdjustmentMonth": 202606,
          "monthlyYield": [-0.84, 0.91, 2.57, -1.77, -4.31, 9.9, 6.21, -0.46, -3.4, 3.34, 1.87, -2.18]
        },
        {
          "id": 15840,
          "name": "אלטשולר שחם פנסיה מקיפה עוקב מדדים למקבלי קצבה",
          "classification": "קרנות חדשות",
          "managerId": "513173393",
          "pensionFundId": "1328",
          "inceptionDate": "2026-03-26",
          "totalAssets": 16.89,
          "managementFee": null,
          "depositFee": null,
          "yearToDateYield": null,
          "yield3Years": null,
          "yield5Years": null,
          "standardDeviation": null,
          "sharpeRatio": null,
          "stockExposure": 7.56,
          "foreignExposure": 11.53,
          "foreignCurrencyExposure": 7.74,
          "actuarialAdjustment": -0.08,
          "actuarialAdjustmentMonth": 202606,
          "monthlyYield": [null, null, null, null, null, null, 0, 3.69, -0.84, 1.29, 2.65, -0.43]
        }
      ]
    },
    "bituachNet": {
      "package": "insurance",
      "resourceIds": ["c6c62cc7-fe02-4b18-8f3e-813abfbb4647"],
      "updatedAt": "2026-12-04T06:21:07Z",
      "newestMonth": 202610,
      "months": [202511, 202512, 202601, 202602, 202603, 202604, 202605, 202606, 202607, 202608, 202609, 202610],
      "companies": {
        "520023185": {
          "name": "הפניקס חברה לביטוח בע\"מ",
          "controllingCorporation": null
        }
      },
      "tracks": [
        {
          "id": 103,
          "name": "הפניקס-אקסלנס אינווסט תיק מנוהל אג\"ח 2",
          "classification": "פוליסות שהונפקו החל משנת 2004",
          "managerId": "520023185",
          "totalAssets": 159.55,
          "managementFee": 1,
          "depositFee": null,
          "yearToDateYield": 3.16,
          "yield3Years": 25.62,
          "yield5Years": 20,
          "standardDeviation": 3.6,
          "sharpeRatio": 0.36,
          "stockExposure": 21.55,
          "foreignExposure": 17.14,
          "foreignCurrencyExposure": 17.22,
          "monthlyYield": [0.52, 0.5, 1.1, -0.07, -1.06, 1.63, 1.03, 0.28, 0.3, 0.14, -0.06, -0.15]
        }
      ]
    }
  }
}
```

**Size check:** built from the real 2026-10 data, the full file holds 1,262 tracks and is 785 KB compact (about 107 KB gzip-compressed) and passes the JSON Schema in [Appendix A](#appendix-a--json-schema-of-pension-productsjson).

## Daily update logic

### Configuration

```text
DATASETS
  gemelNet    package=gemelnet     resourceIds=[a30dcbea-a1d2-482c-ae29-8f781f5025fb]
  pensiaNet   package=pensia-net   resourceIds=[6d47d6b5-cb08-488b-b333-f1e717b1e1bd]
  bituachNet  package=insurance    resourceIds=[c6c62cc7-fe02-4b18-8f3e-813abfbb4647]
WINDOW_MONTHS     = 12    # months kept in the file
COMPLETE_RATIO    = 0.9   # the newest month counts as complete if it has >= 90% of the previous month's tracks
MIN_TRACKS_RATIO  = 0.8   # reject a rebuilt dataset that has < 80% of the tracks it had before
HASH_HORIZON_DAYS = 7     # days of predicted hashes; also forces a full re-check at least once a week
STALE_UPLOAD_DAYS = 3     # warn when the catalogue's last_modified is older than this
STALE_MONTHS      = 3     # warn when newestMonth is more than this many months before the current month
OUTPUT            = app/public/pension-data/pension-products.json, pension-products.state.json
FORCE             = env var / workflow_dispatch input (force_pension_refresh) / --force CLI flag
```

`resourceIds` is a list so that, if the publisher splits the data again, the new resource id can be added. Rows from all listed resources are merged.

`COMPLETE_RATIO` is conservative. Over the last 13 months, the number of Pension-Net and Bituach-Net tracks never fell by more than 3.3% from one month to the next; the largest drop was Pension-Net in 2026-07.

### State file (`pension-products.state.json`)

Example: the real values for Bituach-Net on 4 Dec 2026. The other datasets have the same shape.

```json
{
  "schemaVersion": 1,
  "datasets": {
    "bituachNet": {
      "packageResourceIds": ["388992c7-0280-48d8-b147-13e636bd804d", "584e6b69-174f-46c9-b8db-03925b4c68c6", "672090ba-7893-4496-a07c-dc7e822cbf18", "c6c62cc7-fe02-4b18-8f3e-813abfbb4647"],
      "resources": {
        "c6c62cc7-fe02-4b18-8f3e-813abfbb4647": {
          "hash": "e91488ebf5c8f47d7b0b0cf04f3b0399",
          "lastModified": "2026-12-04T05:00:38.002802",
          "stampDate": "2026-12-04",
          "expectedHashes": ["e91488ebf5c8f47d7b0b0cf04f3b0399", "b38505257613a1dd45e6caea4bab2959", "f83de712cd083036af4e2f42418bb8ca", "9b3949307daf9edb6c02434f419ebc64", "aee63f64160d5fe50e03c786f562c1ec", "8d84c265284465b93e314da786318d2a", "185972e5162fbb22f9aa20c7d2696bdd", "b92d9437eadcd22dbbac6c2a27ec4f4f"]
        }
      }
    }
  }
}
```

- `packageResourceIds`: the sorted ids of all resources in the package at the last successful download.
- `hash`, `lastModified`: the catalogue values at the last successful download. They are for information only.
- `stampDate`: the date part of `CURRENT_DATE` in that download.
- `expectedHashes`: the MD5s the catalogue will show if only the date stamp changes, for `stampDate` plus 0 to `HASH_HORIZON_DAYS` days. An empty list means "no prediction": the next run downloads.

### Steps

Run steps A–F for each dataset in the order `gemelNet`, `pensiaNet`, `bituachNet`. "Keep as is" means keep the previous section **and** the previous state entry for that dataset, then move on to the next dataset.

**A. Read the catalogue** with `package_show?id=<package>`.
- If the request fails: warning, keep as is.
- If a configured resource id is missing: error, keep as is.
- If the set of resource ids differs from `packageResourceIds`: warning "files reorganised – check whether a new resource must be added to resourceIds". Continue.
- If the `last_modified` of a configured resource is older than `STALE_UPLOAD_DAYS`: warning. Continue.

**B. Pre-check.** Skip this step when `FORCE` is set, when the data file has no section for this dataset, or when its `schemaVersion` or window length differs from the configuration.
- The dataset is unchanged when every configured resource passes:
  - its `hash` is non-empty and is listed in that resource's `expectedHashes`; or
  - its `hash` is empty and `last_modified` equals the stored `lastModified`.
- If unchanged: log a line such as `gemelNet: no change (stamp 2026-12-05)` and go to the next dataset. Nothing is downloaded.

**C. Fetch rows** from every configured resource with the two requests in [To retrieve dataset](#to-retrieve-dataset), then merge them.
1. `newest` is the largest newest month across the configured resources.
2. Fetch the 13 consecutive months ending at `newest`.
3. Validate the rows as described in [Validation and error handling](#validation-and-error-handling). If they fail, keep as is.

**D. Build the section** by following [Data format for saving](#data-format-for-saving).
1. **Newest month.** Let `M` be the largest `REPORT_PERIOD` received. If `M` has fewer than `COMPLETE_RATIO` × the tracks of `M−1`, it is probably still being published: log a warning and use `M−1` as `newestMonth`.
2. **Window.** `months` is the `WINDOW_MONTHS` months ending at `newestMonth`, oldest first. A month inside the window with no rows at all gets a warning, and the build continues with nulls.
3. **Fill the fields** as described in [Data format for saving](#data-format-for-saving).
4. **Sanity checks against the previous file:**
   - if `newestMonth` is earlier than the previous file's: warning, keep as is;
   - if the track count is below `MIN_TRACKS_RATIO` × the previous count: error, keep as is;
   - if `newestMonth` is more than `STALE_MONTHS` months before the current month: warning only.

**E. Predict the next days' hashes**, for each configured resource with a non-empty `hash`:

```text
csv = GET normalizeDataGovCsvUrl(resource.url)  # raw Windows-1255 bytes, do not decode; rewrite e.data.gov.il -> data.gov.il
if len(csv) != resource.size or md5hex(csv) != resource.hash:
    expected = []                               # the publisher was mid-upload; the next run downloads again
else:
    line  = 2nd line of csv (first data row), trailing "\r" removed
    match = regex  ([0-9]{4}-[0-9]{2}-[0-9]{2})T00:00:00"?$  on line     # CURRENT_DATE is the last column
    if no match or match.date != date part of CURRENT_DATE received in step C:
        expected = []                           # the CSV and the API rows come from different uploads
    else:
        expected = [ md5hex( replace_all(csv, match.date + "T00:00:00", (match.date + i days) + "T00:00:00") )
                     for i in 0 .. HASH_HORIZON_DAYS ]                 # expected[0] equals resource.hash
```

- **Never blocks the update:** if anything in this step fails, set `expected = []`, log a notice and carry on.
- **Why the date check matters:** expected hashes taken from a newer upload than the saved rows could hide a real change until the next one.
- **Why only 7 days:** a quiet dataset is still fully re-checked once a week, which corrects any rare miss.
- **Speed:** the 8 MD5s over the 9.1 MB Gemel-Net CSV take well under a second.

**F. Record.** Replace the dataset's section in memory, and update its state entry: `packageResourceIds`, `hash`, `lastModified`, `stampDate` and `expectedHashes`.

### Writing the files

After all three datasets are processed:

1. **Compare each section** with the previous file's section, ignoring `updatedAt`.
   - Same: keep the previous section exactly, including its `updatedAt`.
   - Different: set `updatedAt` to the current UTC time.
2. **Write only what changed:**
   - Write `pension-products.json` only if its bytes changed.
   - Write the state file only if it changed.
   - Save the Actions cache only when at least one file changed (`changed == 'true'`).
3. **All three sections are required.** On the very first run, if any dataset fails, write neither file and report the error.

## Validation and error handling

| Situation | Action |
|---|---|
| Network error, HTTP 429 or 5xx after retries | warning; keep as is |
| Other HTTP error, `success: false`, or a requested field rejected (the format changed) | error; keep as is |
| Rows received ≠ `result.total` | error; keep as is |
| A value has the wrong type (number expected but text received, `REPORT_PERIOD` not `YYYYMM`) | error; keep as is |
| More than one `CURRENT_DATE` value in a download | warning (probably mid-upload); keep as is |
| Duplicate (`FUND_ID`, `REPORT_PERIOD`) | warning; keep the row with the highest `_id` (none existed on 4 Dec 2026) |
| Newest month looks partly published | warning; use the month before (step D1) |
| Track count below 80% of the previous file's | error; keep as is |
| `newestMonth` earlier than the previous file's | warning; keep as is |
| `newestMonth` more than 3 months old | warning |
| Configured resource id missing from the package | error; keep as is |
| The package's resource list changed | warning: a new split is likely, so check `resourceIds` |
| `last_modified` older than 3 days | warning: the publisher stopped its daily uploads |
| CSV download, size, MD5 or stamp problem (step E) | notice; `expectedHashes = []` |

**Reporting:**
- Use GitHub Actions annotations (`::warning::`, `::error::`) and write one summary line per dataset (no change, updated to month X with N tracks, or kept as is because …).
- Exit with a non-zero code if any error occurred.
- The pension step must never stop the other caching steps or deployment (`continue-on-error: true`).

## Integration with the existing GitHub Action

- **Where:** `.github/workflows/deploy.yml`, alongside `stock-data` (restores `app/public/pension-data` from Actions cache, runs `npm run pension-data` on schedule / cache miss / `force_pension_refresh`, saves cache only if changed, warns on failure without blocking Pages deployment).
- **When:** daily at `37 5 * * *` (05:37 UTC, after `data.gov.il`'s ~05:00 UTC upload).
- **Force refresh:** `workflow_dispatch` boolean input `force_pension_refresh`, `FORCE=true` env var, or `--force` CLI flag.
- **Debugging:** optional `--raw-dir <dir>` CLI flag saves raw downloaded responses locally.

## Acceptance criteria and tests

1. **Golden file.** Fixture rows for a few tracks over 13 months produce the expected section. Shuffling the input rows gives a byte-identical file. *(Covered in `build.test.ts`.)*
2. **Nulls.** A track like Pension-Net 15840 is written with `null` fees, year-to-date, 3- and 5-year figures, standard deviation and Sharpe, and with leading `null`s in `monthlyYield`. None of them becomes 0. *(Covered in `build.test.ts`.)*
3. **Text cleaning.** Double spaces collapse to one. `…מדד S1;P500` becomes `…מדד S&P500`, and `…מדד s1;p 500` becomes `…מדד S&P 500`. *(Covered in `build.test.ts`.)*
4. **Partial month.** When the newest month has fewer than 90% of the previous month's tracks, `newestMonth` is the previous month and `months` shifts back by one. *(Covered in `build.test.ts`.)*
5. **Actuarial adjustment.** Each Pension-Net track gets the latest non-null value in the window and its month. On the 4 Dec 2026 data that is 2026-06, for 291 of 293 tracks; the other 2 have `null`. *(Covered in `build.test.ts`.)*
6. **Hash prediction**, using the Bituach-Net CSV downloaded on 4 Dec 2026 (`1,722,279` bytes, MD5 `e91488ebf5c8f47d7b0b0cf04f3b0399`):
   - replacing `2026-12-04T00:00:00` with `2026-12-03T00:00:00` gives `c8839780662fdd90bf7b42e629159b98`, the real 3 Dec catalogue hash;
   - replacing it with `2026-12-05T00:00:00` gives `b38505257613a1dd45e6caea4bab2959`. *(Verified live & covered in `hash.test.ts`.)*
7. **Update cycle with mocked HTTP:** *(All 6 steps covered in `sync.test.ts`.)*
   1. The first run builds both files.
   2. The next day the catalogue hash equals `expectedHashes[1]`: only the 3 catalogue requests are made and no file changes.
   3. One corrected value: only that dataset's section and its `updatedAt` change.
   4. CSV MD5 ≠ catalogue hash: the data is still updated, and `expectedHashes` is `[]`.
   5. API error: the previous section and state are kept, with a warning.
   6. The package resource list changes: warning.
8. **Output checks:** *(Covered in `schemaValidator.ts` + `build.test.ts`.)*
   - validates against the JSON Schema in Appendix A;
   - `monthlyYield.length == months.length` for every track;
   - `id`s are unique within each dataset;
   - every `managerId` and `pensionFundId` exists in `companies` or `pensionFunds`.
9. **First real run**, manual, from GitHub:
   - reaches `data.gov.il`;
   - produces about 768, 293 and 201 tracks;
   - file is about 0.8 MB.

## Notes for later steps (not part of Step 1)

- **Exposure as a share:** `stockExposure ÷ totalAssets × 100`. Foreign exposure can exceed 100%.
- **Annualised return over n years:** `((1 + yieldNYears/100)^(1/n) − 1) × 100`. Rounded to 2 decimals, this reproduced all 8,923 published `AVG_ANNUAL_YIELD_TRAILING_*` values exactly.
- **Rolling 12-month return:** `(Π(1 + monthlyYield[i]/100) − 1) × 100`, only when all 12 values are present.
- **Year-to-date:** compounding `monthlyYield` from January reproduces `yearToDateYield` within 0.005.
- **Gross returns:** returns are before management fees. A rough net yearly figure subtracts `managementFee`; say so in the UI.
- **Compare like with like:**
  - compare within a dataset and `classification`, and in Gemel-Net also `specialization` / `subSpecialization`;
  - leave tracks whose `targetPopulation` is not `כלל האוכלוסיה` out of "what can I join".
- **Blanks:** label them (for example "new track – not enough history") instead of hiding or ranking those tracks.
- **Later lookups:** brand grouping across datasets and a single investment-type label need a small lookup table.
- **Attribution:** check the `data.gov.il` terms of use for attribution wording.

---

## Phase 2 research & design findings (Account linking, cross-checks & Deal Finder)

*Researched 5 Dec 2026 against the existing app (`app/src/types/index.ts`, `app/src/domain/clearingHouseImport/`, `app/src/domain/portfolioBreakdown.ts`, `app/src/domain/sourceCosts.ts`), live `pension-products.json` (2026-10), and structural verification on real Mislaka XML samples (`PNN`, `PNO`, `KGM`, and `ING`). Evidence tags follow `docs/clearing-house-import-analysis.md`: **[V]** verified, **[I]** inferred, **[?]** not yet verified.*

### 1. Deterministic Auto-Match on Mislaka XML Import

#### 30-digit CMA track code layout **[V]**

In Mislaka XML reports, `<KOD-MASLUL-HASHKAA>` inside `<PerutMasluleiHashkaa>` uses a fixed 30-digit Capital Market Authority (CMA) code that maps directly to `pension-products.json`:

```text
[ digits 1–9: managerId ] [ digits 10–23: parent/kupa ID (zero-padded) ] [ digits 24–30: track.id (zero-padded) ]
```

Synthetic examples using public catalogue tracks from the example above:
- **New Pension Fund (`PNN`, `SUG-MUTZAR=2` → `pensiaNet`) [V]:**
  `512065202` `00000000000163` `0001589` → `managerId="512065202"`, `pensionFundId="163"`, `track.id=1589` (`מיטב פנסיה מקיפה עוקב מדדי מניות`).
- **Study / Provident Fund (`KGM`, `SUG-MUTZAR=4` / `3` → `gemelNet`) [V]:**
  `512065202` `00000000000<kupa>` `0000103` → `managerId="512065202"`, `track.id=103` (`מיטב גמל לבני 50 עד 60`).
- **Insurance Savings / Managers Insurance (`ING`/`BIT`, `SUG-MUTZAR=1` → `bituachNet`) [V]:**
  - Regular post-2004 and newer named pre-2004 tracks: exact match `track.id === Number(suffix7)` with `track.managerId === managerId`.
  - Legacy participating policies (*משתתפות ברווחים*, 1990–1991 / 1992–2003 / 2004+): Mislaka sets the 14-digit middle to zeros and puts the 2-digit CMA participating sub-code in the 7-digit suffix (`0000010` = `קרן ח'`, `0000011` = `קרן ט'` [1990–1991], `0000012` = `קרן י'` [1992–2003], `0000013` = `קרן י' חדשה` [2004+]). In `bituachNet`, each insurer prefixes that sub-code with its CMA insurer prefix (`<insurerPrefix> * 1000 + <subCode>`), so `track.managerId === managerId && track.id >= 1000 && track.id % 1000 === Number(suffix7)` uniquely matches 20/20 participating tracks across all insurers and can be cross-checked against policy join year.
- **Other 30-digit fields observed [V]:** `<KOD-MEZAHE-KOPA-MAAVIRA>` (transfer source, with `0000000` track suffix) and `<MISPAR-KISUI-BE-YATZRAN>` follow the same 9 + 14 + 7 layout.

#### Matching tiers & verified XML edge cases

1. **Short-circuit Old Pension Funds (`PENSIA-VATIKA-O-HADASHA === 1`) [V]:**
   - `pensiaNet` contains **only** `קרנות חדשות` and `קרנות כלליות`; old defined-benefit pension funds (`קרנות ותיקות`, e.g., `PNO` XMLs) do not exist in `pension-products.json`, have no `<PerutMasluleiHashkaa>` / `<KOD-MASLUL-HASHKAA>` blocks, and report `0%` fees.
   - Auto-match must **immediately skip** old pension funds (never fall back to fuzzy provider-name matching, which would falsely link to the same provider's New or General pension fund) and suppress missing-track / closed-track / zero-fee alerts.
2. **Tier 1 — Exact 30-digit match:**
   - Parse `<KOD-MASLUL-HASHKAA>` → look up `(dataset, Number(suffix7))` and cross-check `managerId` (and `pensionFundId` for `pensiaNet`).
   - Persist the composite key `(dataset, trackId)` on `PensionAccount` (the existing `fundId` field is currently a plain string; recall `FUND_ID` is only unique *within* a dataset).
3. **Tier 2 — Assisted picker / fuzzy fallback:**
   - Used for manual entry, older accounts without `KOD-MASLUL-HASHKAA`, or closed/merged tracks absent from `newestMonth`. Filter candidates by `managerId` / provider + `productCategory` and let the user pick.
4. **Deduplicating `PerutMasluleiHashkaa` & handling `KOD-SUG-MASLUL` [V]:**
   - Real `KGM` and `ING` reports emit multiple `<PerutMasluleiHashkaa>` rows with the **same** `<KOD-MASLUL-HASHKAA>` (one per `<KOD-SUG-HAFRASHA>`, e.g., `1`/`2`/`3`/`4` on `ING` or employee `8` and employer `9` on `KGM`).
   - Some active study-fund reports mark all track rows with `<KOD-SUG-MASLUL>2</KOD-SUG-MASLUL>` (deposits) rather than `1` (accumulation). Auto-match should prefer role `1`, fall back to role `2`, and deduplicate by `(dataset, trackId)` (summing balances when an account genuinely splits across multiple tracks).

#### Data-model gaps surfaced by XML verification

- **Old pension fund marker not persisted after import [V]:** In `app/src/domain/clearingHouseImport/mapReport.ts`, `PENSIA-VATIKA-O-HADASHA === 1` raises an import-time `oldPensionFund` info warning, then saves `productCategory: "generalPension"` and `legacyPolicyModel: null`. Once saved, the app loses the distinction and a Deal Finder would mistake a paid-up old pension fund for a transferable frozen general pension. **Required fix:** persist an explicit marker (e.g., `"oldPensionFund"` in `LegacyPolicyModel` or a dedicated flag/category).
- **Discount expiry & all-in annual cost available in XML [V]:**
  - `<MivneDmeiNihul>/<PerutMivneDmeiNihul>` carries `<KAYEMET-HATAVA>`, `<ACHOZ-HATAVA>`, and `<TAARICH-SIUM-HATAVA>` (fee-discount end date). Capturing `feeDiscountEndDate` lets the app warn users before a negotiated fee reverts toward the statutory cap.
  - `<PerutMasluleiHashkaa>` carries `<SHIUR-ALUT-SHNATIT-ZPUIA-LMSLUL-HASHKAH>` (expected total annual cost = management fee + direct investment expenses *הוצאות ישירות*), which helps surface hidden investment expenses alongside `managementFee`.
- **Active loan flag (`<YESH-HALVAA-BAMUTZAR>`) [V]:** An active loan on a study/provident fund blocks external provider transfers (*ניוד*) until repaid and should be checked before suggesting a transfer.

---

### 2. Account Cross-Checks & Portfolio Enrichment

Once a `PensionAccount` is linked to `(dataset, trackId)` in `pension-products.json`:

1. **Fee benchmark vs track average:**
   - Compare the user's `feeFromAccumulationPercent` and `feeFromDepositPercent` against the track's published `managementFee` and `depositFee` (distinguishing `null` = not applicable/not reported from `0%`).
   - **Profit-sharing fee caveat (`bituachNet` participating funds) [V]:** For 1990–1991 and 1992–2003 participating policies (`קרן ח'/ט'/י'`), `bituachNet`'s published `managementFee` includes the effective **15% variable profit-sharing fee** collected that year on top of the fixed ~0.6% fee, whereas Mislaka reports the fixed fee separately from `profitSharingFeePercent`. Do **not** compare fixed-only `feeFromAccumulationPercent` directly against `bituachNet`'s combined `managementFee` on participating policies; display an explanatory profit-sharing fee note instead.
   - **Cross-account same-track spread [V]:** When a user holds two or more accounts in the **exact same `(dataset, trackId)` at the same provider** with different balance fees, surface a zero-friction alert to request matching the lower rate (or consolidating if appropriate).
2. **Date-aligned YTD return sanity check [V]:**
   - Mislaka XMLs often carry an earlier valuation month (`TAARICH-ERECH-TZVIROT`) than `pension-products.json`'s `newestMonth`.
   - Do **not** compare `<SHEUR-TSUA-NETO>` directly against `yearToDateYield` when months differ. Instead, compound `monthlyYield[]` from January through the XML's valuation month (gross) and subtract the prorated annual balance fee (`annualFee × months / 12`) to validate net YTD (noting that ongoing monthly deposits cause money-weighted vs time-weighted divergence).
3. **Closed / merged track detection:**
   - If a linked `(dataset, trackId)` is missing from `newestMonth`, flag it as potentially closed/merged and prompt review.
4. **Actuarial balance transparency (`pensiaNet`):**
   - Display `actuarialAdjustment` and `actuarialAdjustmentMonth` alongside yields for comprehensive pension funds, since mutual insurance surplus/deficit directly alters net member return.
5. **Look-through exposure & volatility:**
   - Enrich portfolio asset allocation (`portfolioBreakdown.ts`) with actual `stockExposure / totalAssets`, `foreignExposure / totalAssets`, and `foreignCurrencyExposure / totalAssets` (noting foreign exposure can exceed 100%).
   - Surface 60-month `standardDeviation` and `sharpeRatio` next to the user's return assumptions as a realism check (clearly labeling blanks on tracks younger than 36/60 months).
6. **Category / classification sanity check:**
   - Flag mismatches if a linked track's `classification` disagrees with the account's `productCategory` (e.g., `קרנות כלליות` vs `newComprehensivePension`, or `קרנות השתלמות` vs `providentFund`).

---

### 3. Portfolio Deal Finder — Switchability & Regulatory Guardrails

Comparing yield and fees across Israeli pension products requires a **Switchability & Friction Gate** so the app never suggests transfers that destroy irreplaceable rights or trigger avoidable taxes.

#### Three-tier switchability classification

| Tier | Accounts included | Allowed recommendations | Key Israeli rules & risks |
|---|---|---|---|
| **Locked (Do not transfer)** | • Already paying an annuity<br>• **Old Pension Funds (`קרנות ותיקות`)**<br>• Policies with a **guaranteed conversion factor** (`hasGuaranteedFactor`, e.g., pre-2013 *ביטוח מנהלים*)<br>• Legacy guaranteed-yield / *עדיף* / *משתתף ברווחים* (`legacyPolicyModel` ≠ `none`)<br>• **`financialSavingsPolicy` (*פוליסת חיסכון*)** for external moves | • **Old pension / paying annuity:** exclude from yield/fee comparisons completely.<br>• **Guaranteed factor:** allow fee negotiation & internal track checks only; never push external transfer blindly (optional educational break-even: fee savings vs guaranteed coefficient value).<br>• **`financialSavingsPolicy`:** internal track changes only (external switch triggers **25% real capital-gains tax**). | Moving out of an old pension fund or guaranteed-factor policy permanently destroys defined-benefit *תקנון* rights or the locked annuity coefficient (*מקדם קצבה מובטח*). |
| **Amber (Transferable with underwriting friction)** | • Active contributing **New Comprehensive Pension Funds** (`newComprehensivePension`)<br>• Active **Managers Insurance** (`managersInsurance`, without guaranteed factor) carrying disability (*אובדן כושר עבודה*) or survivors (*שארים*) cover | • **Prefer zero-friction same-provider actions first:** (1) negotiate fees using published track averages / default-fund (*קרנות ברירת מחדל*) benchmarks; (2) switch investment track *within the same fund* (`pensionFundId`, no underwriting).<br>• Show external peer transfers (*ניוד*) only with an explicit underwriting & qualifying-period warning. | External transfer requires **new medical underwriting (*הצהרת בריאות*)** and resets the **60-month pre-existing condition qualifying period (*תקופת אכשרה*)** for disability/survivors coverage. |
| **Green (Clean / zero-friction)** | • **Study Funds (*קרנות השתלמות*)**<br>• **Investment Provident Funds (*קופת גמל להשקעה*)**<br>• **Provident Funds (*קופת גמל*)**<br>• Paid-up / frozen accounts with no active insurance coverage, no guaranteed factor, and not an old pension fund | • Full internal track switching **and** external provider transfer (*ניוד*) comparison.<br>• Still check for active loans (`YESH-HALVAA-BAMUTZAR`), which block *ניוד* until repaid. | Tax-free transfer preserving seniority & liquidity dates; no medical underwriting. |

#### Peer-group filtering & ranking rules

1. **Strict apples-to-apples grouping:**
   - Same `dataset` and `classification`.
   - In `gemelNet`: same `specialization` and `subSpecialization` (e.g., `כללי`, `מניות`, `עוקב מדד S&P 500`).
   - In `pensiaNet` and `bituachNet` (which lack `specialization` fields): group by inferred risk/track family (e.g., age-tier `עד 50` / `50–60` / `60+`, S&P 500, equities, bonds, or equity-exposure band from `stockExposure / totalAssets`).
2. **Exclude non-joinable & non-comparable tracks:**
   - Exclude `targetPopulation !== "כלל האוכלוסיה"` (employer/sector-restricted funds) from "available alternatives".
   - **Exclude IRA / self-managed tracks (`בניהול אישי`) [V]:** In `gemelNet`, IRA tracks are listed under `subSpecialization: "כללי"` with `0%` yields and `~0.24%–0.31%` fees; leaving them in distorts cheapest-fee and peer-yield comparisons.
   - Apply a configurable minimum AUM threshold (e.g., ≥ 100M–500M NIS) or clearly flag tiny / brand-new tracks (`yield3Years` / `yield5Years` = `null`).
3. **Separate same-provider actions from external transfers:**
   - Always rank **zero-friction same-provider actions** first (matching a lower fee you already have at the same provider, negotiating toward the track average, or switching internal tracks) before suggesting an external *ניוד*.
4. **Simulate lifetime ₪ impact instead of return-chasing:**
   - Fee reductions are guaranteed; past returns are not. Reuse the app's projection engine (`domain/`) to show the estimated **lifetime shekel gain** (at retirement / monthly pension delta) of reducing balance and deposit fees, while presenting 3-yr / 5-yr annualized returns, Sharpe ratio, and `actuarialAdjustment` as risk-adjusted context with clear gross-vs-net and past-performance disclaimers.

---

### 4. Resolved Design Decisions for Phase 2 Implementation

1. **`bituachNet` XML verification (`ING` / `SUG-MUTZAR=1`) [V]:** Verified exact 7-digit match for regular tracks plus deterministic `id >= 1000 && id % 1000 === suffix` lookup per `managerId` for legacy participating funds (`0000010`–`0000013`), together with the profit-sharing fee comparison guard.
2. **UI placement:** Embedded directly inside *My Data → Pension & Savings* (Track Picker & benchmark in account form, inline badges & Compare action in summary table, embedded Cross-Checks & Deal Finder panel + comparison modal) plus look-through exposure & alert links on the *Dashboard* and catalogue status/attribution in *Settings* (no new top-level nav route).
3. **Default minimum AUM filter:** `100` (100M NIS) by default, user-adjustable in the Deal Finder UI.
4. **Schema additions on `PensionAccount` (100% backwards-compatible via `normalizeProfile()`):**
   - `pensionProductRef: { dataset, trackId } | null`
   - `legacyPolicyModel` extended with `"oldPensionFund"`
   - `investmentAndFees.feeDiscountEndDate: string | null`
   - `investmentAndFees.expectedAllInFeePercent: number | null`
   - `hasActiveLoan: boolean`
5. **Manual-entry Track Picker UX:** Searchable track picker fills empty `providerName` and `investmentTrackName` only; published track-average fees are shown as an explicit reference with a one-click button rather than silently prefilling/overwriting fee inputs.

---

## Appendix A – JSON Schema of pension-products.json

JSON Schema draft 2020-12. It can't express that `monthlyYield` has the same length as `months`, or that every reference exists; test those separately (test 8). The machine-readable copy lives at `app/scripts/pension-data/pension-products.schema.json`.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "pension-products.schema.json",
  "title": "Cached pension product data (Gemel-Net, Pension-Net, Bituach-Net)",
  "type": "object",
  "required": [
    "schemaVersion",
    "source",
    "units",
    "datasets"
  ],
  "additionalProperties": false,
  "properties": {
    "schemaVersion": {
      "const": 1
    },
    "source": {
      "type": "object",
      "required": [
        "publisher",
        "site"
      ],
      "additionalProperties": false,
      "properties": {
        "publisher": {
          "type": "string"
        },
        "site": {
          "type": "string"
        }
      }
    },
    "units": {
      "type": "object",
      "required": [
        "amounts",
        "returns",
        "fees"
      ],
      "additionalProperties": false,
      "properties": {
        "amounts": {
          "type": "string"
        },
        "returns": {
          "type": "string"
        },
        "fees": {
          "type": "string"
        }
      }
    },
    "datasets": {
      "type": "object",
      "required": [
        "gemelNet",
        "pensiaNet",
        "bituachNet"
      ],
      "additionalProperties": false,
      "properties": {
        "gemelNet": {
          "$ref": "#/$defs/gemelNetSection"
        },
        "pensiaNet": {
          "$ref": "#/$defs/pensiaNetSection"
        },
        "bituachNet": {
          "$ref": "#/$defs/bituachNetSection"
        }
      }
    }
  },
  "$defs": {
    "month": {
      "type": "integer",
      "minimum": 199901,
      "maximum": 209912
    },
    "monthOrNull": {
      "type": [
        "integer",
        "null"
      ],
      "minimum": 199901,
      "maximum": 209912
    },
    "num": {
      "type": [
        "number",
        "null"
      ]
    },
    "text": {
      "type": "string",
      "minLength": 1
    },
    "textOrNull": {
      "type": [
        "string",
        "null"
      ]
    },
    "digits": {
      "type": "string",
      "pattern": "^[0-9]+$"
    },
    "dateOrNull": {
      "type": [
        "string",
        "null"
      ],
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
    },
    "uuid": {
      "type": "string",
      "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
    },
    "timestamp": {
      "type": "string",
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$"
    },
    "months": {
      "type": "array",
      "minItems": 1,
      "items": {
        "$ref": "#/$defs/month"
      }
    },
    "monthlyYield": {
      "type": "array",
      "minItems": 1,
      "items": {
        "$ref": "#/$defs/num"
      }
    },
    "resourceIds": {
      "type": "array",
      "minItems": 1,
      "items": {
        "$ref": "#/$defs/uuid"
      }
    },
    "company": {
      "type": "object",
      "required": [
        "name",
        "controllingCorporation"
      ],
      "additionalProperties": false,
      "properties": {
        "name": {
          "$ref": "#/$defs/text"
        },
        "controllingCorporation": {
          "$ref": "#/$defs/textOrNull"
        }
      }
    },
    "companies": {
      "type": "object",
      "patternProperties": {
        "^[0-9]+$": {
          "$ref": "#/$defs/company"
        }
      },
      "additionalProperties": false
    },
    "pensionFunds": {
      "type": "object",
      "patternProperties": {
        "^[0-9]+$": {
          "type": "object",
          "required": [
            "name"
          ],
          "additionalProperties": false,
          "properties": {
            "name": {
              "$ref": "#/$defs/text"
            }
          }
        }
      },
      "additionalProperties": false
    },
    "gemelNetTrack": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "name",
        "classification",
        "managerId",
        "targetPopulation",
        "specialization",
        "subSpecialization",
        "inceptionDate",
        "totalAssets",
        "managementFee",
        "depositFee",
        "yearToDateYield",
        "yield3Years",
        "yield5Years",
        "standardDeviation",
        "sharpeRatio",
        "stockExposure",
        "foreignExposure",
        "foreignCurrencyExposure",
        "monthlyYield"
      ],
      "properties": {
        "id": {
          "type": "integer",
          "minimum": 1
        },
        "name": {
          "$ref": "#/$defs/text"
        },
        "classification": {
          "$ref": "#/$defs/textOrNull"
        },
        "managerId": {
          "$ref": "#/$defs/digits"
        },
        "targetPopulation": {
          "$ref": "#/$defs/textOrNull"
        },
        "specialization": {
          "$ref": "#/$defs/textOrNull"
        },
        "subSpecialization": {
          "$ref": "#/$defs/textOrNull"
        },
        "inceptionDate": {
          "$ref": "#/$defs/dateOrNull"
        },
        "totalAssets": {
          "$ref": "#/$defs/num"
        },
        "managementFee": {
          "$ref": "#/$defs/num"
        },
        "depositFee": {
          "$ref": "#/$defs/num"
        },
        "yearToDateYield": {
          "$ref": "#/$defs/num"
        },
        "yield3Years": {
          "$ref": "#/$defs/num"
        },
        "yield5Years": {
          "$ref": "#/$defs/num"
        },
        "standardDeviation": {
          "$ref": "#/$defs/num"
        },
        "sharpeRatio": {
          "$ref": "#/$defs/num"
        },
        "stockExposure": {
          "$ref": "#/$defs/num"
        },
        "foreignExposure": {
          "$ref": "#/$defs/num"
        },
        "foreignCurrencyExposure": {
          "$ref": "#/$defs/num"
        },
        "monthlyYield": {
          "$ref": "#/$defs/monthlyYield"
        }
      }
    },
    "pensiaNetTrack": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "name",
        "classification",
        "managerId",
        "pensionFundId",
        "inceptionDate",
        "totalAssets",
        "managementFee",
        "depositFee",
        "yearToDateYield",
        "yield3Years",
        "yield5Years",
        "standardDeviation",
        "sharpeRatio",
        "stockExposure",
        "foreignExposure",
        "foreignCurrencyExposure",
        "actuarialAdjustment",
        "actuarialAdjustmentMonth",
        "monthlyYield"
      ],
      "properties": {
        "id": {
          "type": "integer",
          "minimum": 1
        },
        "name": {
          "$ref": "#/$defs/text"
        },
        "classification": {
          "$ref": "#/$defs/textOrNull"
        },
        "managerId": {
          "$ref": "#/$defs/digits"
        },
        "pensionFundId": {
          "$ref": "#/$defs/digits"
        },
        "inceptionDate": {
          "$ref": "#/$defs/dateOrNull"
        },
        "totalAssets": {
          "$ref": "#/$defs/num"
        },
        "managementFee": {
          "$ref": "#/$defs/num"
        },
        "depositFee": {
          "$ref": "#/$defs/num"
        },
        "yearToDateYield": {
          "$ref": "#/$defs/num"
        },
        "yield3Years": {
          "$ref": "#/$defs/num"
        },
        "yield5Years": {
          "$ref": "#/$defs/num"
        },
        "standardDeviation": {
          "$ref": "#/$defs/num"
        },
        "sharpeRatio": {
          "$ref": "#/$defs/num"
        },
        "stockExposure": {
          "$ref": "#/$defs/num"
        },
        "foreignExposure": {
          "$ref": "#/$defs/num"
        },
        "foreignCurrencyExposure": {
          "$ref": "#/$defs/num"
        },
        "actuarialAdjustment": {
          "$ref": "#/$defs/num"
        },
        "actuarialAdjustmentMonth": {
          "$ref": "#/$defs/monthOrNull"
        },
        "monthlyYield": {
          "$ref": "#/$defs/monthlyYield"
        }
      }
    },
    "bituachNetTrack": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "name",
        "classification",
        "managerId",
        "totalAssets",
        "managementFee",
        "depositFee",
        "yearToDateYield",
        "yield3Years",
        "yield5Years",
        "standardDeviation",
        "sharpeRatio",
        "stockExposure",
        "foreignExposure",
        "foreignCurrencyExposure",
        "monthlyYield"
      ],
      "properties": {
        "id": {
          "type": "integer",
          "minimum": 1
        },
        "name": {
          "$ref": "#/$defs/text"
        },
        "classification": {
          "$ref": "#/$defs/textOrNull"
        },
        "managerId": {
          "$ref": "#/$defs/digits"
        },
        "totalAssets": {
          "$ref": "#/$defs/num"
        },
        "managementFee": {
          "$ref": "#/$defs/num"
        },
        "depositFee": {
          "$ref": "#/$defs/num"
        },
        "yearToDateYield": {
          "$ref": "#/$defs/num"
        },
        "yield3Years": {
          "$ref": "#/$defs/num"
        },
        "yield5Years": {
          "$ref": "#/$defs/num"
        },
        "standardDeviation": {
          "$ref": "#/$defs/num"
        },
        "sharpeRatio": {
          "$ref": "#/$defs/num"
        },
        "stockExposure": {
          "$ref": "#/$defs/num"
        },
        "foreignExposure": {
          "$ref": "#/$defs/num"
        },
        "foreignCurrencyExposure": {
          "$ref": "#/$defs/num"
        },
        "monthlyYield": {
          "$ref": "#/$defs/monthlyYield"
        }
      }
    },
    "gemelNetSection": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "package",
        "resourceIds",
        "updatedAt",
        "newestMonth",
        "months",
        "companies",
        "tracks"
      ],
      "properties": {
        "package": {
          "const": "gemelnet"
        },
        "resourceIds": {
          "$ref": "#/$defs/resourceIds"
        },
        "updatedAt": {
          "$ref": "#/$defs/timestamp"
        },
        "newestMonth": {
          "$ref": "#/$defs/month"
        },
        "months": {
          "$ref": "#/$defs/months"
        },
        "companies": {
          "$ref": "#/$defs/companies"
        },
        "tracks": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/gemelNetTrack"
          }
        }
      }
    },
    "pensiaNetSection": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "package",
        "resourceIds",
        "updatedAt",
        "newestMonth",
        "months",
        "companies",
        "pensionFunds",
        "tracks"
      ],
      "properties": {
        "package": {
          "const": "pensia-net"
        },
        "resourceIds": {
          "$ref": "#/$defs/resourceIds"
        },
        "updatedAt": {
          "$ref": "#/$defs/timestamp"
        },
        "newestMonth": {
          "$ref": "#/$defs/month"
        },
        "months": {
          "$ref": "#/$defs/months"
        },
        "companies": {
          "$ref": "#/$defs/companies"
        },
        "pensionFunds": {
          "$ref": "#/$defs/pensionFunds"
        },
        "tracks": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/pensiaNetTrack"
          }
        }
      }
    },
    "bituachNetSection": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "package",
        "resourceIds",
        "updatedAt",
        "newestMonth",
        "months",
        "companies",
        "tracks"
      ],
      "properties": {
        "package": {
          "const": "insurance"
        },
        "resourceIds": {
          "$ref": "#/$defs/resourceIds"
        },
        "updatedAt": {
          "$ref": "#/$defs/timestamp"
        },
        "newestMonth": {
          "$ref": "#/$defs/month"
        },
        "months": {
          "$ref": "#/$defs/months"
        },
        "companies": {
          "$ref": "#/$defs/companies"
        },
        "tracks": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/bituachNetTrack"
          }
        }
      }
    }
  }
}
```
