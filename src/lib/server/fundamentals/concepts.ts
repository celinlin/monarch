/**
 * Canonical metric ↔ XBRL concept mapping.
 * Candidates are listed by priority; for each period the first concept that
 * reports a value wins, and the chosen concept is kept in the provenance.
 */
export type Flow = "duration" | "instant";
export type MetricUnit = "currency" | "per_share" | "shares";

export type ConceptDef = {
  key: string;
  label: string;
  statement: "income" | "balance" | "cashflow" | "shares";
  flow: Flow;
  unit: MetricUnit;
  /** sign applied after reading (e.g. capex reported as positive outflow) */
  candidates: string[]; // "taxonomy:Concept"
  /** Sum of several concepts when no single total exists (all must share period). */
  sumOf?: string[][];
  description: string;
};

export const CONCEPTS: ConceptDef[] = [
  {
    key: "revenue",
    label: "Chiffre d'affaires",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: [
      "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
      "us-gaap:Revenues",
      "us-gaap:SalesRevenueNet",
      "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax",
      "us-gaap:SalesRevenueGoodsNet",
      "ifrs-full:Revenue",
      "ifrs-full:RevenueFromContractsWithCustomers",
    ],
    description: "Produits des activités ordinaires tels que publiés.",
  },
  {
    key: "cost_of_revenue",
    label: "Coût des ventes",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: [
      "us-gaap:CostOfRevenue",
      "us-gaap:CostOfGoodsAndServicesSold",
      "us-gaap:CostOfGoodsSold",
      "ifrs-full:CostOfSales",
    ],
    description: "Coûts directement attribuables aux ventes.",
  },
  {
    key: "gross_profit",
    label: "Marge brute (montant)",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: ["us-gaap:GrossProfit", "ifrs-full:GrossProfit"],
    description: "Chiffre d'affaires moins coût des ventes.",
  },
  {
    key: "rnd",
    label: "R&D",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: ["us-gaap:ResearchAndDevelopmentExpense", "ifrs-full:ResearchAndDevelopmentExpense"],
    description: "Dépenses de recherche et développement comptabilisées en charges.",
  },
  {
    key: "operating_income",
    label: "Résultat opérationnel (EBIT)",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: ["us-gaap:OperatingIncomeLoss", "ifrs-full:ProfitLossFromOperatingActivities"],
    description: "Résultat d'exploitation publié, utilisé comme EBIT.",
  },
  {
    key: "pretax_income",
    label: "Résultat avant impôt",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: [
      "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
      "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
      "ifrs-full:ProfitLossBeforeTax",
    ],
    description: "Résultat des activités poursuivies avant impôt.",
  },
  {
    key: "income_tax",
    label: "Impôt sur le résultat",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: ["us-gaap:IncomeTaxExpenseBenefit", "ifrs-full:IncomeTaxExpenseContinuingOperations"],
    description: "Charge d'impôt de la période.",
  },
  {
    key: "interest_expense",
    label: "Charges d'intérêts",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: ["us-gaap:InterestExpense", "us-gaap:InterestExpenseNonoperating", "ifrs-full:InterestExpense", "ifrs-full:FinanceCosts"],
    description: "Coût de l'endettement.",
  },
  {
    key: "net_income",
    label: "Résultat net (part du groupe)",
    statement: "income",
    flow: "duration",
    unit: "currency",
    candidates: ["us-gaap:NetIncomeLoss", "ifrs-full:ProfitLossAttributableToOwnersOfParent", "us-gaap:ProfitLoss", "ifrs-full:ProfitLoss"],
    description: "Résultat net attribuable aux actionnaires de la société mère.",
  },
  {
    key: "eps_basic",
    label: "BPA de base",
    statement: "income",
    flow: "duration",
    unit: "per_share",
    candidates: ["us-gaap:EarningsPerShareBasic", "ifrs-full:BasicEarningsLossPerShare"],
    description: "Bénéfice par action de base publié.",
  },
  {
    key: "eps_diluted",
    label: "BPA dilué",
    statement: "income",
    flow: "duration",
    unit: "per_share",
    candidates: ["us-gaap:EarningsPerShareDiluted", "ifrs-full:DilutedEarningsLossPerShare"],
    description: "Bénéfice par action dilué publié.",
  },
  {
    key: "shares_diluted",
    label: "Actions diluées (moyenne)",
    statement: "shares",
    flow: "duration",
    unit: "shares",
    candidates: [
      "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding",
      "ifrs-full:AdjustedWeightedAverageShares",
      "ifrs-full:WeightedAverageShares",
    ],
    description: "Nombre moyen pondéré d'actions dilué.",
  },
  {
    key: "d_and_a",
    label: "Dotations aux amortissements",
    statement: "cashflow",
    flow: "duration",
    unit: "currency",
    candidates: [
      "us-gaap:DepreciationDepletionAndAmortization",
      "us-gaap:DepreciationAmortizationAndAccretionNet",
      "us-gaap:DepreciationAndAmortization",
      "us-gaap:DepreciationAmortizationAndOther",
      "ifrs-full:DepreciationAndAmortisationExpense",
      "ifrs-full:DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss",
    ],
    description: "Amortissements et dépréciations (tableau des flux).",
  },
  {
    key: "sbc",
    label: "Rémunération en actions",
    statement: "cashflow",
    flow: "duration",
    unit: "currency",
    candidates: ["us-gaap:ShareBasedCompensation", "us-gaap:AllocatedShareBasedCompensationExpense", "ifrs-full:AdjustmentsForSharebasedPayments"],
    description: "Charge non monétaire de rémunération en actions.",
  },
  {
    key: "cfo",
    label: "Cash-flow opérationnel",
    statement: "cashflow",
    flow: "duration",
    unit: "currency",
    candidates: [
      "us-gaap:NetCashProvidedByUsedInOperatingActivities",
      "us-gaap:NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
      "ifrs-full:CashFlowsFromUsedInOperatingActivities",
    ],
    description: "Flux de trésorerie liés à l'activité.",
  },
  {
    key: "capex",
    label: "CAPEX",
    statement: "cashflow",
    flow: "duration",
    unit: "currency",
    candidates: [
      "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment",
      "us-gaap:PaymentsToAcquireProductiveAssets",
      "ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
    ],
    sumOf: [
      [
        "ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
        "ifrs-full:PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities",
      ],
    ],
    description: "Acquisitions d'immobilisations corporelles (et incorporelles en IFRS lorsqu'elles sont publiées), en valeur positive.",
  },
  {
    key: "dividends_paid",
    label: "Dividendes versés",
    statement: "cashflow",
    flow: "duration",
    unit: "currency",
    candidates: [
      "us-gaap:PaymentsOfDividendsCommonStock",
      "us-gaap:PaymentsOfDividends",
      "ifrs-full:DividendsPaidClassifiedAsFinancingActivities",
      "ifrs-full:DividendsPaid",
    ],
    description: "Dividendes payés aux actionnaires.",
  },
  {
    key: "buybacks",
    label: "Rachats d'actions",
    statement: "cashflow",
    flow: "duration",
    unit: "currency",
    candidates: ["us-gaap:PaymentsForRepurchaseOfCommonStock", "ifrs-full:PaymentsToAcquireOrRedeemEntitysShares"],
    description: "Montants décaissés pour racheter des actions propres.",
  },
  {
    key: "total_assets",
    label: "Total des actifs",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: ["us-gaap:Assets", "ifrs-full:Assets"],
    description: "Total du bilan.",
  },
  {
    key: "current_assets",
    label: "Actifs courants",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: ["us-gaap:AssetsCurrent", "ifrs-full:CurrentAssets"],
    description: "Actifs réalisables sous 12 mois.",
  },
  {
    key: "cash",
    label: "Trésorerie et équivalents",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: [
      "us-gaap:CashAndCashEquivalentsAtCarryingValue",
      "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
      "ifrs-full:CashAndCashEquivalents",
    ],
    description: "Trésorerie et équivalents de trésorerie.",
  },
  {
    key: "st_investments",
    label: "Placements court terme",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: ["us-gaap:ShortTermInvestments", "us-gaap:MarketableSecuritiesCurrent", "us-gaap:AvailableForSaleSecuritiesDebtSecuritiesCurrent", "ifrs-full:CurrentInvestments"],
    description: "Titres de placement liquides (courant).",
  },
  {
    key: "current_liabilities",
    label: "Passifs courants",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: ["us-gaap:LiabilitiesCurrent", "ifrs-full:CurrentLiabilities"],
    description: "Dettes exigibles sous 12 mois.",
  },
  {
    key: "total_liabilities",
    label: "Total des passifs",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: ["us-gaap:Liabilities", "ifrs-full:Liabilities"],
    description: "Ensemble des dettes.",
  },
  {
    key: "short_term_debt",
    label: "Dette financière court terme",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: [
      "us-gaap:DebtCurrent",
      "us-gaap:LongTermDebtCurrent",
      "us-gaap:ShortTermBorrowings",
      "us-gaap:CommercialPaper",
      "ifrs-full:CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings",
      "ifrs-full:ShorttermBorrowings",
    ],
    sumOf: [["us-gaap:LongTermDebtCurrent", "us-gaap:CommercialPaper"]],
    description: "Emprunts à moins d'un an, y compris part courante de la dette long terme.",
  },
  {
    key: "long_term_debt",
    label: "Dette financière long terme",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: [
      "us-gaap:LongTermDebtNoncurrent",
      "us-gaap:LongTermDebtAndCapitalLeaseObligations",
      "us-gaap:LongTermDebt",
      "ifrs-full:NoncurrentPortionOfNoncurrentBorrowings",
      "ifrs-full:LongtermBorrowings",
      "ifrs-full:NoncurrentFinancialLiabilities",
    ],
    description: "Emprunts à plus d'un an (hors dettes locatives lorsque publiées séparément).",
  },
  {
    key: "equity",
    label: "Capitaux propres (part du groupe)",
    statement: "balance",
    flow: "instant",
    unit: "currency",
    candidates: [
      "us-gaap:StockholdersEquity",
      "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
      "ifrs-full:EquityAttributableToOwnersOfParent",
      "ifrs-full:Equity",
    ],
    description: "Capitaux propres attribuables aux actionnaires.",
  },
  {
    key: "shares_outstanding",
    label: "Actions en circulation",
    statement: "shares",
    flow: "instant",
    unit: "shares",
    candidates: ["dei:EntityCommonStockSharesOutstanding", "us-gaap:CommonStockSharesOutstanding", "ifrs-full:NumberOfSharesOutstanding"],
    description: "Nombre d'actions en circulation déclaré en page de garde du dernier dépôt.",
  },
];

export const CONCEPT_BY_KEY = Object.fromEntries(CONCEPTS.map((c) => [c.key, c])) as Record<string, ConceptDef>;

export const ALL_CONCEPTS = Array.from(
  new Set(CONCEPTS.flatMap((c) => [...c.candidates, ...(c.sumOf?.flat() ?? [])])),
);
