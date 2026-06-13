CREATE TABLE IF NOT EXISTS teams (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  canonical_name VARCHAR(100) NOT NULL UNIQUE,
  group_code     VARCHAR(5),
  apifootball_id INT,
  fifa_rank      INT,
  created_at     DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS team_aliases (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  canonical           VARCHAR(100) NOT NULL UNIQUE,
  polymarket_name     VARCHAR(200),
  apifootball_id      INT,
  odds_provider_name  VARCHAR(200),
  FOREIGN KEY (canonical) REFERENCES teams(canonical_name)
);

CREATE TABLE IF NOT EXISTS markets (
  id                    INT AUTO_INCREMENT PRIMARY KEY,
  polymarket_market_id  VARCHAR(200),
  condition_id          VARCHAR(200),
  market_type           VARCHAR(20) NOT NULL,
  team_id               INT NOT NULL,
  yes_token_id          VARCHAR(200),
  no_token_id           VARCHAR(200),
  tick_size             DECIMAL(10,6),
  active                TINYINT(1) DEFAULT 1,
  CONSTRAINT chk_market_type CHECK (market_type IN ('WINNER','ADVANCE')),
  FOREIGN KEY (team_id) REFERENCES teams(id),
  INDEX idx_token_yes (yes_token_id),
  INDEX idx_token_no (no_token_id)
);

CREATE TABLE IF NOT EXISTS fixtures (
  id                    INT AUTO_INCREMENT PRIMARY KEY,
  apifootball_fixture_id INT NOT NULL UNIQUE,
  group_code            VARCHAR(5),
  home_team_id          INT,
  away_team_id          INT,
  kickoff_utc           DATETIME,
  status                VARCHAR(20),
  home_goals            INT DEFAULT 0,
  away_goals            INT DEFAULT 0,
  stage                 VARCHAR(50),
  updated_at            DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (home_team_id) REFERENCES teams(id),
  FOREIGN KEY (away_team_id) REFERENCES teams(id)
);

CREATE TABLE IF NOT EXISTS match_events (
  id             BIGINT AUTO_INCREMENT PRIMARY KEY,
  fixture_id     INT NOT NULL,
  type           VARCHAR(30) NOT NULL,
  team_id        INT,
  minute         INT,
  provider_ts    DATETIME,
  detected_ts    DATETIME NOT NULL,
  feed_lag_ms    INT,
  reversal_of    BIGINT,
  raw_json       JSON,
  FOREIGN KEY (fixture_id) REFERENCES fixtures(id),
  FOREIGN KEY (team_id) REFERENCES teams(id),
  FOREIGN KEY (reversal_of) REFERENCES match_events(id),
  INDEX idx_fixture_type (fixture_id, type),
  INDEX idx_detected (detected_ts)
)
