"use strict";
/**
 * In-memory ratings store — single source of truth for current team strengths.
 *
 * The MC engine reads from here; fitRatings writes here (and to the DB).
 * If no fit has been run yet, falls back to uniform attack=0, defence=0
 * (yields equal W/D/L probabilities from the model).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getRating = getRating;
exports.getAllRatings = getAllRatings;
exports.getGlobalParams = getGlobalParams;
exports.getCurrentVersion = getCurrentVersion;
exports.getLambda = getLambda;
exports.getRho = getRho;
exports.applyFitResult = applyFitResult;
exports.hydrateFromDb = hydrateFromDb;
const ratingsRepo_js_1 = require("../../db/repo/ratingsRepo.js");
const eventBus_js_1 = require("../../bus/eventBus.js");
const fitRatings_js_1 = require("./fitRatings.js");
let ratingsByTeam = new Map();
let globalParams = {
    mu: Math.log(1.2), // fallback: ~1.2 goals per team
    homeAdv: 0,
    rho: -0.05,
    modelVersion: 'uninitialised',
    fittedAt: new Date(0),
};
// ---------------------------------------------------------------------------
// Read API
// ---------------------------------------------------------------------------
function getRating(teamId) {
    return ratingsByTeam.get(teamId) ?? null;
}
function getAllRatings() {
    return [...ratingsByTeam.values()];
}
function getGlobalParams() {
    return { ...globalParams };
}
function getCurrentVersion() {
    return globalParams.modelVersion;
}
/** λ for home team i vs away team j (neutral venue: homeAdvContrib = 0). */
function getLambda(homeTeamId, awayTeamId, isNeutral = true) {
    const home = ratingsByTeam.get(homeTeamId);
    const away = ratingsByTeam.get(awayTeamId);
    const ai = home?.attack ?? 0;
    const dj = away?.defence ?? 0;
    const aj = away?.attack ?? 0;
    const di = home?.defence ?? 0;
    const { mu, homeAdv, rho: _rho } = globalParams;
    const hadv = isNeutral ? 0 : homeAdv;
    return {
        lambdaH: Math.exp(mu + hadv + ai - dj),
        lambdaA: Math.exp(mu + aj - di),
    };
}
function getRho() {
    return globalParams.rho;
}
// ---------------------------------------------------------------------------
// Write API
// ---------------------------------------------------------------------------
async function applyFitResult(result, persistToDB = true) {
    if (result.ratings.size === 0)
        return;
    const fittedAt = new Date();
    const newRatings = (0, fitRatings_js_1.fitResultToRatings)(result, fittedAt);
    ratingsByTeam = new Map(newRatings.map((r) => [r.teamId, r]));
    globalParams = {
        mu: result.mu,
        homeAdv: result.homeAdv,
        rho: result.rho,
        modelVersion: result.modelVersion,
        fittedAt,
    };
    if (persistToDB) {
        await (0, ratingsRepo_js_1.saveTeamRatings)(newRatings, result.fitLoss, result.nFixtures);
    }
    eventBus_js_1.bus.emit('ratingsFitted', { modelVersion: result.modelVersion });
}
/** Hydrate from DB on boot; returns false if no ratings found. */
async function hydrateFromDb() {
    const stored = await (0, ratingsRepo_js_1.loadLatestRatings)();
    if (stored.length === 0)
        return false;
    ratingsByTeam = new Map(stored.map((r) => [r.teamId, r]));
    // globalParams mu/homeAdv/rho not stored in current schema (team_ratings stores per-team).
    // Keep the defaults; they will be updated on next fit.
    if (stored[0]) {
        globalParams = {
            ...globalParams,
            modelVersion: stored[0].modelVersion,
            fittedAt: stored[0].fittedAt,
        };
    }
    return true;
}
