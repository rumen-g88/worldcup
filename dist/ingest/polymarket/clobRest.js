"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.discoverWorldCupMarkets = discoverWorldCupMarkets;
exports.fetchBookSnapshot = fetchBookSnapshot;
exports.fetchAllBooksRest = fetchAllBooksRest;
const axios_1 = __importDefault(require("axios"));
const config_js_1 = require("../../config.js");
const bookStore_js_1 = require("./bookStore.js");
const teamsRepo_js_1 = require("../../db/repo/teamsRepo.js");
const gammaClient = axios_1.default.create({ baseURL: config_js_1.config.POLYMARKET_GAMMA_URL, timeout: 10000 });
const clobClient = axios_1.default.create({ baseURL: config_js_1.config.POLYMARKET_CLOB_URL, timeout: 10000 });
function parseClobTokenIds(raw) {
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length >= 2) {
            return [String(parsed[0]), String(parsed[1])];
        }
    }
    catch { /* fall through */ }
    return null;
}
// Extract team name from "Will X win the 2026 FIFA World Cup?"
// Also handles "Will X advance from Group Y?" etc. for ADVANCE markets
const WINNER_RE = /Will (.+?) win the 2026 FIFA World Cup/i;
const ADVANCE_RE = /Will (.+?) (?:advance|qualify|progress|make it out)/i;
function extractTeamName(question, type) {
    const re = type === 'WINNER' ? WINNER_RE : ADVANCE_RE;
    const m = question.match(re);
    return m ? m[1].trim() : null;
}
// ---------------------------------------------------------------------------
// Fetch all markets from Gamma API with offset pagination
// ---------------------------------------------------------------------------
async function fetchGammaPage(offset, limit = 200) {
    const res = await gammaClient.get('/markets', { params: { tag_slug: 'sports', active: 'true', limit, offset } });
    // Handle both plain array and wrapped response defensively
    const raw = res.data;
    if (Array.isArray(raw))
        return raw;
    if (typeof raw === 'object' && raw !== null && 'data' in raw && Array.isArray(raw.data)) {
        return raw.data;
    }
    return [];
}
// ---------------------------------------------------------------------------
// Main discovery + DB sync
// ---------------------------------------------------------------------------
async function discoverWorldCupMarkets() {
    const allMarkets = [];
    let offset = 0;
    const PAGE = 200;
    // Paginate until we get fewer results than PAGE (= last page)
    while (true) {
        const page = await fetchGammaPage(offset, PAGE);
        allMarkets.push(...page);
        if (page.length < PAGE)
            break;
        offset += PAGE;
        if (offset > 5000)
            break; // safety cap
    }
    // Filter to 2026 WC winner markets
    const wcMarkets = allMarkets.filter((m) => !m.closed && WINNER_RE.test(m.question));
    console.log(`[discovery] scanned ${allMarkets.length} sports markets; WC winner matches: ${wcMarkets.length}`);
    let synced = 0;
    const unmapped = [];
    for (const market of wcMarkets) {
        const teamName = extractTeamName(market.question, 'WINNER');
        if (!teamName)
            continue;
        const tokens = parseClobTokenIds(market.clobTokenIds);
        if (!tokens) {
            console.warn(`[discovery] could not parse clobTokenIds for "${market.question}"`);
            continue;
        }
        const [yesTokenId, noTokenId] = tokens;
        const alias = await (0, teamsRepo_js_1.getAliasByPolymarketName)(teamName);
        if (!alias) {
            unmapped.push(teamName);
            continue;
        }
        // Fetch the team id from DB by canonical name
        const { getTeamByCanonical } = await Promise.resolve().then(() => __importStar(require('../../db/repo/teamsRepo.js')));
        const team = await getTeamByCanonical(alias.canonical);
        if (!team) {
            unmapped.push(teamName);
            continue;
        }
        await (0, teamsRepo_js_1.upsertMarket)(team.id, 'WINNER', market.conditionId, market.conditionId, yesTokenId, noTokenId, market.orderPriceMinTickSize ?? 0.01);
        synced++;
    }
    if (unmapped.length > 0) {
        console.warn(`[discovery] unmapped team names (add polymarket_name to teamAliases.ts):`, unmapped);
    }
    console.log(`[discovery] total synced=${synced} unmapped=${unmapped.length}`);
    return { synced, unmapped };
}
async function fetchBookSnapshot(tokenId) {
    try {
        const res = await clobClient.get('/book', { params: { token_id: tokenId } });
        const { bids, asks } = res.data;
        if (!bids || !asks)
            return;
        (0, bookStore_js_1.applyBookSnapshot)(tokenId, bids, asks, null);
    }
    catch (err) {
        console.warn(`[clobRest] fetchBookSnapshot failed for ${tokenId}:`, err.message);
    }
}
async function fetchAllBooksRest(tokenIds) {
    await Promise.allSettled(tokenIds.map(fetchBookSnapshot));
}
