// No test may reach the notes of the person who runs it, so every test file gets an empty home folder.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.HOME = process.env.USERPROFILE = mkdtempSync(join(tmpdir(), 'home-'));
