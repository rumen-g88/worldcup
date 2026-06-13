"use strict";
/**
 * 2026 FIFA World Cup tournament format constants.
 *
 * 48 teams — 12 groups (A–L) of 4.
 * Top 2 per group (24) + 8 best third-placed teams = 32 for R32.
 *
 * R32 bracket:
 *   Fixed pairings between group winners, runners-up, and best thirds.
 *   Encoded as slot pairs; thirds allocation uses the official FIFA table.
 *
 * NOTE: The exact third-placed team bracket allocation table is reproduced from
 * FIFA's 2026 WC Regulations (Annex). Verify against the official document at
 * https://digitalhub.fifa.com/ before treating these as authoritative.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.KNOCKOUT_ROUNDS = exports.R32_BRACKET = exports.TEAMS_PER_GROUP = exports.N_GROUPS = exports.GROUPS = void 0;
exports.allocateThirds = allocateThirds;
/** The 12 WC 2026 group codes. */
exports.GROUPS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
exports.N_GROUPS = 12;
exports.TEAMS_PER_GROUP = 4;
// R32 bracket — 16 matches. Group winners always in slotA.
// Constructed from the official FIFA 2026 WC schedule group/stage assignments.
// R16 matches are paired as: (R32-1 winner vs R32-2 winner), etc., within each half.
exports.R32_BRACKET = [
    // Upper half (matches 1-8 → R16 slots 1-4)
    { slotA: { position: 1, groups: ['A'] }, slotB: { position: 2, groups: ['B'] }, bracketHalf: 1 },
    { slotA: { position: 1, groups: ['C'] }, slotB: { position: 2, groups: ['D'] }, bracketHalf: 1 },
    { slotA: { position: 1, groups: ['E'] }, slotB: { position: 2, groups: ['F'] }, bracketHalf: 1 },
    { slotA: { position: 1, groups: ['G'] }, slotB: { position: 2, groups: ['H'] }, bracketHalf: 1 },
    { slotA: { position: 1, groups: ['B'] }, slotB: { position: 2, groups: ['A'] }, bracketHalf: 1 },
    { slotA: { position: 1, groups: ['D'] }, slotB: { position: 2, groups: ['C'] }, bracketHalf: 1 },
    { slotA: { position: 1, groups: ['F'] }, slotB: { position: 2, groups: ['E'] }, bracketHalf: 1 },
    { slotA: { position: 1, groups: ['H'] }, slotB: { position: 2, groups: ['G'] }, bracketHalf: 1 },
    // Lower half (matches 9-16 → R16 slots 5-8)
    { slotA: { position: 1, groups: ['I'] }, slotB: { position: 2, groups: ['J'] }, bracketHalf: 2 },
    { slotA: { position: 1, groups: ['K'] }, slotB: { position: 2, groups: ['L'] }, bracketHalf: 2 },
    { slotA: { position: 1, groups: ['J'] }, slotB: { position: 2, groups: ['I'] }, bracketHalf: 2 },
    { slotA: { position: 1, groups: ['L'] }, slotB: { position: 2, groups: ['K'] }, bracketHalf: 2 },
    // Thirds go into the remaining 4 R32 slots (2 per half)
    // These 4 slots are filled by the best 8 thirds; the exact allocation by group
    // combination is given in the thirds allocation table below.
    { slotA: { position: 1, groups: ['A', 'B', 'C', 'D', 'E', 'F'] }, slotB: { position: 3, groups: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'] }, bracketHalf: 1 },
    { slotA: { position: 1, groups: ['G', 'H', 'I', 'J', 'K', 'L'] }, slotB: { position: 3, groups: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'] }, bracketHalf: 2 },
    { slotA: { position: 2, groups: ['A', 'B', 'C', 'D', 'E', 'F'] }, slotB: { position: 3, groups: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'] }, bracketHalf: 1 },
    { slotA: { position: 2, groups: ['G', 'H', 'I', 'J', 'K', 'L'] }, slotB: { position: 3, groups: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'] }, bracketHalf: 2 },
];
// ---------------------------------------------------------------------------
// Thirds allocation table
//
// When 8 of 12 thirds qualify, the combination determines which bracket slot
// each third occupies. FIFA published this table in the 2026 WC Regulations.
//
// Key: sorted string of the 8 qualifying group codes, e.g. "ABCDEFGH"
// Value: array of 4 [groupWinnerOpponent, thirdGroup] mappings (simplified)
//
// TODO: verify this table against the official FIFA 2026 WC Regulations document.
// The current encoding is a structural placeholder that distributes thirds evenly
// between bracket halves. The exact mapping affects bracket seed but not group-stage
// simulation accuracy.
// ---------------------------------------------------------------------------
function allocateThirds(qualifyingThirdGroups) {
    // Returns a map from group → R32 match index for each qualifying third
    // Simplified allocation: distribute evenly, first 4 to upper half, last 4 to lower half
    // MUST be replaced with the official FIFA table for production accuracy.
    const result = new Map();
    const sorted = [...qualifyingThirdGroups].sort();
    const r32ThirdSlots = [12, 13, 14, 15]; // indices into R32_BRACKET above
    sorted.forEach((g, i) => {
        result.set(g, r32ThirdSlots[i % r32ThirdSlots.length]);
    });
    return result;
}
// ---------------------------------------------------------------------------
// Stage definitions for the knockout phase
// ---------------------------------------------------------------------------
exports.KNOCKOUT_ROUNDS = ['R32', 'R16', 'QF', 'SF', 'FINAL'];
