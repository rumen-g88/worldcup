CREATE TABLE IF NOT EXISTS book_snapshots (
  id              BIGINT AUTO_INCREMENT PRIMARY KEY,
  token_id        VARCHAR(200) NOT NULL,
  taken_at        DATETIME NOT NULL,
  best_bid        DECIMAL(10,6),
  best_ask        DECIMAL(10,6),
  bid_depth_json  JSON,
  ask_depth_json  JSON,
  book_age_ms     INT,
  INDEX idx_token_taken (token_id, taken_at)
);

CREATE TABLE IF NOT EXISTS sim_runs (
  id               BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_at           DATETIME NOT NULL,
  trigger_type     VARCHAR(30),
  trigger_event_id BIGINT,
  n_sims           INT NOT NULL,
  seed             VARCHAR(50),
  duration_ms      INT,
  ratings_version  VARCHAR(50),
  inputs_hash      VARCHAR(64),
  FOREIGN KEY (trigger_event_id) REFERENCES match_events(id),
  INDEX idx_run_at (run_at)
);

CREATE TABLE IF NOT EXISTS fair_prices (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  sim_run_id  BIGINT NOT NULL,
  team_id     INT NOT NULL,
  market_type VARCHAR(20) NOT NULL,
  fair        DECIMAL(10,6) NOT NULL,
  mc_stderr   DECIMAL(10,6) NOT NULL,
  FOREIGN KEY (sim_run_id) REFERENCES sim_runs(id),
  FOREIGN KEY (team_id) REFERENCES teams(id),
  UNIQUE KEY uq_run_team_type (sim_run_id, team_id, market_type),
  INDEX idx_team_type (team_id, market_type)
)
