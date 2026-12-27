/**
 * Build only (vite.config.ts): a `.br` and a `.gz` copy beside every text file of the build. Core sends
 * the one the browser takes. Both, because browsers take Brotli over https and on localhost only, and
 * Emberline is mostly opened as `http://<address>:7420`.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import type { Plugin } from 'vite';

const TEXT = /\.(?:js|css|html|svg|json|webmanifest|ttf)$/;
/** A smaller file fits in one or two network packets either way. */
const MIN_BYTES = 1_500;

const br = promisify(brotliCompress);
const gz = promisify(gzip);

export async function compressFolder(dir: string): Promise<void> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  await Promise.all(
    entries
      .filter((entry) => entry.isFile() && TEXT.test(entry.name))
      .map(async (entry) => {
        const file = path.join(entry.parentPath, entry.name);
        const bytes = await readFile(file);
        if (bytes.length < MIN_BYTES) return;
        await Promise.all([
          br(bytes, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }).then((packed) =>
            writeFile(`${file}.br`, packed),
          ),
          gz(bytes, { level: 9 }).then((packed) => writeFile(`${file}.gz`, packed)),
        ]);
      }),
  );
}

export function compressAssets(): Plugin {
  let dir = '';
  return {
    name: 'emberline:compress-assets',
    apply: 'build',
    configResolved(config) {
      dir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle: { order: 'post', sequential: true, handler: () => compressFolder(dir) },
  };
}
