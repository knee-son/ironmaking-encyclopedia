// Entry folders are named <year + 10000>-<slug> so they sort oldest-first.
// The number is only for the repo: URLs use the slug alone (/bloomery/).
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Entries that were published under their numbered folder name before URLs
// dropped it. The build writes a redirect at each old address. New entries
// never had one, so don't add them here.
export const OLD_URLS = ['08800-bloomery', '09500-blast-furnace-china', '11150-blast-furnace-europe'];

export const slugOf = (dir) => dir.replace(/^\d{5}-/, '');

// Map of slug → folder, for every entry folder (with or without a page).
export function entryFolders(root) {
  const bySlug = new Map();
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory() || !/^\d{5}-./.test(d.name)) continue;
    const slug = slugOf(d.name);
    if (bySlug.has(slug)) throw new Error(`${bySlug.get(slug)} and ${d.name} would share the URL /${slug}/`);
    bySlug.set(slug, d.name);
  }
  return bySlug;
}

export const hasPage = (root, dir) => existsSync(join(root, dir, 'index.html'));
