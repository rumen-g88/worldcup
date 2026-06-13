"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.seedTeams = seedTeams;
exports.validateAliases = validateAliases;
/**
 * Applies team alias seeds to the DB and validates that all Polymarket markets
 * have a canonical mapping.
 *
 * Validation modes (controlled by SEED_STRICT env):
 *   strict=true  → process.exit(1) if any Polymarket outcome is unmapped
 *   strict=false → warn and continue (default for development)
 */
const teamAliases_js_1 = require("./teamAliases.js");
const teamsRepo_js_1 = require("../db/repo/teamsRepo.js");
async function seedTeams() {
    console.log('[seed] upserting team aliases...');
    for (const seed of teamAliases_js_1.TEAM_ALIAS_SEEDS) {
        await (0, teamsRepo_js_1.upsertTeam)(seed.canonical, seed.group_code, seed.apifootball_id, seed.fifa_rank);
        await (0, teamsRepo_js_1.upsertAlias)({
            canonical: seed.canonical,
            polymarket_name: seed.polymarket_name,
            apifootball_id: seed.apifootball_id,
            odds_provider_name: seed.odds_provider_name,
        });
    }
    console.log(`[seed] ${teamAliases_js_1.TEAM_ALIAS_SEEDS.length} teams seeded`);
}
async function validateAliases(strict = false) {
    const aliases = await (0, teamsRepo_js_1.getAllAliases)();
    const missingPolymarket = aliases.filter((a) => !a.polymarket_name);
    const missingApifootball = aliases.filter((a) => !a.apifootball_id);
    if (missingPolymarket.length > 0) {
        console.warn(`[boot-validate] ${missingPolymarket.length} team(s) missing polymarket_name:`, missingPolymarket.map((a) => a.canonical));
    }
    if (missingApifootball.length > 0) {
        console.warn(`[boot-validate] ${missingApifootball.length} team(s) missing apifootball_id:`, missingApifootball.map((a) => a.canonical));
        if (strict) {
            console.error('[boot-validate] FATAL: apifootball_id missing for tracked teams. Fix teamAliases.ts and restart.');
            process.exit(1);
        }
    }
    // Check that every discovered Polymarket market has a mapped team
    const markets = await (0, teamsRepo_js_1.getActiveMarkets)();
    const unmappedMarkets = markets.filter((m) => !m.team_id);
    if (unmappedMarkets.length > 0) {
        console.warn(`[boot-validate] ${unmappedMarkets.length} Polymarket market(s) without a team mapping`);
        if (strict) {
            console.error('[boot-validate] FATAL: Polymarket markets missing team mapping. Fix teamAliases.ts.');
            process.exit(1);
        }
    }
    if (missingPolymarket.length === 0 && missingApifootball.length === 0 && unmappedMarkets.length === 0) {
        console.log('[boot-validate] all team aliases validated ✓');
    }
}
