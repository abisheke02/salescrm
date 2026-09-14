/**
 * env.ts - Loads .env into process.env, with no dependency.
 *
 * Node can do this itself with --env-file, but that flag has to be threaded
 * through tsx, vitest and every npm script, and the one place that forgets it
 * fails in a confusing way ("DATABASE_URL is not set" when it plainly is). A
 * small loader that every entry point imports first is harder to get wrong.
 *
 * A real environment variable always WINS over the file. That is what you want
 * in staging and production, where the value comes from the platform and .env
 * does not exist at all.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Defaults to backend/.env. Safe to call more than once. */
export function loadEnv(file = join(here, '..', '.env')): void {
  if (!existsSync(file)) return;

  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();

    // Strip one layer of surrounding quotes, which people add for passwords
    // containing spaces or a #.
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    // An empty value in .env means "not set", so it is skipped rather than
    // written as ''. An empty string is not nullish, and it would silently
    // defeat every `process.env.X ?? default` downstream.
    if (value === '') continue;

    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
    }
  }
}
