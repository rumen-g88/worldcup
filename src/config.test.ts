import { describe, it, expect } from 'vitest';

describe('config', () => {
  it('loads without throwing', async () => {
    // config.ts exits on invalid env; if this import succeeds, zod parsing passed
    const { config } = await import('./config.js');
    expect(config.N_SIMS).toBeGreaterThan(0);
    expect(config.INTENDED_SIZE_USD).toBe(200);
    expect(config.PORT).toBeGreaterThan(0);
  });
});
