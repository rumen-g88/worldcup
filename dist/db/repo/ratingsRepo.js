"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveTeamRatings = saveTeamRatings;
exports.loadLatestRatings = loadLatestRatings;
const connection_js_1 = require("../connection.js");
/** Persist a batch of ratings and global parameters from one fit run. */
async function saveTeamRatings(ratings, fitLoss, nFixtures) {
    if (ratings.length === 0)
        return;
    const pool = (0, connection_js_1.getPool)();
    for (const r of ratings) {
        await pool.execute(`INSERT INTO team_ratings (fitted_at, team_id, attack, defence, model_version, fit_loss, n_fixtures)
       VALUES (?, ?, ?, ?, ?, ?, ?)`, [r.fittedAt, r.teamId, r.attack, r.defence, r.modelVersion, fitLoss, nFixtures]);
    }
}
/** Load the most recent fitted ratings (all teams, same fitted_at). */
async function loadLatestRatings() {
    const pool = (0, connection_js_1.getPool)();
    const [rows] = await pool.query(`SELECT tr.*
     FROM team_ratings tr
     INNER JOIN (
       SELECT MAX(fitted_at) AS max_at FROM team_ratings
     ) latest ON tr.fitted_at = latest.max_at`);
    return rows.map((r) => ({
        teamId: r.team_id,
        attack: Number(r.attack),
        defence: Number(r.defence),
        modelVersion: r.model_version,
        fittedAt: r.fitted_at,
    }));
}
