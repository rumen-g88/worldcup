/**
 * Canonical team alias seed for the 2026 FIFA World Cup.
 *
 * apifootball_id values verified against the live API-Football standings endpoint
 * (GET /standings?league=1&season=2026) on 2026-06-12.
 *
 * group_code values are the official 2026 FIFA World Cup group assignments.
 *
 * polymarket_name must match exactly the team name extracted from Polymarket's
 * "Will X win the 2026 FIFA World Cup?" questions.
 */

export interface TeamAliasSeed {
  canonical: string;
  polymarket_name: string | null;
  apifootball_id: number | null;
  odds_provider_name: string | null;
  group_code: string | null;
  fifa_rank: number | null;
}

export const TEAM_ALIAS_SEEDS: TeamAliasSeed[] = [
  // ---------- GROUP A ----------
  { canonical: 'Mexico',             polymarket_name: 'Mexico',             apifootball_id: 16,   odds_provider_name: 'Mexico',              group_code: 'A', fifa_rank: 15   },
  { canonical: 'South Korea',        polymarket_name: 'South Korea',        apifootball_id: 17,   odds_provider_name: 'South Korea',         group_code: 'A', fifa_rank: 22   },
  { canonical: 'Czechia',            polymarket_name: 'Czechia',            apifootball_id: 770,  odds_provider_name: 'Czech Republic',      group_code: 'A', fifa_rank: null },
  { canonical: 'South Africa',       polymarket_name: 'South Africa',       apifootball_id: 1531, odds_provider_name: 'South Africa',        group_code: 'A', fifa_rank: 62   },

  // ---------- GROUP B ----------
  { canonical: 'Canada',             polymarket_name: 'Canada',             apifootball_id: 5529, odds_provider_name: 'Canada',              group_code: 'B', fifa_rank: 43   },
  { canonical: 'Bosnia-Herzegovina', polymarket_name: 'Bosnia-Herzegovina', apifootball_id: 1113, odds_provider_name: 'Bosnia-Herzegovina',  group_code: 'B', fifa_rank: null },
  { canonical: 'Qatar',              polymarket_name: 'Qatar',              apifootball_id: 1569, odds_provider_name: 'Qatar',               group_code: 'B', fifa_rank: null },
  { canonical: 'Switzerland',        polymarket_name: 'Switzerland',        apifootball_id: 15,   odds_provider_name: 'Switzerland',         group_code: 'B', fifa_rank: 20   },

  // ---------- GROUP C ----------
  { canonical: 'Brazil',             polymarket_name: 'Brazil',             apifootball_id: 6,    odds_provider_name: 'Brazil',              group_code: 'C', fifa_rank: 5    },
  { canonical: 'Morocco',            polymarket_name: 'Morocco',            apifootball_id: 31,   odds_provider_name: 'Morocco',             group_code: 'C', fifa_rank: 14   },
  { canonical: 'Haiti',              polymarket_name: 'Haiti',              apifootball_id: 2386, odds_provider_name: 'Haiti',               group_code: 'C', fifa_rank: null },
  { canonical: 'Scotland',           polymarket_name: 'Scotland',           apifootball_id: 1108, odds_provider_name: 'Scotland',            group_code: 'C', fifa_rank: 35   },

  // ---------- GROUP D ----------
  { canonical: 'United States',      polymarket_name: 'USA',                apifootball_id: 2384, odds_provider_name: 'USA',                 group_code: 'D', fifa_rank: 11   },
  { canonical: 'Paraguay',           polymarket_name: 'Paraguay',           apifootball_id: 2380, odds_provider_name: 'Paraguay',            group_code: 'D', fifa_rank: 57   },
  { canonical: 'Australia',          polymarket_name: 'Australia',          apifootball_id: 20,   odds_provider_name: 'Australia',           group_code: 'D', fifa_rank: 23   },
  { canonical: 'Turkiye',            polymarket_name: 'Turkiye',            apifootball_id: 777,  odds_provider_name: 'Turkey',              group_code: 'D', fifa_rank: 30   },

  // ---------- GROUP E ----------
  { canonical: 'Germany',            polymarket_name: 'Germany',            apifootball_id: 25,   odds_provider_name: 'Germany',             group_code: 'E', fifa_rank: 12   },
  { canonical: 'Curaçao',            polymarket_name: 'Curaçao',            apifootball_id: 5530, odds_provider_name: 'Curacao',             group_code: 'E', fifa_rank: null },
  { canonical: 'Ivory Coast',        polymarket_name: 'Ivory Coast',        apifootball_id: 1501, odds_provider_name: 'Ivory Coast',         group_code: 'E', fifa_rank: 42   },
  { canonical: 'Ecuador',            polymarket_name: 'Ecuador',            apifootball_id: 2382, odds_provider_name: 'Ecuador',             group_code: 'E', fifa_rank: 38   },

  // ---------- GROUP F ----------
  { canonical: 'Netherlands',        polymarket_name: 'Netherlands',        apifootball_id: 1118, odds_provider_name: 'Netherlands',         group_code: 'F', fifa_rank: 7    },
  { canonical: 'Japan',              polymarket_name: 'Japan',              apifootball_id: 12,   odds_provider_name: 'Japan',               group_code: 'F', fifa_rank: 16   },
  { canonical: 'Sweden',             polymarket_name: 'Sweden',             apifootball_id: 5,    odds_provider_name: 'Sweden',              group_code: 'F', fifa_rank: null },
  { canonical: 'Tunisia',            polymarket_name: 'Tunisia',            apifootball_id: 28,   odds_provider_name: 'Tunisia',             group_code: 'F', fifa_rank: 34   },

  // ---------- GROUP G ----------
  { canonical: 'Belgium',            polymarket_name: 'Belgium',            apifootball_id: 1,    odds_provider_name: 'Belgium',             group_code: 'G', fifa_rank: 3    },
  { canonical: 'Egypt',              polymarket_name: 'Egypt',              apifootball_id: 32,   odds_provider_name: 'Egypt',               group_code: 'G', fifa_rank: null },
  { canonical: 'Iran',               polymarket_name: 'Iran',               apifootball_id: 22,   odds_provider_name: 'Iran',                group_code: 'G', fifa_rank: 24   },
  { canonical: 'New Zealand',        polymarket_name: 'New Zealand',        apifootball_id: 4673, odds_provider_name: 'New Zealand',         group_code: 'G', fifa_rank: 104  },

  // ---------- GROUP H ----------
  { canonical: 'Spain',              polymarket_name: 'Spain',              apifootball_id: 9,    odds_provider_name: 'Spain',               group_code: 'H', fifa_rank: 6    },
  { canonical: 'Cape Verde',         polymarket_name: 'Cape Verde',         apifootball_id: 1533, odds_provider_name: 'Cape Verde',          group_code: 'H', fifa_rank: null },
  { canonical: 'Saudi Arabia',       polymarket_name: 'Saudi Arabia',       apifootball_id: 23,   odds_provider_name: 'Saudi Arabia',        group_code: 'H', fifa_rank: 56   },
  { canonical: 'Uruguay',            polymarket_name: 'Uruguay',            apifootball_id: 7,    odds_provider_name: 'Uruguay',             group_code: 'H', fifa_rank: 17   },

  // ---------- GROUP I ----------
  { canonical: 'France',             polymarket_name: 'France',             apifootball_id: 2,    odds_provider_name: 'France',              group_code: 'I', fifa_rank: 2    },
  { canonical: 'Senegal',            polymarket_name: 'Senegal',            apifootball_id: 13,   odds_provider_name: 'Senegal',             group_code: 'I', fifa_rank: 21   },
  { canonical: 'Iraq',               polymarket_name: 'Iraq',               apifootball_id: 1567, odds_provider_name: 'Iraq',                group_code: 'I', fifa_rank: null },
  { canonical: 'Norway',             polymarket_name: 'Norway',             apifootball_id: 1090, odds_provider_name: 'Norway',              group_code: 'I', fifa_rank: 18   },

  // ---------- GROUP J ----------
  { canonical: 'Argentina',          polymarket_name: 'Argentina',          apifootball_id: 26,   odds_provider_name: 'Argentina',           group_code: 'J', fifa_rank: 1    },
  { canonical: 'Algeria',            polymarket_name: 'Algeria',            apifootball_id: 1532, odds_provider_name: 'Algeria',             group_code: 'J', fifa_rank: null },
  { canonical: 'Austria',            polymarket_name: 'Austria',            apifootball_id: 775,  odds_provider_name: 'Austria',             group_code: 'J', fifa_rank: 28   },
  { canonical: 'Jordan',             polymarket_name: 'Jordan',             apifootball_id: 1548, odds_provider_name: 'Jordan',              group_code: 'J', fifa_rank: null },

  // ---------- GROUP K ----------
  { canonical: 'Portugal',           polymarket_name: 'Portugal',           apifootball_id: 27,   odds_provider_name: 'Portugal',            group_code: 'K', fifa_rank: 6    },
  { canonical: 'Congo DR',           polymarket_name: 'Congo DR',           apifootball_id: 1508, odds_provider_name: 'DR Congo',            group_code: 'K', fifa_rank: null },
  { canonical: 'Uzbekistan',         polymarket_name: 'Uzbekistan',         apifootball_id: 1568, odds_provider_name: 'Uzbekistan',          group_code: 'K', fifa_rank: null },
  { canonical: 'Colombia',           polymarket_name: 'Colombia',           apifootball_id: 8,    odds_provider_name: 'Colombia',            group_code: 'K', fifa_rank: 9    },

  // ---------- GROUP L ----------
  { canonical: 'England',            polymarket_name: 'England',            apifootball_id: 10,   odds_provider_name: 'England',             group_code: 'L', fifa_rank: 4    },
  { canonical: 'Croatia',            polymarket_name: 'Croatia',            apifootball_id: 3,    odds_provider_name: 'Croatia',             group_code: 'L', fifa_rank: 10   },
  { canonical: 'Ghana',              polymarket_name: 'Ghana',              apifootball_id: 1504, odds_provider_name: 'Ghana',               group_code: 'L', fifa_rank: null },
  { canonical: 'Panama',             polymarket_name: 'Panama',             apifootball_id: 11,   odds_provider_name: 'Panama',              group_code: 'L', fifa_rank: 45   },
];
