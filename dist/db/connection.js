"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getPool = getPool;
exports.closePool = closePool;
const promise_1 = __importDefault(require("mysql2/promise"));
const config_js_1 = require("../config.js");
let pool = null;
function getPool() {
    if (!pool) {
        pool = promise_1.default.createPool({
            host: config_js_1.config.DB_HOST,
            port: config_js_1.config.DB_PORT,
            user: config_js_1.config.DB_USER,
            password: config_js_1.config.DB_PASSWORD,
            database: config_js_1.config.DB_NAME,
            waitForConnections: true,
            connectionLimit: 10,
            queueLimit: 0,
            timezone: 'Z',
            decimalNumbers: true,
        });
    }
    return pool;
}
async function closePool() {
    if (pool) {
        await pool.end();
        pool = null;
    }
}
