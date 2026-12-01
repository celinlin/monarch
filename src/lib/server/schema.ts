/**
 * MONARCH data model. Every observed value keeps its provenance:
 * provider, source URL / accession, observation date (as_of) and
 * retrieval date (retrieved_at). Derived values are never stored as facts —
 * they are recomputed by the deterministic engine from stored facts.
 */
export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  prev_seen_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Reference: SEC ticker directory (cached copy of company_tickers_exchange.json)
CREATE TABLE IF NOT EXISTS ticker_directory (
  ticker TEXT PRIMARY KEY,
  cik TEXT NOT NULL,
  name TEXT NOT NULL,
  exchange TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickerdir_name ON ticker_directory(name);

CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY,
  cik TEXT NOT NULL UNIQUE,
  ticker TEXT NOT NULL,
  name TEXT NOT NULL,
  exchange TEXT,
  sic TEXT,
  sic_description TEXT,
  country TEXT,
  state_of_incorporation TEXT,
  fiscal_year_end TEXT,
  taxonomy TEXT,              -- us-gaap | ifrs-full
  reporting_currency TEXT,
  website TEXT,
  description TEXT,
  facts_retrieved_at TEXT,
  filings_retrieved_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_companies_ticker ON companies(ticker);

-- Raw XBRL facts exactly as published (one row per reported value)
CREATE TABLE IF NOT EXISTS facts (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  taxonomy TEXT NOT NULL,
  concept TEXT NOT NULL,
  label TEXT,
  unit TEXT NOT NULL,
  value REAL NOT NULL,
  period_start TEXT,
  period_end TEXT NOT NULL,
  fy INTEGER,
  fp TEXT,
  form TEXT,
  accession TEXT NOT NULL,
  filed TEXT NOT NULL,
  frame TEXT
);
CREATE INDEX IF NOT EXISTS idx_facts_company_concept ON facts(company_id, concept);

CREATE TABLE IF NOT EXISTS filings (
  accession TEXT PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  form TEXT NOT NULL,
  filing_date TEXT NOT NULL,
  report_date TEXT,
  primary_document TEXT,
  description TEXT,
  items TEXT,
  url TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_filings_company ON filings(company_id, filing_date DESC);

-- Market quotes: latest observation per instrument, with honest timing metadata
CREATE TABLE IF NOT EXISTS market_quotes (
  symbol TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  currency TEXT,
  value REAL,
  prev_close REAL,
  change REAL,
  change_pct REAL,
  as_of TEXT,
  retrieved_at TEXT NOT NULL,
  latency TEXT NOT NULL,       -- 'delayed' | 'end_of_day' | 'reference_rate' | 'periodic'
  latency_note TEXT,
  source_url TEXT,
  spark TEXT                   -- JSON [[ts,value],...]
);

CREATE TABLE IF NOT EXISTS macro_series (
  series_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  title TEXT NOT NULL,
  units TEXT NOT NULL,
  frequency TEXT NOT NULL,
  category TEXT NOT NULL,
  source_url TEXT NOT NULL,
  transform TEXT,
  retrieved_at TEXT
);
CREATE TABLE IF NOT EXISTS macro_observations (
  series_id TEXT NOT NULL REFERENCES macro_series(series_id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  value REAL NOT NULL,
  PRIMARY KEY (series_id, date)
);

CREATE TABLE IF NOT EXISTS watchlist_items (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  thesis_group TEXT NOT NULL DEFAULT 'Général',
  note TEXT,
  added_at TEXT NOT NULL,
  UNIQUE (user_id, company_id)
);

CREATE TABLE IF NOT EXISTS alert_rules (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  channel TEXT NOT NULL DEFAULT 'in_app',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alert_events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rule_id INTEGER REFERENCES alert_rules(id) ON DELETE SET NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  source_url TEXT,
  dedupe_key TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT,
  UNIQUE (user_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,          -- thesis | pro | risk | question | watch | note | review
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',   -- open | confirmed | invalidated | closed
  review_at TEXT,
  attachments TEXT NOT NULL DEFAULT '[]', -- JSON references (metric, document passage, AI answer)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journal_user ON journal_entries(user_id, company_id);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  ext TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  source_url TEXT,
  status TEXT NOT NULL,        -- queued | processing | ready | needs_ocr | error
  stage TEXT,
  error TEXT,
  doc_type TEXT,
  doc_type_confidence REAL,
  issuer TEXT,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  fiscal_year INTEGER,
  period_label TEXT,
  period_end TEXT,
  currency TEXT,
  units TEXT,
  language TEXT,
  page_count INTEGER,
  text_chars INTEGER,
  folder TEXT NOT NULL DEFAULT 'Bibliothèque',
  tags TEXT NOT NULL DEFAULT '[]',
  summary TEXT,                -- JSON (structured, each point cites pages)
  metrics TEXT,                -- JSON extracted figures with page refs
  risks TEXT,                  -- JSON risk passages with page refs
  warnings TEXT NOT NULL DEFAULT '[]',
  duplicate_of INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  previous_version_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS document_pages (
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  label TEXT,                  -- "Page 12" or "Feuille Bilan"
  text TEXT NOT NULL,
  PRIMARY KEY (document_id, page)
);
CREATE TABLE IF NOT EXISTS document_tables (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  name TEXT,
  rows TEXT NOT NULL           -- JSON string[][]
);
CREATE TABLE IF NOT EXISTS document_chunks (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  page INTEGER NOT NULL,
  ord INTEGER NOT NULL,
  char_start INTEGER NOT NULL,
  char_end INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(document_id, page);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  text, content='document_chunks', content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY,
  job TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL,        -- running | ok | partial | error | skipped
  started_at TEXT NOT NULL,
  finished_at TEXT,
  items INTEGER DEFAULT 0,
  message TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_runs ON sync_runs(job, started_at DESC);

CREATE TABLE IF NOT EXISTS ai_answers (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  scope TEXT NOT NULL,         -- JSON: documents / company / mode
  mode TEXT NOT NULL,          -- llm | retrieval
  answer TEXT NOT NULL,        -- JSON structured answer
  verification TEXT,           -- JSON number-verification report
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS briefs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  content TEXT NOT NULL,       -- JSON sections, every item has sources
  generated_at TEXT NOT NULL,
  UNIQUE (user_id, date)
);
`;

/** Forward-only migrations applied after SCHEMA (index = user_version). */
export const MIGRATIONS: string[] = [];
