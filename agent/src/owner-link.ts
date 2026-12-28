import { ConfigError, dataDir, publicUrl } from './config.ts';
import { OwnerToken } from './owner.ts';

/** Prints a new login link. Older links and all web sessions stop working; paired phones stay. */
try {
  const url = publicUrl(process.env);
  console.log(`${url.origin}/login#${new OwnerToken(dataDir(process.env)).rotate()}`);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
