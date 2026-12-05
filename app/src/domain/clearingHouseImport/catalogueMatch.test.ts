import { describe, expect, it } from "vitest";

import {
  PENSION_PRODUCTS_SCHEMA_VERSION,
  PENSION_PRODUCTS_SOURCE,
  PENSION_PRODUCTS_UNITS,
  type PensionProductsFile,
} from "../../pensionProducts";
import { createEmptyPensionAccount } from "../../types";
import { enrichCandidatesWithCatalogue } from "./catalogueMatch";
import { mapClearingHouseReport } from "./mapReport";
import { diffField, readField, writeField } from "./matchAndApply";
import { parseXmlToTree } from "./xmlTree";

const MONTHS = [202601, 202602, 202603];

const SYNTHETIC_CATALOGUE: PensionProductsFile = {
  schemaVersion: PENSION_PRODUCTS_SCHEMA_VERSION,
  source: { ...PENSION_PRODUCTS_SOURCE },
  units: { ...PENSION_PRODUCTS_UNITS },
  datasets: {
    gemelNet: {
      package: "gemelnet",
      resourceIds: ["gemel"],
      updatedAt: "2026-04-01T00:00:00Z",
      newestMonth: 202603,
      months: MONTHS,
      companies: {
        "599000111": { name: "אלפא גמל בע\"מ", controllingCorporation: "אלפא" },
      },
      tracks: [
        {
          id: 4101,
          name: "אלפא השתלמות כללי",
          managerId: "599000111",
          classification: "קרנות השתלמות",
          specialization: "כללי",
          subSpecialization: "כללי",
          targetPopulation: "כלל האוכלוסיה",
          inceptionDate: "2010-01-01",
          managementFee: 0.65,
          depositFee: 0,
          totalAssets: 2500,
          yearToDateYield: 3.03,
          yield3Years: 26,
          yield5Years: 44,
          standardDeviation: 5.5,
          sharpeRatio: 1.1,
          stockExposure: 1000,
          foreignExposure: 875,
          foreignCurrencyExposure: 500,
          monthlyYield: [1.0, 1.0, 1.0],
        },
      ],
    },
    pensiaNet: {
      package: "pensia-net",
      resourceIds: ["pensia"],
      updatedAt: "2026-04-01T00:00:00Z",
      newestMonth: 202603,
      months: MONTHS,
      companies: {
        "599000222": { name: "בטא פנסיה בע\"מ", controllingCorporation: "בטא" },
      },
      pensionFunds: {
        "101": { name: "בטא מקיפה" },
      },
      tracks: [
        {
          id: 9101,
          name: "בטא פנסיה מקיפה 50 ומטה",
          managerId: "599000222",
          pensionFundId: "101",
          classification: "קרנות חדשות",
          inceptionDate: "2012-01-01",
          managementFee: 0.16,
          depositFee: 1.5,
          totalAssets: 9000,
          yearToDateYield: 3.54,
          yield3Years: 31,
          yield5Years: 52,
          standardDeviation: 6.1,
          sharpeRatio: 1.25,
          actuarialAdjustment: 0.1,
          actuarialAdjustmentMonth: 202603,
          stockExposure: 4320,
          foreignExposure: 3600,
          foreignCurrencyExposure: 1980,
          monthlyYield: [1.5, 1.0, 1.0],
        },
      ],
    },
    bituachNet: {
      package: "insurance",
      resourceIds: ["bituach"],
      updatedAt: "2026-04-01T00:00:00Z",
      newestMonth: 202603,
      months: MONTHS,
      companies: {
        "599000333": { name: "גמא ביטוח בע\"מ", controllingCorporation: "גמא" },
      },
      tracks: [
        {
          id: 2012,
          name: "גמא ביטוח משתתף",
          managerId: "599000333",
          classification: "פוליסות שהונפקו בשנים 1992-2003",
          managementFee: null,
          depositFee: null,
          totalAssets: 4000,
          yearToDateYield: 3.03,
          yield3Years: 24,
          yield5Years: 41,
          standardDeviation: 5.8,
          sharpeRatio: 0.95,
          stockExposure: 1680,
          foreignExposure: 1320,
          foreignCurrencyExposure: 720,
          monthlyYield: [1.0, 1.0, 1.0],
        },
      ],
    },
  },
};

