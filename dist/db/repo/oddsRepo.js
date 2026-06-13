"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveOddsSnapshot = saveOddsSnapshot;
const connection_js_1 = require("../connection.js");
async function saveOddsSnapshot(odds, rawJson) {
    const pool = (0, connection_js_1.getPool)();
    await pool.execute(`INSERT INTO odds_snapshots
       (fixture_id, provider, taken_at, home_dec, draw_dec, away_dec, p_home, p_draw, p_away, is_live, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
        odds.fixtureId,
        odds.provider,
        odds.takenAt,
        odds.homeDec,
        odds.drawDec,
        odds.awayDec,
        odds.pHome,
        odds.pDraw,
        odds.pAway,
        odds.isLive ? 1 : 0,
        JSON.stringify(rawJson),
    ]);
}
