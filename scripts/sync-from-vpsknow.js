// Sync VPS provider data from the private VPSKnow source repo.
// Reads _vpsknow/src/data/vpsProviders.ts (path overridable via VPSKNOW_DATA_PATH),
// parses the exported arrays and writes data/vps.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = process.env.VPSKNOW_SOURCE_DIR || join(root, '_vpsknow');
const dataPath = process.env.VPSKNOW_DATA_PATH || 'src/data/vpsProviders.ts';
const sourceFile = join(sourceRoot, dataPath);
const dryRun = process.argv.includes('--dry-run');

if (!existsSync(sourceFile)) {
  console.error(`Source file not found: ${sourceFile}`);
  console.error('Checkout the private VPSKnow repo into _vpsknow/ first (see docs/sync-setup.md).');
  process.exit(1);
}

const source = readFileSync(sourceFile, 'utf8');

// Extract the "Updated:" date from the source header for versioning.
const updatedMatch = source.match(/\/\/ Updated: (\d{4}-\d{2}-\d{2})/);
const version = updatedMatch ? updatedMatch[1] : new Date().toISOString().slice(0, 10);

// Import the TypeScript data module directly using Node's built-in type stripping.
const data = await import(pathToFileURL(sourceFile).href);

const dataDir = dirname(sourceFile);
let rawStats = Array.isArray(data.vpsStats) ? data.vpsStats : null;

if (!rawStats && typeof data.buildVpsStats === 'function') {
  let vpsReviews = [];
  const reviewsFile = join(dataDir, 'reviews.ts');
  if (existsSync(reviewsFile)) {
    const reviewsMod = await import(pathToFileURL(reviewsFile).href);
    if (Array.isArray(reviewsMod.vpsReviews)) {
      vpsReviews = reviewsMod.vpsReviews;
    }
  }

  let getVpsRiskOverride = null;
  const riskFile = join(dataDir, 'vpsRiskOverrides.ts');
  if (existsSync(riskFile)) {
    const riskMod = await import(pathToFileURL(riskFile).href);
    if (typeof riskMod.getVpsRiskOverride === 'function') {
      getVpsRiskOverride = riskMod.getVpsRiskOverride;
    }
  }

  const recommendableProviders = getVpsRiskOverride
    ? data.allVpsProviders.filter((p) => !getVpsRiskOverride(p))
    : data.allVpsProviders;

  const reviewedProviderCount =
    typeof data.resolveVpsProviderReviewInfo === 'function' && vpsReviews.length > 0
      ? recommendableProviders.filter((p) => Boolean(data.resolveVpsProviderReviewInfo(p.name, vpsReviews))).length
      : recommendableProviders.filter((p) => p.badge === '已实测' || Boolean(p.reviewUrl)).length;

  const reviewCount = vpsReviews.length || (data.vpsReviewTracks?.length ?? 0);

  rawStats = data.buildVpsStats({
    providerCount: data.allVpsProviders.length,
    reviewedProviderCount,
    reviewCount,
  });
}

if (!Array.isArray(rawStats)) {
  throw new Error(`Unable to derive stats from ${sourceFile}: expected vpsStats or buildVpsStats export.`);
}

const SITE = 'https://www.vpsknow.com';
const abs = (p) => (p ? (p.startsWith('http') ? p : SITE + p) : undefined);

const card = (p) => ({
  name: p.name,
  url: p.url,
  desc: p.desc,
  badge: p.badge,
  ...(p.reviewUrl ? { reviewUrl: abs(p.reviewUrl) } : {}),
});

// Group the full provider list by its `cat` field, preserving source order.
const categories = {};
for (const p of data.allVpsProviders) {
  if (!categories[p.cat]) categories[p.cat] = [];
  categories[p.cat].push({
    name: p.name,
    url: p.url,
    regionText: p.regionText,
    feature: p.feature,
    price: p.price,
    codes: p.codes,
  });
}

const output = {
  version,
  source: 'VPSKnow (https://www.vpsknow.com/vps-recommendations)',
  stats: rawStats.map(({ value, label }) => ({ value, label })),
  featured: data.featuredVpsProviders.map(card),
  residential: data.residentialVpsProviders.map(card),
  nat: data.natVpsProviders.map(card),
  free: data.freeVpsProviders.map(card),
  categories,
  reviewStandards: data.vpsReviewStandards.map(({ title, desc }) => ({ title, desc })),
  reviewTracks: data.vpsReviewTracks.map((t) => ({
    title: t.title,
    desc: t.desc,
    focus: t.focus,
    href: abs(t.href),
  })),
  total: data.allVpsProviders.length,
};

const json = JSON.stringify(output, null, 2) + '\n';
if (dryRun) {
  console.log(`[dry-run] version=${version} total=${output.total} categories=${Object.keys(categories).join(', ')}`);
} else {
  writeFileSync(join(root, 'data', 'vps.json'), json);
  console.log(`Wrote data/vps.json: version=${version}, ${output.total} providers, ${Object.keys(categories).length} categories.`);
}
