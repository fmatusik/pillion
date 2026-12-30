import { readdirSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';

export interface Asset {
  type: string;
  body: Buffer;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
};

/** Loads the page into memory. Only these exact names can be requested. */
export function loadAssets(): Map<string, Asset> {
  const directory = new URL('../public/', import.meta.url);
  return new Map(
    readdirSync(directory).flatMap((name) => {
      const type = TYPES[extname(name)];
      return type === undefined ? [] : [[name, { type, body: readFileSync(new URL(name, directory)) }]];
    }),
  );
}
