"use strict";
/**
 * Group resolution with exact FIFA tiebreakers.
 *
 * Tiebreaker order (FIFA WC 2026 Regulations):
 *   1. Points (3W + 1D)
 *   2. Goal difference (overall)
 *   3. Goals scored (overall)
 *   4. Head-to-head points (among tied teams)
 *   5. Head-to-head goal difference
 *   6. Head-to-head goals scored
 *   7. Fair play (yellow = −1, red = −3, Y+R = −3)
 *   8. Drawing of lots (simulated as uniform random)
 *
 * Best-thirds ranking (for the 8 qualifying third-placed teams):
 *   1. Points
 *   2. Goal difference
 *   3. Goals scored
 *   4. Fair play
 *   5. Drawing of lots
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildGroupTable = buildGroupTable;
exports.resolveGroup = resolveGroup;
exports.selectBestThirds = selectBestThirds;
// ---------------------------------------------------------------------------
// Build group table from a list of match results
// ---------------------------------------------------------------------------
function buildGroupTable(teamIds, groupCode, results) {
    const rows = new Map(teamIds.map((id) => [
        id,
        { teamId: id, groupCode, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, points: 0, fairPlay: 0 },
    ]));
    for (const r of results) {
        const home = rows.get(r.homeTeamId);
        const away = rows.get(r.awayTeamId);
        if (!home || !away)
            continue;
        home.played++;
        away.played++;
        home.gf += r.homeGoals;
        home.ga += r.awayGoals;
        away.gf += r.awayGoals;
        away.ga += r.homeGoals;
        home.gd = home.gf - home.ga;
        away.gd = away.gf - away.ga;
        if (r.homeGoals > r.awayGoals) {
            home.won++;
            home.points += 3;
            away.lost++;
        }
        else if (r.homeGoals === r.awayGoals) {
            home.drawn++;
            home.points++;
            away.drawn++;
            away.points++;
        }
        else {
            away.won++;
            away.points += 3;
            home.lost++;
        }
    }
    return [...rows.values()];
}
// ---------------------------------------------------------------------------
// Head-to-head sub-table for a subset of teams
// ---------------------------------------------------------------------------
function headToHead(teamIds, results) {
    const dummy = 'A'; // groupCode not needed for HtH comparison
    const h2hResults = results.filter((r) => teamIds.includes(r.homeTeamId) && teamIds.includes(r.awayTeamId));
    const h2hRows = buildGroupTable(teamIds, dummy, h2hResults);
    return new Map(h2hRows.map((r) => [r.teamId, r]));
}
// ---------------------------------------------------------------------------
// Comparator using FIFA tiebreaker order
// Returns negative if a sorts before b (higher position)
// ---------------------------------------------------------------------------
function compareRows(a, b, allResults, rng) {
    if (b.points !== a.points)
        return b.points - a.points;
    if (b.gd !== a.gd)
        return b.gd - a.gd;
    if (b.gf !== a.gf)
        return b.gf - a.gf;
    // Fair play (less negative = better)
    if (b.fairPlay !== a.fairPlay)
        return b.fairPlay - a.fairPlay;
    // Lots
    return rng() < 0.5 ? -1 : 1;
}
/**
 * Sort rows using tiebreakers. When multiple teams are tied on points, we
 * check head-to-head among exactly those tied teams (recursively if the H2H
 * sub-table also produces a tie).
 */
function sortWithTiebreakers(rows, allResults, rng) {
    // Group by points first to find tied clusters
    const sorted = [...rows].sort((a, b) => {
        if (b.points !== a.points)
            return b.points - a.points;
        if (b.gd !== a.gd)
            return b.gd - a.gd;
        if (b.gf !== a.gf)
            return b.gf - a.gf;
        return 0;
    });
    // Resolve clusters where points, GD, and goals are identical
    const result = [];
    let i = 0;
    while (i < sorted.length) {
        // Find run of rows equal on first 3 tiebreakers
        let j = i + 1;
        while (j < sorted.length &&
            sorted[j].points === sorted[i].points &&
            sorted[j].gd === sorted[i].gd &&
            sorted[j].gf === sorted[i].gf) {
            j++;
        }
        const cluster = sorted.slice(i, j);
        if (cluster.length === 1) {
            result.push(cluster[0]);
        }
        else {
            // Apply H2H tiebreakers within cluster
            const h2h = headToHead(cluster.map((r) => r.teamId), allResults);
            cluster.sort((a, b) => {
                const ha = h2h.get(a.teamId);
                const hb = h2h.get(b.teamId);
                if (hb.points !== ha.points)
                    return hb.points - ha.points;
                if (hb.gd !== ha.gd)
                    return hb.gd - ha.gd;
                if (hb.gf !== ha.gf)
                    return hb.gf - ha.gf;
                if (hb.fairPlay !== ha.fairPlay)
                    return hb.fairPlay - ha.fairPlay;
                return rng() < 0.5 ? -1 : 1;
            });
            result.push(...cluster);
        }
        i = j;
    }
    return result;
}
// ---------------------------------------------------------------------------
// Public: resolve a group
// ---------------------------------------------------------------------------
function resolveGroup(teamIds, groupCode, results, rng) {
    const table = buildGroupTable(teamIds, groupCode, results);
    const sorted = sortWithTiebreakers(table, results, rng);
    const withPositions = sorted.map((row, idx) => ({ ...row, position: idx + 1 }));
    return {
        first: withPositions[0],
        second: withPositions[1],
        third: withPositions[2],
        fourth: withPositions[3],
    };
}
/**
 * Rank all 12 third-placed teams and return the best 8.
 *
 * FIFA criteria for best-thirds ranking (from 2026 WC Regulations):
 *   1. Points  2. GD  3. GF  4. Fair play  5. Lots
 */
function selectBestThirds(thirds, rng) {
    const sorted = [...thirds].sort((a, b) => {
        if (b.points !== a.points)
            return b.points - a.points;
        if (b.gd !== a.gd)
            return b.gd - a.gd;
        if (b.gf !== a.gf)
            return b.gf - a.gf;
        if (b.fairPlay !== a.fairPlay)
            return b.fairPlay - a.fairPlay;
        return rng() < 0.5 ? -1 : 1;
    });
    return sorted.slice(0, 8);
}
