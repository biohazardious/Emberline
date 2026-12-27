import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { compressFolder } from './compressAssets';

it('puts both copies beside every text file worth it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'compress-'));
  try {
    const text = 'const a = 1;\n'.repeat(500);
    mkdirSync(path.join(dir, 'assets'));
    writeFileSync(path.join(dir, 'assets', 'a.js'), text);
    writeFileSync(path.join(dir, 'assets', 'font.woff2'), text);
    writeFileSync(path.join(dir, 'small.css'), 'a{}');
    await compressFolder(dir);
    expect(readdirSync(path.join(dir, 'assets')).sort()).toEqual([
      'a.js',
      'a.js.br',
      'a.js.gz',
      'font.woff2',
    ]);
    expect(readdirSync(dir).sort()).toEqual(['assets', 'small.css']);
    const read = (name: string) => readFileSync(path.join(dir, 'assets', name));
    expect(brotliDecompressSync(read('a.js.br')).toString()).toBe(text);
    expect(gunzipSync(read('a.js.gz')).toString()).toBe(text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
