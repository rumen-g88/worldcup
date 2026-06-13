"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.apifbClient = void 0;
const axios_1 = __importDefault(require("axios"));
const config_js_1 = require("../../config.js");
exports.apifbClient = axios_1.default.create({
    baseURL: config_js_1.config.API_FOOTBALL_BASE_URL,
    timeout: 15000,
    headers: {
        'x-apisports-key': config_js_1.config.API_FOOTBALL_KEY,
    },
});
exports.apifbClient.interceptors.response.use((res) => res, (err) => {
    const status = err.response?.status;
    if (status === 429) {
        console.warn('[apiFootball] rate limit hit (429)');
    }
    return Promise.reject(err);
});
