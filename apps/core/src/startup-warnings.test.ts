import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { startupWarnings } from './startup-warnings.js';

const warningsFor = (env: NodeJS.ProcessEnv) => startupWarnings(env, loadConfig(env));

describe('startupWarnings', () => {
  it('says nothing for a plain set-up', () => {
    expect(warningsFor({})).toEqual([]);
  });

  it('advises an address for the proxy instead of believing whoever connects', () => {
    expect(warningsFor({ EMBERLINE_TRUST_PROXY: '10.0.0.2' })).toEqual([]);
    expect(warningsFor({ EMBERLINE_TRUST_PROXY: 'true' })).toEqual([
      { message: expect.stringContaining('the address of your proxy') },
    ]);
  });

  it('names allowed hosts that are not host names', () => {
    expect(warningsFor({ EMBERLINE_ALLOWED_HOSTS: 'good.example, not a host!' })).toEqual([
      {
        data: { ignored: ['not a host!'] },
        message: 'EMBERLINE_ALLOWED_HOSTS: ignoring entries that are not host names',
      },
    ]);
  });

  it('names a time zone that is not one, and goes on with the offset of the clock', () => {
    const now = new Date();
    const { timeZone } = loadConfig({ TZ: 'UTC+3' });
    expect(timeZone).toMatch(/^[+-]\d\d:\d\d$/);
    expect(
      new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now),
    ).toBe(String(now.getHours()).padStart(2, '0'));
    expect(warningsFor({ TZ: 'UTC+3' })).toEqual([
      { data: { ignored: 'UTC+3', using: timeZone }, message: expect.stringContaining('Europe/Berlin') },
    ]);
    expect(loadConfig({ TZ: 'UTC+3', EMBERLINE_TIMEZONE: 'Asia/Tokyo' }).timeZone).toBe('Asia/Tokyo');
    expect(loadConfig({}).timeZone).toBe('UTC');
  });

  it('names container networks that are not CIDR ranges, keeping the valid ones', () => {
    const env = { EMBERLINE_CONTAINER_NETWORKS: '100.64.0.0/10, 100.64.0.0/99, nope' };
    expect(loadConfig(env).containerNetworks).toEqual(['100.64.0.0/10']);
    expect(startupWarnings(env, loadConfig(env))).toEqual([
      {
        data: { ignored: ['100.64.0.0/99', 'nope'] },
        message:
          'EMBERLINE_CONTAINER_NETWORKS: ignoring entries that are not CIDR ranges (like 100.64.0.0/10)',
      },
    ]);
  });

  it('warns about a /0 container network, which takes in every address', () => {
    const [warning, ...rest] = warningsFor({ EMBERLINE_CONTAINER_NETWORKS: '0.0.0.0/0' });
    expect(rest).toEqual([]);
    expect(warning?.data).toEqual({ ranges: ['0.0.0.0/0'] });
    expect(warning?.message).toContain('a /0 range takes in every address');
  });

  it('names a preview port variable that is not a range', () => {
    expect(warningsFor({ EMBERLINE_PREVIEW_PORTS_RUNNER: 'abc' })).toEqual([
      {
        data: { variables: ['EMBERLINE_PREVIEW_PORTS_RUNNER'] },
        message: 'preview ports: not a port range (like 4300-4324); using the default',
      },
    ]);
  });

  it('warns when the runner and docker preview ranges overlap', () => {
    const [warning, ...rest] = warningsFor({
      EMBERLINE_PREVIEW_PORTS_RUNNER: '4300-4310',
      EMBERLINE_PREVIEW_PORTS_DOCKER: '4310-4320',
    });
    expect(rest).toEqual([]);
    expect(warning?.message).toContain(
      'EMBERLINE_PREVIEW_PORTS_RUNNER and EMBERLINE_PREVIEW_PORTS_DOCKER overlap',
    );
    expect(warning?.data).toEqual({
      runner: { first: 4300, last: 4310 },
      docker: { first: 4310, last: 4320 },
    });
  });

  it('warns when more than 100 preview ports are configured', () => {
    const [warning, ...rest] = warningsFor({
      EMBERLINE_PREVIEW_PORTS_RUNNER: '4300-4400',
      EMBERLINE_PREVIEW_PORTS_DOCKER: '4500-4510',
    });
    expect(rest).toEqual([]);
    expect(warning?.message).toContain('More than 100 preview ports are configured');
  });

  it('warns when listing the ports for the preview host makes the frame policy too long', () => {
    const host = `https://${'a'.repeat(50)}.example.com`;
    const env = {
      EMBERLINE_PREVIEW_HOST: host,
      EMBERLINE_PREVIEW_PORTS_RUNNER: '4300-4350',
      EMBERLINE_PREVIEW_PORTS_DOCKER: '4400-4440',
    };
    const [warning, ...rest] = warningsFor(env);
    expect(rest).toEqual([]);
    expect(warning?.message).toContain('would make the frame policy longer than 3 KB');
    expect(warning?.data).toMatchObject({ previewHost: host });
    expect(warningsFor({ ...env, EMBERLINE_PREVIEW_HOST: 'http://p.example.com' })).toEqual([]);
  });

  it('compose preview limits: valid values are used, unusable ones fall back to the default and are named', () => {
    expect(loadConfig({}).previewLimits).toEqual({ cpus: 1, memoryMb: 1024, memoryMaxMb: 4096 });
    expect(
      loadConfig({ EMBERLINE_PREVIEW_CPUS: '2.5', EMBERLINE_PREVIEW_MEMORY_MB: '512' }).previewLimits,
    ).toEqual({ cpus: 2.5, memoryMb: 512, memoryMaxMb: 4096 });
    const env = { EMBERLINE_PREVIEW_CPUS: '0', EMBERLINE_PREVIEW_MEMORY_MB: '1.5g' };
    expect(loadConfig(env).previewLimits).toEqual({ cpus: 1, memoryMb: 1024, memoryMaxMb: 4096 });
    expect(warningsFor(env)).toEqual([
      {
        data: { variables: ['EMBERLINE_PREVIEW_CPUS', 'EMBERLINE_PREVIEW_MEMORY_MB'] },
        message:
          'compose preview limits: EMBERLINE_PREVIEW_CPUS takes 0.1-64, EMBERLINE_PREVIEW_MEMORY_MB and EMBERLINE_PREVIEW_MEMORY_MAX_MB 64-262144; using the default',
      },
    ]);
  });
});
