import { resolve } from 'node:path';
import { ConfigError, dataDir, publicUrl } from './config.ts';
import { OwnerToken } from './owner.ts';

/** Prints a new login link. Older links and all web sessions stop working; paired phones stay. */
try {
  const { origin } = publicUrl(process.env);
  const directory = resolve(dataDir(process.env));
  const owner = new OwnerToken(directory);
  // Without this check a wrong DATA_DIR would give a link that never works.
  if (!owner.exists) throw new ConfigError(`No owner.json in ${directory}. Start the server first, or set DATA_DIR.`);
  console.log(`${origin}/login#${owner.rotate()}`);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
