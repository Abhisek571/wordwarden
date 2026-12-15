// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BENCHMARK_FILES, missingFiles, requiredFolder, sha256 } from './helpers/benchmark-datasets';

let folder = '';

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wordwarden-datasets-'));
  await mkdir(join(folder, 'birkbeck'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true });
});

describe('benchmark datasets', () => {
  it('names the files that are missing or empty', async () => {
    await writeFile(join(folder, 'birkbeck/missp.dat'), '$word\nwrod\n');
    await writeFile(join(folder, 'birkbeck/wikipedia.dat'), ' \n');
    const missing = await missingFiles(folder, BENCHMARK_FILES);
    expect(missing).toHaveLength(BENCHMARK_FILES.length - 1);
    expect(missing).not.toContain('birkbeck/missp.dat');
    expect(missing).toEqual(expect.arrayContaining(['birkbeck/wikipedia.dat', 'jfleg/test.ref3', 'lexnorm/dev.norm']));
  });

  it('asks for the folder instead of guessing one', () => {
    vi.stubEnv('WORDWARDEN_BENCHMARK_DIR', '');
    expect(() => requiredFolder('WORDWARDEN_BENCHMARK_DIR')).toThrow('WORDWARDEN_BENCHMARK_DIR');
    vi.stubEnv('WORDWARDEN_BENCHMARK_DIR', folder);
    expect(requiredFolder('WORDWARDEN_BENCHMARK_DIR')).toBe(folder);
  });

  it('hashes what is in a file', async () => {
    await writeFile(join(folder, 'abc'), 'abc');
    expect(await sha256(join(folder, 'abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
