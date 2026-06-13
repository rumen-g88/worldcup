/**
 * GET /calibration — Brier/log-loss/reliability per subject type, model vs market, verdict.
 */

import type { FastifyInstance } from 'fastify';
import { computeCalibration } from '../../calibration/scoring.js';

const calibrationMetricSchema = {
  type: 'object',
  nullable: true,
  properties: {
    brier:        { type: 'number', nullable: true },
    logLoss:      { type: 'number', nullable: true },
    marketBrier:  { type: 'number', nullable: true },
    nResolved:    { type: 'integer' },
    verdict:      { type: 'string' },
  },
} as const;

export async function calibrationRoutes(app: FastifyInstance): Promise<void> {
  app.get('/calibration', {
    schema: {
      tags: ['calibration'],
      summary: 'Brier score, log-loss, and reliability calibration — model vs market',
      response: {
        200: {
          type: 'object',
          properties: {
            winner:      calibrationMetricSchema,
            advance:     calibrationMetricSchema,
            all:         calibrationMetricSchema,
            generatedAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  }, async () => {
    const [winner, advance, all] = await Promise.all([
      computeCalibration('WINNER'),
      computeCalibration('ADVANCE'),
      computeCalibration('ALL'),
    ]);

    return {
      winner,
      advance,
      all,
      generatedAt: new Date().toISOString(),
    };
  });
}
