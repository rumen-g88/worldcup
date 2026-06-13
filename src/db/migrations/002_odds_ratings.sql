CREATE TABLE IF NOT EXISTS odds_snapshots (
  id         BIGINT AUTO_INCREMENT PRIMARY KEY,
  fixture_id INT NOT NULL,
  provider   VARCHAR(50) NOT NULL,
  taken_at   DATETIME NOT NULL,
  home_dec   DECIMAL(10,4),
  draw_dec   DECIMAL(10,4),
  away_dec   DECIMAL(10,4),
  p_home     DECIMAL(8,6),
  p_draw     DECIMAL(8,6),
  p_away     DECIMAL(8,6),
  is_live    TINYINT(1) DEFAULT 0,
  raw_json   JSON,
  FOREIGN KEY (fixture_id) REFERENCES fixtures(id),
  INDEX idx_fixture_taken (fixture_id, taken_at)
);

CREATE TABLE IF NOT EXISTS team_ratings (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  fitted_at       DATETIME NOT NULL,
  team_id         INT NOT NULL,
  attack          DECIMAL(8,5) NOT NULL,
  defence         DECIMAL(8,5) NOT NULL,
  model_version   VARCHAR(50) NOT NULL,
  fit_loss        DECIMAL(10,6),
  n_fixtures      INT,
  FOREIGN KEY (team_id) REFERENCES teams(id),
  INDEX idx_team_fitted (team_id, fitted_at)
)
