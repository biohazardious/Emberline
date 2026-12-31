import { describe, expect, it } from 'vitest';
import type { MainPreviews } from './main-preview.js';
import { runningPreviewUrl } from './browser-url.js';
import { openDb } from '../db/index.js';

const { db } = openDb(':memory:');

const at = (path: string | null) =>
  runningPreviewUrl(
    {
      db,
      config: { hookUrl: 'http://core:7420', dockerHost: 'tcp://docker:2375' },
      runPreviewStatus: () => Promise.reject(new Error('not a run')),
      mainPreviews: {
        status: async () => ({
          status: 'running',
          kind: 'command',
          port: 4300,
          pages: { path, endpoints: [] },
        }),
      } as unknown as MainPreviews,
    },
    'p1',
    'main',
  );

describe('what the live browser opens by itself', () => {
  it('is the address that answers, not a root that shows only an error', async () => {
    expect(await at('/roll')).toBe('http://localhost:4300/roll');
    expect(await at('/')).toBe('http://localhost:4300/');
    expect(await at(null)).toBe('http://localhost:4300/');
  });
});
