CREATE TABLE IF NOT EXISTS signals (
  id                      BIGINT AUTO_INCREMENT PRIMARY KEY,
  created_at              DATETIME NOT NULL,
  team_id                 INT NOT NULL,
  market_type             VARCHAR(20) NOT NULL,
  raw_signal              VARCHAR(30) NOT NULL,
  market_leg              VARCHAR(30),
  grade                   VARCHAR(5),
  fair                    DECIMAL(10,6),
  vwap_fill               DECIMAL(10,6),
  net_edge                DECIMAL(10,6),
  confidence              DECIMAL(6,4),
  disagreement_source     VARCHAR(20),
  trigger_type            VARCHAR(30),
  trigger_event_id        BIGINT,
  book_snapshot_id        BIGINT,
  sim_run_id              BIGINT,
  expires_at              DATETIME,
  invalidated_at          DATETIME,
  invalidated_reason      VARCHAR(200),
  summary                 TEXT,
  suggested_action        TEXT,
  exit_target             DECIMAL(10,6),
  stop_review_level       DECIMAL(10,6),
  checklist_json          JSON,
  invalidation_rules_json JSON,
  warning                 TEXT,
  FOREIGN KEY (team_id) REFERENCES teams(id),
  FOREIGN KEY (trigger_event_id) REFERENCES match_events(id),
  FOREIGN KEY (book_snapshot_id) REFERENCES book_snapshots(id),
  FOREIGN KEY (sim_run_id) REFERENCES sim_runs(id),
  INDEX idx_team_created (team_id, created_at),
  INDEX idx_grade (grade),
  INDEX idx_expires (expires_at)
);

CREATE TABLE IF NOT EXISTS prediction_ledger (
  id                BIGINT AUTO_INCREMENT PRIMARY KEY,
  emitted_at        DATETIME NOT NULL,
  sim_run_id        BIGINT NOT NULL,
  subject_type      VARCHAR(30) NOT NULL,
  subject_id        INT NOT NULL,
  predicted_p       DECIMAL(8,6) NOT NULL,
  market_implied_p  DECIMAL(8,6),
  anchor_implied_p  DECIMAL(8,6),
  resolved_at       DATETIME,
  outcome           TINYINT,
  FOREIGN KEY (sim_run_id) REFERENCES sim_runs(id),
  INDEX idx_subject (subject_type, subject_id),
  INDEX idx_emitted (emitted_at)
);

CREATE TABLE IF NOT EXISTS signal_marks (
  id               BIGINT AUTO_INCREMENT PRIMARY KEY,
  signal_id        BIGINT NOT NULL,
  horizon          VARCHAR(20) NOT NULL,
  marked_at        DATETIME NOT NULL,
  mid_price        DECIMAL(10,6),
  hypothetical_pnl DECIMAL(10,6),
  FOREIGN KEY (signal_id) REFERENCES signals(id),
  UNIQUE KEY uq_signal_horizon (signal_id, horizon)
);

CREATE TABLE IF NOT EXISTS news_adjustments (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  created_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
  team_id      INT NOT NULL,
  description  TEXT,
  goals_delta  DECIMAL(5,3) NOT NULL,
  expires_at   DATETIME,
  created_by   VARCHAR(50) DEFAULT 'manual',
  FOREIGN KEY (team_id) REFERENCES teams(id),
  INDEX idx_team_expires (team_id, expires_at)
)