function wrapXml(policyXml: string, productType = 4): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<Mimshak>
  <YeshutYatzran>
    <SHEM-YATZRAN>יצרן לדוגמה</SHEM-YATZRAN>
    <Mutzarim>
      <Mutzar>
        <NetuneiMutzar>
          <SUG-MUTZAR>${productType}</SUG-MUTZAR>
          <YeshutLakoach><MISPAR-ZIHUY-LAKOACH>000000018</MISPAR-ZIHUY-LAKOACH></YeshutLakoach>
        </NetuneiMutzar>
        <HeshbonotOPolisot>${policyXml}</HeshbonotOPolisot>
      </Mutzar>
    </Mutzarim>
  </YeshutYatzran>
</Mimshak>`;
}

describe("Mislaka Phase 2 extraction & catalogue enrichment", () => {
  it("deduplicates PerutMasluleiHashkaa rows by track code and extracts new Phase 2 fields", () => {
    const code = "599000111000000000000000004101";
    const xml = wrapXml(`
      <HeshbonOPolisa>
        <MISPAR-POLISA-O-HESHBON>1002003</MISPAR-POLISA-O-HESHBON>
        <STATUS-POLISA-O-CHESHBON>1</STATUS-POLISA-O-CHESHBON>
        <TAARICH-NECHONUT>20260331</TAARICH-NECHONUT>
        <YESH-HALVAA-BAMUTZAR>1</YESH-HALVAA-BAMUTZAR>
        <PirteiTaktziv>
          <BlockItrot><Yitrot><PerutYitrot><KOD-SUG-ITRA>1</KOD-SUG-ITRA><TOTAL-CHISACHON-MTZBR>150000</TOTAL-CHISACHON-MTZBR></PerutYitrot></Yitrot></BlockItrot>
          <PerutHotzaot>
            <MivneDmeiNihul>
              <PerutMivneDmeiNihul>
                <SUG-HOTZAA>1</SUG-HOTZAA>
                <SHEUR-DMEI-NIHUL>0.55</SHEUR-DMEI-NIHUL>
                <KAYEMET-HATAVA>1</KAYEMET-HATAVA>
                <TAARICH-SIUM-HATAVA>20270630</TAARICH-SIUM-HATAVA>
              </PerutMivneDmeiNihul>
            </MivneDmeiNihul>
          </PerutHotzaot>
          <PerutMasluleiHashkaa>
            <KOD-SUG-MASLUL>1</KOD-SUG-MASLUL>
            <SHEM-MASLUL-HASHKAA>כללי</SHEM-MASLUL-HASHKAA>
            <KOD-MASLUL-HASHKAA>${code}</KOD-MASLUL-HASHKAA>
            <SCHUM-TZVIRA-BAMASLUL>60000</SCHUM-TZVIRA-BAMASLUL>
            <SHIUR-ALUT-SHNATIT-ZPUIA-LMSLUL-HASHKAH>0.72</SHIUR-ALUT-SHNATIT-ZPUIA-LMSLUL-HASHKAH>
          </PerutMasluleiHashkaa>
          <PerutMasluleiHashkaa>
            <KOD-SUG-MASLUL>1</KOD-SUG-MASLUL>
            <SHEM-MASLUL-HASHKAA>כללי</SHEM-MASLUL-HASHKAA>
            <KOD-MASLUL-HASHKAA>${code}</KOD-MASLUL-HASHKAA>
            <SCHUM-TZVIRA-BAMASLUL>90000</SCHUM-TZVIRA-BAMASLUL>
          </PerutMasluleiHashkaa>
          <PerutMasluleiHashkaa>
            <KOD-SUG-MASLUL>1</KOD-SUG-MASLUL>
            <SHEM-MASLUL-HASHKAA>מסלול משני</SHEM-MASLUL-HASHKAA>
            <KOD-MASLUL-HASHKAA>599000111000000000000000009999</KOD-MASLUL-HASHKAA>
            <SCHUM-TZVIRA-BAMASLUL>110000</SCHUM-TZVIRA-BAMASLUL>
          </PerutMasluleiHashkaa>
        </PirteiTaktziv>
        <Tsua><SHEUR-TSUA-NETO>2.9</SHEUR-TSUA-NETO></Tsua>
      </HeshbonOPolisa>
    `);

    const mapped = mapClearingHouseReport(parseXmlToTree(xml), { now: new Date("2026-04-01") });
    expect(mapped.candidates).toHaveLength(1);
    const [raw] = mapped.candidates;
    // Summed 60k + 90k = 150k > 110k secondary track, so `code` wins!
    expect(raw.cmaTrackCode).toBe(code);
    expect(raw.fields.feeDiscountEndDate?.value).toBe("2027-06-30");
    expect(raw.fields.expectedAllInFeePercent?.value).toBe(0.72);
    expect(raw.fields.hasActiveLoan?.value).toBe(true);
    expect(raw.warnings.map((w) => w.code)).toContain("activeLoanDetected");

    const [enriched] = enrichCandidatesWithCatalogue(mapped.candidates, SYNTHETIC_CATALOGUE);
    expect(enriched.fields.pensionProductRef?.value).toEqual({ dataset: "gemelNet", trackId: 4101 });
    expect(enriched.warnings.map((w) => w.code)).not.toContain("importedYtdMismatch");
    expect(enriched.warnings.map((w) => w.code)).not.toContain("importedCategoryMismatch");
  });

  it("maps old pension funds to legacyPolicyModel=oldPensionFund, suppresses feesAllZero, and skips auto-match", () => {
    const xml = wrapXml(
      `
      <HeshbonOPolisa>
        <MISPAR-POLISA-O-HESHBON>2003004</MISPAR-POLISA-O-HESHBON>
        <STATUS-POLISA-O-CHESHBON>2</STATUS-POLISA-O-CHESHBON>
        <PENSIA-VATIKA-O-HADASHA>1</PENSIA-VATIKA-O-HADASHA>
        <SUG-KEREN-PENSIA>1</SUG-KEREN-PENSIA>
        <PirteiTaktziv>
          <BlockItrot><Yitrot><PerutYitrot><KOD-SUG-ITRA>1</KOD-SUG-ITRA><TOTAL-CHISACHON-MTZBR>500000</TOTAL-CHISACHON-MTZBR></PerutYitrot></Yitrot></BlockItrot>
          <PerutHotzaot>
            <MivneDmeiNihul>
              <PerutMivneDmeiNihul><SUG-HOTZAA>1</SUG-HOTZAA><SHEUR-DMEI-NIHUL>0</SHEUR-DMEI-NIHUL></PerutMivneDmeiNihul>
            </MivneDmeiNihul>
          </PerutHotzaot>
          <PerutMasluleiHashkaa>
            <KOD-SUG-MASLUL>1</KOD-SUG-MASLUL>
            <SHEM-MASLUL-HASHKAA>ותיקה</SHEM-MASLUL-HASHKAA>
            <KOD-MASLUL-HASHKAA>599000222000000000000000009101</KOD-MASLUL-HASHKAA>
            <SCHUM-TZVIRA-BAMASLUL>500000</SCHUM-TZVIRA-BAMASLUL>
          </PerutMasluleiHashkaa>
        </PirteiTaktziv>
      </HeshbonOPolisa>
    `,
      2,
    );

    const mapped = mapClearingHouseReport(parseXmlToTree(xml), { now: new Date("2026-04-01") });
    const [raw] = mapped.candidates;
    expect(raw.fields.legacyPolicyModel?.value).toBe("oldPensionFund");
    expect(raw.cmaTrackCode).toBeNull();
    expect(raw.warnings.map((w) => w.code)).not.toContain("feesAllZero");

    const [enriched] = enrichCandidatesWithCatalogue(mapped.candidates, SYNTHETIC_CATALOGUE);
    expect(enriched.fields.pensionProductRef).toBeUndefined();
  });

  it("matches participating bituachNet sub-codes and flags date-aligned YTD mismatch", () => {
    const xml = wrapXml(
      `
      <HeshbonOPolisa>
        <MISPAR-POLISA-O-HESHBON>3004005</MISPAR-POLISA-O-HESHBON>
        <STATUS-POLISA-O-CHESHBON>2</STATUS-POLISA-O-CHESHBON>
        <TAARICH-HITZTARFUT-MUTZAR>19990501</TAARICH-HITZTARFUT-MUTZAR>
        <TAARICH-NECHONUT>20260331</TAARICH-NECHONUT>
        <PirteiTaktziv>
          <BlockItrot><Yitrot><PerutYitrot><KOD-SUG-ITRA>1</KOD-SUG-ITRA><TOTAL-CHISACHON-MTZBR>300000</TOTAL-CHISACHON-MTZBR></PerutYitrot></Yitrot></BlockItrot>
          <PerutMasluleiHashkaa>
            <KOD-SUG-MASLUL>1</KOD-SUG-MASLUL>
            <SHEM-MASLUL-HASHKAA>משתתף</SHEM-MASLUL-HASHKAA>
            <KOD-MASLUL-HASHKAA>599000333000000000000000000012</KOD-MASLUL-HASHKAA>
            <SCHUM-TZVIRA-BAMASLUL>300000</SCHUM-TZVIRA-BAMASLUL>
          </PerutMasluleiHashkaa>
        </PirteiTaktziv>
        <Tsua><SHEUR-TSUA-NETO>12.5</SHEUR-TSUA-NETO></Tsua>
      </HeshbonOPolisa>
    `,
      1,
    );

    const mapped = mapClearingHouseReport(parseXmlToTree(xml), { now: new Date("2026-04-01") });
    const [enriched] = enrichCandidatesWithCatalogue(mapped.candidates, SYNTHETIC_CATALOGUE);
    expect(enriched.fields.pensionProductRef?.value).toEqual({ dataset: "bituachNet", trackId: 2012 });
    expect(enriched.warnings.map((w) => w.code)).toContain("importedYtdMismatch");
  });

  it("matches savings-only SUG-MUTZAR 5 managers insurance without false category mismatch", () => {
    const xml = wrapXml(
      `
      <HeshbonOPolisa>
        <MISPAR-POLISA-O-HESHBON>4005006</MISPAR-POLISA-O-HESHBON>
        <STATUS-POLISA-O-CHESHBON>2</STATUS-POLISA-O-CHESHBON>
        <SUG-POLISA>2</SUG-POLISA>
        <SUG-TOCHNIT-O-CHESHBON>1</SUG-TOCHNIT-O-CHESHBON>
        <TAARICH-HITZTARFUT-MUTZAR>19980701</TAARICH-HITZTARFUT-MUTZAR>
        <TAARICH-NECHONUT>20260331</TAARICH-NECHONUT>
        <YitraLefiGilPrisha>
          <GIL-PRISHA>65</GIL-PRISHA>
          <TOTAL-CHISACHON-MITZTABER-TZAFUY>90000</TOTAL-CHISACHON-MITZTABER-TZAFUY>
          <MEKADEM-MOVTACH-LEPRISHA>195.5</MEKADEM-MOVTACH-LEPRISHA>
        </YitraLefiGilPrisha>
        <PirteiTaktziv>
          <BlockItrot><Yitrot><PerutYitrot><KOD-SUG-ITRA>2</KOD-SUG-ITRA><TOTAL-CHISACHON-MTZBR>50000</TOTAL-CHISACHON-MTZBR></PerutYitrot></Yitrot></BlockItrot>
          <PerutMasluleiHashkaa>
            <KOD-SUG-MASLUL>1</KOD-SUG-MASLUL>
            <SHEM-MASLUL-HASHKAA>משתתף</SHEM-MASLUL-HASHKAA>
            <KOD-MASLUL-HASHKAA>599000333000000000000000000012</KOD-MASLUL-HASHKAA>
            <SCHUM-TZVIRA-BAMASLUL>50000</SCHUM-TZVIRA-BAMASLUL>
          </PerutMasluleiHashkaa>
        </PirteiTaktziv>
        <Tsua><SHEUR-TSUA-NETO>2.9</SHEUR-TSUA-NETO></Tsua>
      </HeshbonOPolisa>
    `,
      5,
    );

    const mapped = mapClearingHouseReport(parseXmlToTree(xml), { now: new Date("2026-04-01") });
    const [enriched] = enrichCandidatesWithCatalogue(mapped.candidates, SYNTHETIC_CATALOGUE);
    expect(enriched.fields.productCategory).toMatchObject({ value: "managersInsurance", confidence: "derived" });
    expect(enriched.fields.legacyPolicyModel?.value).toBe("adif");
    expect(enriched.annuityBasis).toBe("factor");
    expect(enriched.fields.pensionProductRef?.value).toEqual({ dataset: "bituachNet", trackId: 2012 });
    expect(enriched.warnings.map((w) => w.code)).not.toContain("importedCategoryMismatch");
  });

  it("round-trips new fields through readField, writeField, and diffField", () => {
    let account = createEmptyPensionAccount("self");
    const ref = { dataset: "gemelNet" as const, trackId: 4101 };
    expect(diffField(account, "pensionProductRef", ref)).toBe("fillsEmpty");
    account = writeField(account, "pensionProductRef", ref);
    account = writeField(account, "feeDiscountEndDate", "2028-01-01");
    account = writeField(account, "expectedAllInFeePercent", 0.68);
    account = writeField(account, "hasActiveLoan", true);

    expect(readField(account, "pensionProductRef")).toEqual(ref);
    expect(diffField(account, "pensionProductRef", { dataset: "gemelNet", trackId: 4101 })).toBe("same");
    expect(diffField(account, "pensionProductRef", { dataset: "gemelNet", trackId: 4102 })).toBe("differs");
    expect(readField(account, "feeDiscountEndDate")).toBe("2028-01-01");
    expect(readField(account, "expectedAllInFeePercent")).toBe(0.68);
    expect(readField(account, "hasActiveLoan")).toBe(true);
  });
});
