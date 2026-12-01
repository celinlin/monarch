import { describe, expect, it } from "vitest";
import { F, computeDerived, sectorRelevance, latest } from "@/lib/server/fundamentals/metrics";
import { normalizeFacts, fiscalYearOf, quarterInfo, type FactRow } from "@/lib/server/fundamentals/normalize";

const fact = (concept: string, value: number, start: string | null, end: string, filed: string, accession = `0000-${filed}`, unit = "USD", form = "10-K"): FactRow => ({
  taxonomy: concept.startsWith("dei") ? "dei" : "us-gaap",
  concept: concept.replace(/^.*:/, ""),
  unit,
  value,
  period_start: start,
  period_end: end,
  form,
  accession,
  filed,
});

describe("pure formulas", () => {
  it("growth", () => {
    expect(F.growth(110, 100)).toBeCloseTo(0.1);
    expect(F.growth(110, 0)).toBeNull();
    expect(F.growth(110, -5)).toBeNull();
  });
  it("margins and ratios", () => {
    expect(F.margin(25, 100)).toBe(0.25);
    expect(F.margin(25, 0)).toBeNull();
    expect(F.ratio(3, 0)).toBeNull();
  });
  it("effective tax is clamped to [0, 50%]", () => {
    expect(F.effectiveTax(21, 100)).toBeCloseTo(0.21);
    expect(F.effectiveTax(80, 100)).toBe(0.5);
    expect(F.effectiveTax(-10, 100)).toBe(0);
    expect(F.effectiveTax(10, -100)).toBeNull();
  });
  it("FCF treats capex sign consistently", () => {
    expect(F.fcf(100, 30)).toBe(70);
    expect(F.fcf(100, -30)).toBe(70);
  });
  it("net debt and CAGR", () => {
    expect(F.netDebt(500, 200, 50)).toBe(250);
    expect(F.cagr(100, 200, 5)).toBeCloseTo(0.1487, 4);
    expect(F.cagr(-1, 200, 5)).toBeNull();
  });
  it("sample standard deviation", () => {
    expect(F.stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
    expect(F.stdev([1])).toBeNull();
  });
});

describe("fiscal calendar", () => {
  it("labels 52/53-week years ending early January as previous year", () => {
    expect(fiscalYearOf("2026-01-03")).toBe(2025);
    expect(fiscalYearOf("2025-09-27")).toBe(2025);
  });
  it("maps quarter ends to fiscal quarters (Apple FYE 0927)", () => {
    expect(quarterInfo("2024-12-28", "0927")).toEqual({ fy: 2025, q: 1 });
    expect(quarterInfo("2025-06-28", "0927")).toEqual({ fy: 2025, q: 3 });
    expect(quarterInfo("2025-03-31", "1231")).toEqual({ fy: 2025, q: 1 });
    expect(quarterInfo("2025-12-31", "1231")).toEqual({ fy: 2025, q: 4 });
  });
});

describe("normalisation from XBRL facts", () => {
  const ctx = { cik: "0000000001", currency: "USD", fyeMMDD: "1231" };
  const facts: FactRow[] = [
    // FY2024 revenue first published 1000, restated to 1010 in the FY2025 10-K
    fact("us-gaap:Revenues", 1000, "2024-01-01", "2024-12-31", "2025-02-10", "A-2024"),
    fact("us-gaap:Revenues", 1010, "2024-01-01", "2024-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:Revenues", 1200, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    // Concept switch: the higher-priority concept only exists for 2025
    fact("us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax", 1200, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    // quarters 2025 + 9M YTD
    fact("us-gaap:Revenues", 280, "2025-01-01", "2025-03-31", "2025-05-01", "Q1", "USD", "10-Q"),
    fact("us-gaap:Revenues", 300, "2025-04-01", "2025-06-30", "2025-08-01", "Q2", "USD", "10-Q"),
    fact("us-gaap:Revenues", 310, "2025-07-01", "2025-09-30", "2025-11-01", "Q3", "USD", "10-Q"),
    fact("us-gaap:Revenues", 890, "2025-01-01", "2025-09-30", "2025-11-01", "Q3", "USD", "10-Q"),
    fact("us-gaap:Revenues", 260, "2024-10-01", "2024-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:OperatingIncomeLoss", 300, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:OperatingIncomeLoss", 250, "2024-01-01", "2024-12-31", "2025-02-10", "A-2024"),
    fact("us-gaap:NetIncomeLoss", 240, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:NetIncomeLoss", 200, "2024-01-01", "2024-12-31", "2025-02-10", "A-2024"),
    fact("us-gaap:NetCashProvidedByUsedInOperatingActivities", 330, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", 80, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:DepreciationDepletionAndAmortization", 50, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:StockholdersEquity", 1000, null, "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:StockholdersEquity", 900, null, "2024-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:LongTermDebtNoncurrent", 400, null, "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:LongTermDebtCurrent", 50, null, "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:CashAndCashEquivalentsAtCarryingValue", 150, null, "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:IncomeTaxExpenseBenefit", 60, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    fact("us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", 300, "2025-01-01", "2025-12-31", "2026-02-10", "A-2025"),
    // foreign-currency fact must be ignored (no silent FX mixing)
    fact("us-gaap:Revenues", 999999, "2023-01-01", "2023-12-31", "2024-02-10", "X", "EUR"),
  ];
  const n = normalizeFacts(facts, ctx);

  it("keeps latest filed value and flags the revision", () => {
    const fy24 = n.annual.revenue.find((p) => p.period === "FY2024")!;
    expect(fy24.value).toBe(1010);
    expect(fy24.provenance?.kind).toBe("reported");
    if (fy24.provenance?.kind === "reported") expect(fy24.provenance.revision?.originalValue).toBe(1000);
  });
  it("uses concept priority per period and keeps the chosen concept", () => {
    const fy25 = n.annual.revenue.find((p) => p.period === "FY2025")!;
    expect(fy25.provenance?.kind === "reported" && fy25.provenance.concept).toBe("us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax");
  });
  it("never mixes currencies", () => {
    expect(n.annual.revenue.find((p) => p.period === "FY2023")).toBeUndefined();
  });
  it("derives Q4 from FY − 9M YTD and flags it", () => {
    const q4 = n.quarterly.revenue.find((p) => p.period === "Q4 FY2025")!;
    expect(q4.value).toBe(1200 - 890);
    expect(q4.provenance?.kind).toBe("derived");
  });
  it("computes TTM from four contiguous quarters", () => {
    const t = n.ttm.revenue.find((p) => p.period === "TTM Q4 FY2025")!;
    expect(t.value).toBe(280 + 300 + 310 + 310);
    const t2 = n.ttm.revenue.find((p) => p.period === "TTM Q3 FY2025")!;
    expect(t2.value).toBe(260 + 280 + 300 + 310);
  });
  it("derived metrics carry formula and inputs", () => {
    const s = computeDerived(n.annual, "annual");
    const om = latest(s.operating_margin)!;
    expect(om.value).toBeCloseTo(0.25);
    expect(om.provenance?.kind).toBe("calculated");
    expect(latest(s.fcf)!.value).toBe(250);
    expect(latest(s.ebitda)!.value).toBe(350);
    expect(latest(s.total_debt)!.value).toBe(450);
    expect(latest(s.net_debt)!.value).toBe(300);
    expect(latest(s.revenue_growth)!.value).toBeCloseTo(1200 / 1010 - 1);
    // ROE on average equity (1000+900)/2
    expect(latest(s.roe)!.value).toBeCloseTo(240 / 950);
    // ROIC: NOPAT = 300 × (1 − 20 %) = 240 ; IC only at close (no opening) = 1000 + 450 − 150 = 1300
    expect(latest(s.roic)!.value).toBeCloseTo(240 / 1300);
    expect(latest(s.net_debt_to_ebitda)!.value).toBeCloseTo(300 / 350);
  });
  it("quarterly view does not show non-annualised return ratios", () => {
    const s = computeDerived(n.quarterly, "quarterly");
    expect(s.roe).toBeUndefined();
  });
});

describe("sector relevance", () => {
  it("flags EV/EBITDA-type metrics for banks", () => {
    const r = sectorRelevance("6021");
    expect(r.notRelevant.net_debt_to_ebitda).toBeTruthy();
    expect(sectorRelevance("3674").notRelevant).toEqual({});
  });
});
