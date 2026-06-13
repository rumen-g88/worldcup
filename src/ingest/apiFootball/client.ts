import axios from 'axios';
import { config } from '../../config.js';

export const apifbClient = axios.create({
  baseURL: config.API_FOOTBALL_BASE_URL,
  timeout: 15000,
  headers: {
    'x-apisports-key': config.API_FOOTBALL_KEY,
  },
});

apifbClient.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = (err as { response?: { status?: number } }).response?.status;
    if (status === 429) {
      console.warn('[apiFootball] rate limit hit (429)');
    }
    return Promise.reject(err);
  },
);
