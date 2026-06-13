"use strict";
/**
 * Simulation cache — pre-computed ScorelineMatrix per fixture.
 *
 * Cache key: `{fixtureId}:{ratingsVersion}:{matchStateHash}`
 * Matrices are recomputed only when inputs change (ratings refit, live state update,
 * news adjustment change). The MC loop samples from cached matrices → no per-sim rebuild.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getOrBuildMatrix = getOrBuildMatrix;
exports.invalidateFixture = invalidateFixture;
exports.invalidateAll = invalidateAll;
exports.cacheSize = cacheSize;
const dixonColes_js_1 = require("../match/dixonColes.js");
const inPlay_js_1 = require("../match/inPlay.js");
function buildCacheKey(input) {
    const state = input.liveState;
    const newsKey = (input.newsAdjustments ?? [])
        .map((a) => `${a.teamId}:${a.goalsDelta.toFixed(3)}`)
        .sort()
        .join(',');
    const lH = input.lambdaH.toFixed(5);
    const lA = input.lambdaA.toFixed(5);
    const rho = input.rho.toFixed(5);
    if (!state) {
        return `${input.fixtureId}:pre:${lH}:${lA}:${rho}:${newsKey}`;
    }
    return `${input.fixtureId}:live:${lH}:${lA}:${rho}:${state.minuteElapsed}:${state.homeGoals}:${state.awayGoals}:${state.homeRedCards}:${state.awayRedCards}:${newsKey}`;
}
const cache = new Map();
function getOrBuildMatrix(input) {
    const key = buildCacheKey(input);
    const cached = cache.get(input.fixtureId);
    if (cached && cached.key === key)
        return cached.matrix;
    const matrix = input.liveState
        ? (0, inPlay_js_1.buildConditionalMatrix)(input.lambdaH, input.lambdaA, input.liveState, input.homeTeamId, input.awayTeamId, input.rho, input.newsAdjustments)
        : (0, dixonColes_js_1.buildScorelineMatrix)(input.lambdaH, input.lambdaA, input.rho);
    cache.set(input.fixtureId, { matrix, key });
    return matrix;
}
/** Invalidate cache for a specific fixture (called after live update). */
function invalidateFixture(fixtureId) {
    cache.delete(fixtureId);
}
/** Invalidate all entries (called after ratings refit). */
function invalidateAll() {
    cache.clear();
}
function cacheSize() {
    return cache.size;
}
