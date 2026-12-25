import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';

const MAIN = path.join(import.meta.dirname, 'main.ts');
let core: Server | undefined;
afterEach(() => new Promise<void>((resolve) => (core ? core.close(() => resolve()) : resolve())));

/** Core, which answers with each status in turn and with 200 after them. */
async function start(port: number, statuses: number[], seen: { event: string; late?: boolean }[]) {
  core = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    req.on('end', () => {
      seen.push(JSON.parse(raw) as (typeof seen)[number]);
      res.writeHead(statuses.shift() ?? 200, { connection: 'close' }).end('{}');
    });
  });
  await new Promise<void>((resolve) => core!.listen(port, '127.0.0.1', resolve));
  return (core.address() as AddressInfo).port;
}
const hook = (event: string, port: number) =>
  new Promise<number | null>((resolve) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--conditions=@emberline/source', MAIN, event],
      {
        env: { ...process.env, EMBERLINE_RUN_ID: 'r1', EMBERLINE_CORE_URL: `http://127.0.0.1:${port}` },
        stdio: ['pipe', 'ignore', 'ignore'],
      },
    );
    child.stdin.end('{"session_id":"s1"}');
    child.on('exit', resolve);
  });

it('tells core that a turn ended once core is back, and does not keep the agent waiting', async () => {
  const seen: { event: string; late?: boolean }[] = [];
  const port = await start(0, [507, 503], seen);
  expect(await hook('Stop', port)).toBe(0);
  expect(seen).toMatchObject([{ event: 'Stop' }]);
  await expect.poll(() => seen.length, { timeout: 10_000 }).toBe(3);
  expect(seen[2]).toMatchObject({ event: 'Stop', late: true, payload: { session_id: 's1' } });
}, 20_000);

it('sends nothing again that a later event replaces', async () => {
  const seen: { event: string }[] = [];
  const port = await start(0, [503], seen);
  expect(await hook('PreToolUse', port)).toBe(0);
  await new Promise((resolve) => setTimeout(resolve, 4_000));
  expect(seen).toHaveLength(1);
}, 20_000);
