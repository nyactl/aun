import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';

const lanternBinary = resolve(import.meta.dirname, '../../bin/lantern');

test('the binary reports its version', async () => {
  const { stdout } = await promisify(execFile)(lanternBinary, ['version']);
  expect(stdout.trim()).not.toBe('');
});
