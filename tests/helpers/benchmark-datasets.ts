import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const JFLEG_FILES = ['dev', 'test'].flatMap((split) => (
  ['src', 'ref0', 'ref1', 'ref2', 'ref3'].map((part) => `jfleg/${split}.${part}`)
));

/** Every file a full run of the real-world benchmarks needs, below the benchmark folder (see docs/BENCHMARKS.md). */
export const BENCHMARK_FILES: readonly string[] = Object.freeze([
  'birkbeck/missp.dat', 'birkbeck/wikipedia.dat', 'birkbeck/holbrook-tagged.dat', 'aalto/sample.tsv',
  'lexnorm/train.norm', 'lexnorm/dev.norm', 'lexnorm/test.norm', ...JFLEG_FILES,
]);

/** The folder a setting names. There is no default: a path that fits one computer would hide a missing setting. */
export function requiredFolder(variable: string): string {
  const folder = process.env[variable];
  if (folder === undefined || folder.trim().length === 0) {
    throw new Error(`Set ${variable} to the folder that holds the datasets (see docs/BENCHMARKS.md).`);
  }
  return folder;
}

/** The files that are not there or have nothing in them. */
export async function missingFiles(folder: string, files: readonly string[]): Promise<readonly string[]> {
  const missing = await Promise.all(files.map(async (file) => {
    const path = resolve(folder, file);
    return !existsSync(path) || (await readFile(path, 'utf8')).trim().length === 0;
  }));
  return Object.freeze(files.filter((_file, index) => missing[index] === true));
}

export async function sha256(path: string | URL): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}
