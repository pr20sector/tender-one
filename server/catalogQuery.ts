import crypto from 'crypto';
import type {
  PlatformId,
  PlatformStat,
  PortalPlatformId,
  SavedFilter,
  TenderItem,
  TenderSearchParams,
} from '../src/types/tender.ts';
import {
  matchesPhrase,
  matchesSavedFilter,
  splitKeywordCascadeStages,
} from '../src/utils/keywordMatcher.ts';
import {
  fetchPptButbOffersActiveDeadline,
  type ButbCatalogSort,
} from './adapters.ts';
import {
  computePlatformPriceBoundsFromDb,
  computeTenderHasPrice,
  getAllActiveWorkspaceKeywords,
  getAppSetting,
  getCurrentMinDeadlineYmd,
  getSharedCacheEntry,
  isTenderDeadlineActive,
  listRecentSharedCacheEntries,
  matchesSearchParams,
  pruneExpiredSharedCache,
  purgeExpiredPlatformTenders,
  queryPlatformTendersFromDb,
  setAppSetting,
  setSharedCacheEntry,
  stampTenderPriceMark,
  updatePlatformSyncState,
  upsertPlatformTenders,
} from './database.ts';
import {
  UpstreamFetchError,
  buildSearchUrl,
  fetchPostedTenders,
  tenderSummaryToTenderItem,
  type TendersDebugInfo as PortalDebugInfo,
} from './portalAdapters.ts';

export const SHARED_CACHE_TTL_MS = 20 * 60 * 1000; // 20-minute refresh interval per platform
export const SHARED_CACHE_STALE_GRACE_MS = 40 * 60 * 1000;
export const MANUAL_REFRESH_COOLDOWN_MS = 45 * 1000;

const BUTB_FOREGROUND_BASE_MAX_PAGES = 4;
const BUTB_FILTERED_SCAN_MAX_PAGES = 80;
const BUTB_BACKFILL_PAGES_PER_CYCLE = 10;
const BUTB_BACKFILL_CURSOR_KEY = 'butb_backfill_page';

const PORTAL_IDS: PortalPlatformId[] = ['goszakupki', 'icetrade', 'gias', 'ahstep'];

export function isPortalPlatform(pid: PlatformId): pid is PortalPlatformId {
  return pid === 'goszakupki' || pid === 'icetrade' || pid === 'gias' || pid === 'ahstep';
}

export interface PriceBounds {
  min: number;
  max: number;
}

export interface PortalErrorInfo {
  platform: PlatformId;
  error: string;
  code?: string;
  details?: string;
  requestUrl?: string;
}

interface CachedPool {
  items: TenderItem[];
  latencyMs?: number;
  cachedAt: number;
}

interface CachedPortalCatalog {
  items: TenderItem[];
  requestUrl: string;
  totalHint?: string;
  debugInfo?: PortalDebugInfo;
  latencyMs: number;
  cachedAt: number;
}

const butbDatePoolCache = new Map<string, CachedPool>();
const complexFilterCache = new Map<string, CachedPool>();
const cascadeCache = new Map<string, CachedPool>();
const portalCatalogCache = new Map<string, CachedPortalCatalog>();
const portalErrorCooldown = new Map<string, { portalError: PortalErrorInfo; failedAt: number }>();

const PORTAL_ERROR_COOLDOWN_MS = 60 * 1000;

const inFlightButbPoolRequests = new Map<string, Promise<TenderItem[]>>();
const inFlightCascadeRequests = new Map<string, Promise<TenderItem[]>>();
const inFlightComplexRequests = new Map<string, Promise<TenderItem[]>>();
const inFlightPortalRequests = new Map<string, Promise<CachedPortalCatalog>>();

const recentHotQueries = new Map<string, { keyword: string; sort: ButbCatalogSort; lastSeenAt: number }>();

let butbQueueTail: Promise<void> = Promise.resolve();
let lastClearedAt = 0;

function sha1Key(raw: string): string {
  return crypto.createHash('sha1').update(raw).digest('hex');
}

function makeBoundedDbKey(prefix: string, rawKey: string): string {
  const full = `${prefix}:${rawKey}`;
  if (full.length <= 240) return full;
  return `${prefix}:h:${sha1Key(rawKey)}`;
}

function serializeSearchParams(params?: TenderSearchParams): string {
  if (!params) return '';
  const entries = Object.entries(params)
    .filter(([, v]) => typeof v === 'string' && v.trim().length > 0)
    .map(([k, v]) => [k, (v as string).trim()] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.length > 0 ? JSON.stringify(entries) : '';
}

function hasAnySearchParams(params?: TenderSearchParams, excludeKeys: string[] = []): boolean {
  if (!params) return false;
  return Object.entries(params).some(
    ([k, v]) => !excludeKeys.includes(k) && typeof v === 'string' && v.trim().length > 0
  );
}

function recordHotQuery(keyword: string, sort: ButbCatalogSort): void {
  const cleanKw = keyword.trim();
  const mapKey = `${cleanKw.toLowerCase()}::${sort}`;
  recentHotQueries.set(mapKey, { keyword: cleanKw, sort, lastSeenAt: Date.now() });
  pruneMapIfNeeded(recentHotQueries, 80);
}

function enqueueButbUpstream<T>(fn: () => Promise<T>): Promise<T> {
  const run = butbQueueTail.then(async () => {
    try {
      return await fn();
    } finally {
      await new Promise((r) => setTimeout(r, 70));
    }
  });
  butbQueueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function pruneMapIfNeeded<T>(map: Map<string, T>, maxSize: number): void {
  if (map.size <= maxSize) return;
  const toDelete = map.size - maxSize;
  let i = 0;
  for (const key of map.keys()) {
    map.delete(key);
    if (++i >= toDelete) break;
  }
}

export function clearCatalogQueryCache(force = false): void {
  const now = Date.now();
  if (!force && now - lastClearedAt < 4000) return;
  lastClearedAt = now;
  butbDatePoolCache.clear();
  complexFilterCache.clear();
  cascadeCache.clear();
  portalCatalogCache.clear();
}

export function buildItemSearchHaystack(item: TenderItem): string {
  return [
    item.externalId,
    item.title,
    item.description,
    item.buyer,
    item.buyerUnp,
    item.region,
    item.country || '',
    item.industry,
    item.butbMeta?.tnvedCode || '',
    item.butbMeta?.producer || '',
    ...(item.okrbCodes || []),
    item.lots.map((l) => l.title).join(' '),
  ]
    .filter(Boolean)
    .join(' ');
}

export function isCascadeKeyword(word: string): boolean {
  return splitKeywordCascadeStages(word).length >= 2;
}

export function computeBoundsFromItems(items: TenderItem[]): PriceBounds | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const val = item.budgetAmount;
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      if (val < min) min = val;
      if (val > max) max = val;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return {
    min: Math.floor(min),
    max: Math.ceil(max),
  };
}

function mergeBounds(list: Array<PriceBounds | null>): PriceBounds | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const b of list) {
    if (!b) continue;
    if (b.min < min) min = b.min;
    if (b.max > max) max = b.max;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

function hasTenderPrice(item: TenderItem): boolean {
  return computeTenderHasPrice(item);
}

function matchesBudgetRange(
  item: TenderItem,
  minBudget: number | null,
  maxBudget: number | null,
  includeWithoutPrice: boolean
): boolean {
  if (!hasTenderPrice(item)) {
    return includeWithoutPrice;
  }
  if (minBudget !== null && item.budgetAmount! < minBudget) return false;
  if (maxBudget !== null && item.budgetAmount! > maxBudget) return false;
  return true;
}

function extractButbUpstreamSearchParams(params?: TenderSearchParams): TenderSearchParams | undefined {
  if (!params) return undefined;
  const out: TenderSearchParams = {};
  if (params.num?.trim()) out.num = params.num.trim();
  if (params.tnved?.trim()) out.tnved = params.tnved.trim();
  if (params.fabricator?.trim()) out.fabricator = params.fabricator.trim();
  if (params.description?.trim()) out.description = params.description.trim();
  if (params.isProducer?.trim()) out.isProducer = params.isProducer.trim();
  if (params.statusOffer?.trim()) out.statusOffer = params.statusOffer.trim();
  return Object.keys(out).length > 0 ? out : undefined;
}

export function isSimpleButbFilter(f: SavedFilter): boolean {
  const cleanKeywords = f.keywords.map((s) => s.trim()).filter(Boolean);
  const terms = getFilterSearchTerms(f);
  return (
    cleanKeywords.length <= 1 &&
    terms.length <= 1 &&
    !terms.some(isCascadeKeyword) &&
    f.excludeWords.length === 0 &&
    f.unpList.length === 0 &&
    (!f.region.trim() || f.region === 'Вся Беларусь') &&
    f.industries.length === 0 &&
    f.minBudget === null &&
    f.maxBudget === null
  );
}

export function getFilterSearchTerms(f: SavedFilter): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of [...f.keywords, ...f.okrbCodes]) {
    const t = raw.trim();
    if (t.length < 2) continue;
    const key = t.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      terms.push(t);
    }
  }
  return terms;
}

function buildComplexQueryTerms(filter: SavedFilter): {
  primary: Array<{ query: string }>;
  fallback: Array<{ query: string }>;
} {
  const cleanKws = Array.from(
    new Set(filter.keywords.map((s) => s.trim()).filter((s) => s.length >= 2))
  );
  const okrbTerms = Array.from(
    new Set(filter.okrbCodes.map((s) => s.trim()).filter((s) => s.length >= 2))
  );

  if (cleanKws.length >= 2) {
    const combinedQuery = cleanKws.join(' ');
    const fallback: Array<{ query: string }> = [];
    const seen = new Set<string>([combinedQuery.toLowerCase()]);
    const addFallback = (q: string) => {
      const key = q.trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      fallback.push({ query: q.trim() });
    };

    for (const kw of cleanKws.slice(0, 6)) {
      addFallback(kw);
    }
    for (const code of okrbTerms.slice(0, 2)) {
      addFallback(code);
    }

    return {
      primary: [{ query: combinedQuery }],
      fallback,
    };
  }

  const singleTerms = getFilterSearchTerms(filter);
  if (singleTerms.length === 0) {
    return { primary: [{ query: '' }], fallback: [] };
  }
  return {
    primary: singleTerms.slice(0, 6).map((q) => ({ query: q })),
    fallback: [],
  };
}

export function sortTenderItems(items: TenderItem[], sort: ButbCatalogSort): TenderItem[] {
  if (sort === 'default') return items;
  const copy = [...items];
  copy.sort((a, b) => {
    if (sort === 'deadline') {
      const da = a.deadlineAt ? new Date(a.deadlineAt).getTime() : Number.MAX_SAFE_INTEGER;
      const db = b.deadlineAt ? new Date(b.deadlineAt).getTime() : Number.MAX_SAFE_INTEGER;
      return da - db;
    }
    if (sort === 'date') {
      const pa = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const pb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return pb - pa;
    }
    if (sort === 'budget_desc') {
      return (b.budgetAmount || 0) - (a.budgetAmount || 0);
    }
    return (a.budgetAmount || Number.MAX_SAFE_INTEGER) - (b.budgetAmount || Number.MAX_SAFE_INTEGER);
  });
  return copy;
}

async function runWithConcurrency<T, R>(
  list: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(list.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, list.length) }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= list.length) break;
      results[idx] = await worker(list[idx], idx);
      if (idx + 1 < list.length) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }
  });
  await Promise.all(runners);
  return results;
}

async function fetchButbDatePoolUpstream(
  cleanTerm: string,
  minDeadlineYmd: string,
  upstreamSp: TenderSearchParams | undefined,
  cacheKey: string,
  dbKey: string,
  fallbackEntry?: CachedPool
): Promise<TenderItem[]> {
  const existing = inFlightButbPoolRequests.get(cacheKey);
  if (existing) return existing;

  const isUnfilteredBase = !cleanTerm && !upstreamSp;
  const maxPages = isUnfilteredBase
    ? BUTB_FOREGROUND_BASE_MAX_PAGES
    : BUTB_FILTERED_SCAN_MAX_PAGES;

  const task = enqueueButbUpstream(async () => {
    try {
      let res: Awaited<ReturnType<typeof fetchPptButbOffersActiveDeadline>>;
      try {
        res = await fetchPptButbOffersActiveDeadline({
          keyword: cleanTerm,
          minDeadlineYmd,
          searchParams: upstreamSp,
          startPage: 1,
          maxPages,
        });
      } catch (err) {
        await new Promise((r) => setTimeout(r, 300));
        res = await fetchPptButbOffersActiveDeadline({
          keyword: cleanTerm,
          minDeadlineYmd,
          searchParams: upstreamSp,
          startPage: 1,
          maxPages,
        });
      }

      const collected = new Map<string, TenderItem>();
      for (const rawItem of res.items) {
        const stamped = stampTenderPriceMark(rawItem);
        if (isTenderDeadlineActive(stamped, minDeadlineYmd)) {
          collected.set(stamped.id, stamped);
        }
      }

      const freshItems = Array.from(collected.values());
      if (freshItems.length > 0) {
        await upsertPlatformTenders('ppt_butb', freshItems).catch(() => {});
      }
      void updatePlatformSyncState('ppt_butb', {
        status: 'ok',
        latencyMs: res.latencyMs,
      }).catch(() => {});

      // Merge persisted active-deadline ppt_butb items from SQLite (including deeper backfill pages)
      const dbPoolItems = await queryPlatformTendersFromDb({
        platformId: 'ppt_butb',
        searchParams: upstreamSp,
        limit: 50000,
      }).catch(() => [] as TenderItem[]);
      for (const dbItem of dbPoolItems) {
        if (!collected.has(dbItem.id) && isTenderDeadlineActive(dbItem, minDeadlineYmd)) {
          if (!cleanTerm || matchesPhrase(buildItemSearchHaystack(dbItem), cleanTerm)) {
            collected.set(dbItem.id, dbItem);
          }
        }
      }

      const items = Array.from(collected.values());
      butbDatePoolCache.set(cacheKey, {
        items,
        latencyMs: res.latencyMs,
        cachedAt: Date.now(),
      });
      pruneMapIfNeeded(butbDatePoolCache, 180);
      void setSharedCacheEntry(
        dbKey,
        'ppt_butb',
        { items, latencyMs: res.latencyMs },
        SHARED_CACHE_TTL_MS,
        {
          kind: 'butb_date_pool',
          keyword: cleanTerm,
          minDeadlineYmd,
        }
      ).catch(() => {});
      return items;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Ошибка загрузки БУТБ';
      void updatePlatformSyncState('ppt_butb', { status: 'error', error: errMsg }).catch(() => {});
      if (fallbackEntry) return fallbackEntry.items;
      throw err;
    }
  }).finally(() => {
    inFlightButbPoolRequests.delete(cacheKey);
  });

  inFlightButbPoolRequests.set(cacheKey, task);
  return task;
}

async function getButbFromStartDatePool(
  term: string,
  refresh = false,
  bypassCooldown = false,
  searchParams?: TenderSearchParams
): Promise<TenderItem[]> {
  const cleanTerm = term.trim();
  const startDateYmd = getCurrentMinDeadlineYmd();
  const upstreamSp = extractButbUpstreamSearchParams(searchParams);
  const upSig = serializeSearchParams(upstreamSp);

  if (!bypassCooldown && !upSig) {
    recordHotQuery(cleanTerm, 'date');
  }

  const cacheKey = `${startDateYmd}::${cleanTerm.toLowerCase()}${upSig ? `::sp:${sha1Key(upSig)}` : ''}`;
  const dbKey = makeBoundedDbKey('butb:datepool', cacheKey);
  const now = Date.now();

  let cached = butbDatePoolCache.get(cacheKey);
  if (!cached) {
    try {
      const dbEntry = await getSharedCacheEntry<{ items: TenderItem[]; latencyMs?: number }>(dbKey);
      if (dbEntry?.payload && Array.isArray(dbEntry.payload.items)) {
        cached = {
          items: dbEntry.payload.items
            .map(stampTenderPriceMark)
            .filter((it) => isTenderDeadlineActive(it, startDateYmd)),
          latencyMs: Number(dbEntry.payload.latencyMs) || 1,
          cachedAt: dbEntry.fetchedAtMs,
        };
        butbDatePoolCache.set(cacheKey, cached);
        pruneMapIfNeeded(butbDatePoolCache, 180);
      }
    } catch {
      // Ignore L2 read error
    }
  }

  let baseItems: TenderItem[];
  if (cached && !bypassCooldown) {
    const ageMs = now - cached.cachedAt;
    if (ageMs < SHARED_CACHE_TTL_MS && (!refresh || ageMs < MANUAL_REFRESH_COOLDOWN_MS)) {
      baseItems = cached.items;
    } else if (!refresh && ageMs < SHARED_CACHE_STALE_GRACE_MS) {
      void fetchButbDatePoolUpstream(
        cleanTerm,
        startDateYmd,
        upstreamSp,
        cacheKey,
        dbKey,
        cached
      ).catch(() => {});
      baseItems = cached.items;
    } else {
      baseItems = await fetchButbDatePoolUpstream(
        cleanTerm,
        startDateYmd,
        upstreamSp,
        cacheKey,
        dbKey,
        cached
      );
    }
  } else {
    baseItems = await fetchButbDatePoolUpstream(
      cleanTerm,
      startDateYmd,
      upstreamSp,
      cacheKey,
      dbKey,
      cached
    );
  }

  const localSp: TenderSearchParams | undefined = searchParams
    ? {
        ...searchParams,
        num: undefined,
        tnved: undefined,
        fabricator: undefined,
        description: undefined,
        isProducer: undefined,
        statusOffer: undefined,
        ...(cleanTerm && searchParams.text?.trim().toLowerCase() === cleanTerm.toLowerCase()
          ? { text: undefined }
          : {}),
      }
    : undefined;

  return baseItems.filter((item) => {
    if (!isTenderDeadlineActive(item, startDateYmd)) return false;
    if (localSp && !matchesSearchParams(item, localSp)) return false;
    return true;
  });
}

async function computeCascadeKeywordUpstream(
  cleanWord: string,
  sort: ButbCatalogSort,
  cacheKey: string,
  dbKey: string,
  forceUpstream: boolean,
  fallbackEntry?: CachedPool
): Promise<TenderItem[]> {
  const existing = inFlightCascadeRequests.get(cacheKey);
  if (existing) return existing;

  const task = (async () => {
    const stages = splitKeywordCascadeStages(cleanWord);
    if (stages.length === 0) return [];

    const startDateYmd = getCurrentMinDeadlineYmd();
    const collectedMap = new Map<string, TenderItem>();

    const collectFromPool = (pool: TenderItem[]) => {
      for (const item of pool) {
        if (
          !collectedMap.has(item.id) &&
          isTenderDeadlineActive(item, startDateYmd) &&
          matchesPhrase(buildItemSearchHaystack(item), cleanWord)
        ) {
          collectedMap.set(item.id, item);
        }
      }
    };

    try {
      const combinedQuery = stages.join(' ');
      const firstPool = await getButbFromStartDatePool(combinedQuery, forceUpstream, forceUpstream);
      collectFromPool(firstPool);

      if (collectedMap.size === 0 && stages[0].toLowerCase() !== combinedQuery.toLowerCase()) {
        const stage0Pool = await getButbFromStartDatePool(stages[0], forceUpstream, forceUpstream);
        collectFromPool(stage0Pool);
      }

      if (collectedMap.size === 0) {
        const fullBasePool = await getButbFromStartDatePool('', false, false);
        collectFromPool(fullBasePool);
      }

      const sorted = sortTenderItems(Array.from(collectedMap.values()), sort);
      cascadeCache.set(cacheKey, { items: sorted, cachedAt: Date.now() });
      pruneMapIfNeeded(cascadeCache, 150);
      void setSharedCacheEntry(dbKey, 'ppt_butb', { items: sorted }, SHARED_CACHE_TTL_MS, {
        kind: 'butb_cascade',
        keyword: cleanWord,
        sort,
      }).catch(() => {});
      return sorted;
    } catch (err) {
      if (fallbackEntry) return fallbackEntry.items;
      throw err;
    }
  })().finally(() => {
    inFlightCascadeRequests.delete(cacheKey);
  });

  inFlightCascadeRequests.set(cacheKey, task);
  return task;
}

async function getCascadeKeywordMatchedItems(
  rawWord: string,
  sort: ButbCatalogSort,
  refresh = false,
  bypassCooldown = false
): Promise<TenderItem[]> {
  const cleanWord = rawWord.trim();
  const stages = splitKeywordCascadeStages(cleanWord);
  if (stages.length === 0) return [];

  const startDateYmd = getCurrentMinDeadlineYmd();
  const cacheKey = `${startDateYmd}::${cleanWord.toLowerCase()}::${sort}`;
  const dbKey = makeBoundedDbKey('butb:cascade', cacheKey);
  const now = Date.now();

  let cached = cascadeCache.get(cacheKey);
  if (!cached) {
    try {
      const dbEntry = await getSharedCacheEntry<{ items: TenderItem[] }>(dbKey);
      if (dbEntry && dbEntry.payload && Array.isArray(dbEntry.payload.items)) {
        cached = {
          items: dbEntry.payload.items
            .map(stampTenderPriceMark)
            .filter((it) => isTenderDeadlineActive(it, startDateYmd)),
          cachedAt: dbEntry.fetchedAtMs,
        };
        cascadeCache.set(cacheKey, cached);
        pruneMapIfNeeded(cascadeCache, 150);
      }
    } catch {
      // Ignore L2 error
    }
  }

  if (cached && !bypassCooldown) {
    const ageMs = now - cached.cachedAt;
    if (ageMs < SHARED_CACHE_TTL_MS && (!refresh || ageMs < MANUAL_REFRESH_COOLDOWN_MS)) {
      return cached.items;
    }
    if (!refresh && ageMs < SHARED_CACHE_STALE_GRACE_MS) {
      void computeCascadeKeywordUpstream(cleanWord, sort, cacheKey, dbKey, false, cached).catch(
        () => {}
      );
      return cached.items;
    }
  }

  return computeCascadeKeywordUpstream(
    cleanWord,
    sort,
    cacheKey,
    dbKey,
    bypassCooldown || refresh,
    cached
  );
}

async function computeComplexFilterUpstream(
  filter: SavedFilter,
  sort: ButbCatalogSort,
  cacheKey: string,
  dbKey: string,
  forceUpstream: boolean,
  fallbackEntry?: CachedPool
): Promise<TenderItem[]> {
  const existing = inFlightComplexRequests.get(cacheKey);
  if (existing) return existing;

  const task = (async () => {
    const queryPlan = buildComplexQueryTerms(filter);
    const startDateYmd = getCurrentMinDeadlineYmd();
    const collectedMap = new Map<string, TenderItem>();

    const collectMatching = (pool: TenderItem[]) => {
      for (const item of pool) {
        if (
          !collectedMap.has(item.id) &&
          isTenderDeadlineActive(item, startDateYmd) &&
          matchesSavedFilter(item, filter)
        ) {
          collectedMap.set(item.id, item);
        }
      }
    };

    try {
      for (const { query: term } of queryPlan.primary) {
        const pool = await getButbFromStartDatePool(term, forceUpstream, forceUpstream);
        collectMatching(pool);
      }

      if (collectedMap.size === 0 && queryPlan.fallback.length > 0) {
        for (const entry of queryPlan.fallback) {
          const pool = await getButbFromStartDatePool(entry.query, forceUpstream, forceUpstream);
          collectMatching(pool);
          if (collectedMap.size > 0) break;
        }
      }

      const sorted = sortTenderItems(Array.from(collectedMap.values()), sort);
      complexFilterCache.set(cacheKey, { items: sorted, cachedAt: Date.now() });
      pruneMapIfNeeded(complexFilterCache, 80);
      void setSharedCacheEntry(dbKey, 'ppt_butb', { items: sorted }, SHARED_CACHE_TTL_MS, {
        kind: 'butb_complex',
        sort,
      }).catch(() => {});
      return sorted;
    } catch (err) {
      if (fallbackEntry) return fallbackEntry.items;
      throw err;
    }
  })().finally(() => {
    inFlightComplexRequests.delete(cacheKey);
  });

  inFlightComplexRequests.set(cacheKey, task);
  return task;
}

async function getComplexFilterMatchedItems(
  filter: SavedFilter,
  sort: ButbCatalogSort,
  refresh = false,
  bypassCooldown = false
): Promise<TenderItem[]> {
  const startDateYmd = getCurrentMinDeadlineYmd();
  const sig = JSON.stringify({
    startDateYmd,
    kw: [...filter.keywords].map((s) => s.trim().toLowerCase()).sort(),
    ex: [...filter.excludeWords].map((s) => s.trim().toLowerCase()).sort(),
    okrb: [...filter.okrbCodes].map((s) => s.trim().toLowerCase()).sort(),
    unp: [...filter.unpList].map((s) => s.trim()).sort(),
    reg: filter.region.trim().toLowerCase(),
    ind: [...filter.industries].map((s) => s.trim().toLowerCase()).sort(),
    min: filter.minBudget,
    max: filter.maxBudget,
    pl: [...filter.platforms].sort(),
  });
  const cacheKey = `${sig}::${sort}`;
  const dbKey = makeBoundedDbKey('butb:complex', cacheKey);
  const now = Date.now();

  let cached = complexFilterCache.get(cacheKey);
  if (!cached) {
    try {
      const dbEntry = await getSharedCacheEntry<{ items: TenderItem[] }>(dbKey);
      if (dbEntry && dbEntry.payload && Array.isArray(dbEntry.payload.items)) {
        cached = {
          items: dbEntry.payload.items
            .map(stampTenderPriceMark)
            .filter((it) => isTenderDeadlineActive(it, startDateYmd)),
          cachedAt: dbEntry.fetchedAtMs,
        };
        complexFilterCache.set(cacheKey, cached);
        pruneMapIfNeeded(complexFilterCache, 80);
      }
    } catch {
      // Ignore L2 error
    }
  }

  if (cached && !bypassCooldown) {
    const ageMs = now - cached.cachedAt;
    if (ageMs < SHARED_CACHE_TTL_MS && (!refresh || ageMs < MANUAL_REFRESH_COOLDOWN_MS)) {
      return cached.items;
    }
    if (!refresh && ageMs < SHARED_CACHE_STALE_GRACE_MS) {
      void computeComplexFilterUpstream(filter, sort, cacheKey, dbKey, false, cached).catch(
        () => {}
      );
      return cached.items;
    }
  }

  return computeComplexFilterUpstream(
    filter,
    sort,
    cacheKey,
    dbKey,
    bypassCooldown || refresh,
    cached
  );
}

async function computePriceBoundsForSingleTerm(
  term: string,
  refresh = false,
  bypassCooldown = false,
  searchParams?: TenderSearchParams
): Promise<PriceBounds | null> {
  const pool = await getButbFromStartDatePool(term, refresh, bypassCooldown, searchParams);
  return computeBoundsFromItems(pool);
}

// =========================================================================
// Portal Catalog Fetchers (goszakupki, icetrade, gias, ahstep -> SQLite)
// =========================================================================

export async function fetchPortalCatalog(
  platformId: PortalPlatformId,
  options: {
    searchParams?: TenderSearchParams;
    query?: string;
    refresh?: boolean;
    bypassCooldown?: boolean;
    userAgent?: string;
  } = {}
): Promise<{
  items: TenderItem[];
  requestUrl: string;
  totalHint?: string;
  debugInfo?: PortalDebugInfo;
  latencyMs: number;
  portalError?: PortalErrorInfo;
  fromDbFallback?: boolean;
}> {
  const effectiveParams: TenderSearchParams = { ...(options.searchParams || {}) };
  if (options.query?.trim() && !effectiveParams.text?.trim()) {
    effectiveParams.text = options.query.trim();
  }
  const minDeadlineYmd = getCurrentMinDeadlineYmd();
  const spSig = serializeSearchParams(effectiveParams);
  const cacheKey = `${platformId}::${minDeadlineYmd}::${spSig ? sha1Key(spSig) : 'base'}`;
  const dbCacheKey = makeBoundedDbKey('portal:cat', cacheKey);
  const requestUrl = buildSearchUrl(platformId, effectiveParams);
  const now = Date.now();
  const refresh = Boolean(options.refresh);
  const bypassCooldown = Boolean(options.bypassCooldown);

  let cached = portalCatalogCache.get(cacheKey);
  if (!cached) {
    try {
      const dbEntry = await getSharedCacheEntry<{
        items: TenderItem[];
        requestUrl: string;
        totalHint?: string;
        debugInfo?: PortalDebugInfo;
        latencyMs: number;
      }>(dbCacheKey);
      if (dbEntry?.payload && Array.isArray(dbEntry.payload.items)) {
        cached = {
          items: dbEntry.payload.items
            .map(stampTenderPriceMark)
            .filter((it) => isTenderDeadlineActive(it, minDeadlineYmd)),
          requestUrl: dbEntry.payload.requestUrl || requestUrl,
          totalHint: dbEntry.payload.totalHint,
          debugInfo: dbEntry.payload.debugInfo,
          latencyMs: Number(dbEntry.payload.latencyMs) || 1,
          cachedAt: dbEntry.fetchedAtMs,
        };
        portalCatalogCache.set(cacheKey, cached);
        pruneMapIfNeeded(portalCatalogCache, 120);
      }
    } catch {
      // Ignore L2 read error
    }
  }

  if (cached && !bypassCooldown) {
    const ageMs = now - cached.cachedAt;
    if (ageMs < SHARED_CACHE_TTL_MS && (!refresh || ageMs < MANUAL_REFRESH_COOLDOWN_MS)) {
      return {
        items: cached.items,
        requestUrl: cached.requestUrl,
        totalHint: cached.totalHint,
        debugInfo: cached.debugInfo,
        latencyMs: 1,
      };
    }
  }

  const recentFail = portalErrorCooldown.get(cacheKey);
  if (
    !refresh &&
    !bypassCooldown &&
    recentFail &&
    now - recentFail.failedAt < PORTAL_ERROR_COOLDOWN_MS
  ) {
    const dbFallback = await queryPlatformTendersFromDb({
      platformId,
      searchParams: effectiveParams,
      limit: 50000,
    }).catch(() => [] as TenderItem[]);
    return {
      items: dbFallback.filter((it) => isTenderDeadlineActive(it, minDeadlineYmd)),
      requestUrl,
      latencyMs: 0,
      portalError: recentFail.portalError,
      fromDbFallback: dbFallback.length > 0,
    };
  }

  const executeLive = async (): Promise<CachedPortalCatalog> => {
    const existingInFlight = inFlightPortalRequests.get(cacheKey);
    if (existingInFlight) return existingInFlight;

    const task = (async () => {
      const started = Date.now();
      const res = await fetchPostedTenders(effectiveParams, platformId, options.userAgent, {
        minDeadlineYmd,
      });
      const items = res.items
        .map((s) => stampTenderPriceMark(tenderSummaryToTenderItem(s, platformId)))
        .filter((it) => isTenderDeadlineActive(it, minDeadlineYmd));
      const latencyMs = Date.now() - started;

      if (items.length > 0) {
        await upsertPlatformTenders(platformId, items);
      }
      await updatePlatformSyncState(platformId, {
        status: 'ok',
        latencyMs,
      });

      const entry: CachedPortalCatalog = {
        items,
        requestUrl: res.requestUrl,
        totalHint: res.totalHint,
        debugInfo: res.debugInfo,
        latencyMs,
        cachedAt: Date.now(),
      };
      portalCatalogCache.set(cacheKey, entry);
      portalErrorCooldown.delete(cacheKey);
      pruneMapIfNeeded(portalCatalogCache, 120);
      void setSharedCacheEntry(
        dbCacheKey,
        platformId,
        {
          items,
          requestUrl: res.requestUrl,
          totalHint: res.totalHint,
          debugInfo: res.debugInfo,
          latencyMs,
        },
        SHARED_CACHE_TTL_MS,
        { kind: 'portal_catalog', platformId }
      ).catch(() => {});
      return entry;
    })().finally(() => {
      inFlightPortalRequests.delete(cacheKey);
    });

    inFlightPortalRequests.set(cacheKey, task);
    return task;
  };

  try {
    const live = await executeLive();
    return {
      items: live.items,
      requestUrl: live.requestUrl,
      totalHint: live.totalHint,
      debugInfo: live.debugInfo,
      latencyMs: live.latencyMs,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : `Не удалось загрузить данные с ${platformId}`;
    const code = err instanceof UpstreamFetchError ? err.code : 'UPSTREAM_ERROR';
    const details = err instanceof UpstreamFetchError ? err.details : String(err);

    void updatePlatformSyncState(platformId, {
      status: 'error',
      error: message,
    }).catch(() => {});

    const portalError: PortalErrorInfo = {
      platform: platformId,
      error: message,
      code,
      details,
      requestUrl,
    };
    portalErrorCooldown.set(cacheKey, { portalError, failedAt: Date.now() });
    pruneMapIfNeeded(portalErrorCooldown, 120);

    if (cached) {
      return {
        items: cached.items,
        requestUrl: cached.requestUrl,
        totalHint: cached.totalHint,
        debugInfo: cached.debugInfo,
        latencyMs: 1,
        portalError,
        fromDbFallback: true,
      };
    }

    const dbFallback = await queryPlatformTendersFromDb({
      platformId,
      searchParams: effectiveParams,
      limit: 50000,
    }).catch(() => [] as TenderItem[]);

    return {
      items: dbFallback,
      requestUrl,
      latencyMs: 0,
      portalError,
      fromDbFallback: dbFallback.length > 0,
    };
  }
}

export async function computeSelectionPriceBounds(options: {
  q?: string;
  keywords?: string[];
  filters?: SavedFilter[];
  platforms?: PlatformId[];
  searchParams?: TenderSearchParams;
  refresh?: boolean;
  userAgent?: string;
}): Promise<PriceBounds | null> {
  const refresh = Boolean(options.refresh);
  const customQuery = (options.q || options.searchParams?.text || '').trim();
  const platforms: PlatformId[] =
    Array.isArray(options.platforms) && options.platforms.length > 0
      ? options.platforms
      : ['ppt_butb'];
  const useButb = platforms.includes('ppt_butb');
  const portalPlatforms = platforms.filter(isPortalPlatform);

  const simpleTerms: string[] = [];
  const cascadeTerms: string[] = [];
  const complexFilters: SavedFilter[] = [];
  const seen = new Set<string>();

  if (!customQuery) {
    for (const rawKw of options.keywords || []) {
      const t = rawKw.trim();
      if (t.length < 2) continue;
      const key = t.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (isCascadeKeyword(t)) cascadeTerms.push(t);
      else simpleTerms.push(t);
    }

    for (const f of options.filters || []) {
      if (f.platforms.length > 0 && !platforms.some((pid) => f.platforms.includes(pid))) {
        continue;
      }
      if (isSimpleButbFilter(f)) {
        for (const t of getFilterSearchTerms(f)) {
          const key = t.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            simpleTerms.push(t);
          }
        }
        continue;
      }
      complexFilters.push(f);
    }
  }

  const boundsList: Array<PriceBounds | null> = [];

  if (useButb) {
    try {
      const hasSp = hasAnySearchParams(options.searchParams);
      if (customQuery) {
        if (isCascadeKeyword(customQuery)) {
          const matched = (await getCascadeKeywordMatchedItems(customQuery, 'default', refresh)).filter(
            (it) => !hasSp || matchesSearchParams(it, options.searchParams)
          );
          boundsList.push(computeBoundsFromItems(matched));
        } else {
          boundsList.push(
            await computePriceBoundsForSingleTerm(
              customQuery,
              refresh,
              false,
              options.searchParams
            )
          );
        }
      } else if (simpleTerms.length === 0 && cascadeTerms.length === 0 && complexFilters.length === 0) {
        boundsList.push(
          await computePriceBoundsForSingleTerm('', refresh, false, options.searchParams)
        );
      } else {
        for (const term of simpleTerms) {
          boundsList.push(
            await computePriceBoundsForSingleTerm(term, refresh, false, options.searchParams)
          );
        }
        for (const cw of cascadeTerms) {
          const items = (await getCascadeKeywordMatchedItems(cw, 'default', refresh)).filter(
            (it) => !hasSp || matchesSearchParams(it, options.searchParams)
          );
          boundsList.push(computeBoundsFromItems(items));
        }
        for (const f of complexFilters) {
          const items = (await getComplexFilterMatchedItems(f, 'default', refresh)).filter(
            (it) => !hasSp || matchesSearchParams(it, options.searchParams)
          );
          boundsList.push(computeBoundsFromItems(items));
        }
      }
    } catch {
      const dbButbBounds = await computePlatformPriceBoundsFromDb(
        ['ppt_butb'],
        options.searchParams,
        customQuery,
        [...simpleTerms, ...cascadeTerms]
      ).catch(() => null);
      if (dbButbBounds) {
        boundsList.push({ min: dbButbBounds.min, max: dbButbBounds.max });
      }
    }
  }

  if (portalPlatforms.length > 0) {
    const portalKeywords = !customQuery ? [...simpleTerms, ...cascadeTerms] : [];
    const dbPortalBounds = await computePlatformPriceBoundsFromDb(
      portalPlatforms,
      options.searchParams,
      customQuery,
      portalKeywords
    ).catch(() => null);
    if (dbPortalBounds) {
      boundsList.push({ min: dbPortalBounds.min, max: dbPortalBounds.max });
    }
    const portalFilterParams: TenderSearchParams = {
      ...(options.searchParams || {}),
      ...(customQuery && !options.searchParams?.text ? { text: customQuery } : {}),
    };
    for (const cachedEntry of portalCatalogCache.values()) {
      let relevant = cachedEntry.items.filter(
        (i) =>
          portalPlatforms.includes(i.platformId as PortalPlatformId) &&
          isTenderDeadlineActive(i) &&
          matchesSearchParams(i, portalFilterParams)
      );
      if (portalKeywords.length > 0) {
        relevant = relevant.filter((i) =>
          portalKeywords.some((kw) => matchesPhrase(buildItemSearchHaystack(i), kw))
        );
      }
      if (relevant.length > 0) {
        boundsList.push(computeBoundsFromItems(relevant));
      }
    }
  }

  return mergeBounds(boundsList);
}

export async function computeCatalogCounts(options: {
  keywords: string[];
  filters: SavedFilter[];
  platforms?: PlatformId[];
  refresh?: boolean;
}): Promise<{
  keywordCounts: Record<string, number>;
  filterCounts: Record<string, number>;
  previewItems: TenderItem[];
}> {
  const refresh = Boolean(options.refresh);
  const platforms: PlatformId[] =
    Array.isArray(options.platforms) && options.platforms.length > 0
      ? options.platforms
      : ['ppt_butb'];
  const useButb = platforms.includes('ppt_butb');
  const portalPlatforms = platforms.filter(isPortalPlatform);

  const cleanKeywords = Array.from(
    new Set(options.keywords.map((k) => k.trim()).filter((k) => k.length >= 2))
  );

  const simpleTermMap = new Map<string, string>();
  const cascadeKeywords: string[] = [];

  for (const kw of cleanKeywords) {
    const key = kw.toLowerCase();
    if (isCascadeKeyword(kw)) {
      cascadeKeywords.push(kw);
    } else if (!simpleTermMap.has(key)) {
      simpleTermMap.set(key, kw);
    }
  }

  for (const f of options.filters) {
    if (f.platforms.length > 0 && !platforms.some((pid) => f.platforms.includes(pid))) {
      continue;
    }
    if (isSimpleButbFilter(f)) {
      for (const t of getFilterSearchTerms(f)) {
        const key = t.toLowerCase();
        if (!simpleTermMap.has(key)) simpleTermMap.set(key, t);
      }
    }
  }

  // Load stored + cached portal items once for local keyword matching counts
  const minDeadlineYmd = getCurrentMinDeadlineYmd();
  const portalItemsMap = new Map<string, TenderItem>();
  for (const pid of portalPlatforms) {
    const rows = await queryPlatformTendersFromDb({ platformId: pid, limit: 50000 }).catch(
      () => [] as TenderItem[]
    );
    for (const r of rows) {
      if (isTenderDeadlineActive(r, minDeadlineYmd)) {
        portalItemsMap.set(r.id, r);
      }
    }
  }
  for (const cachedEntry of portalCatalogCache.values()) {
    for (const item of cachedEntry.items) {
      if (
        portalPlatforms.includes(item.platformId as PortalPlatformId) &&
        !portalItemsMap.has(item.id) &&
        isTenderDeadlineActive(item, minDeadlineYmd)
      ) {
        portalItemsMap.set(item.id, stampTenderPriceMark(item));
      }
    }
  }
  const storedPortalItems = Array.from(portalItemsMap.values());

  const termCounts = new Map<string, number>();
  const previewMap = new Map<string, TenderItem>();

  await runWithConcurrency(Array.from(simpleTermMap.entries()), 1, async ([key, term]) => {
    let totalForTerm = 0;
    if (useButb) {
      try {
        const pool = await getButbFromStartDatePool(term, refresh, false);
        totalForTerm += pool.length;
        for (const item of pool.slice(0, 20)) {
          if (!previewMap.has(item.id)) previewMap.set(item.id, item);
        }
      } catch {
        // Ignore single platform error
      }
    }
    for (const item of storedPortalItems) {
      if (matchesPhrase(buildItemSearchHaystack(item), term)) {
        totalForTerm += 1;
        if (!previewMap.has(item.id)) previewMap.set(item.id, item);
      }
    }
    termCounts.set(key, totalForTerm);
  });

  await runWithConcurrency(cascadeKeywords, 1, async (cw) => {
    let totalCascade = 0;
    if (useButb) {
      try {
        const matched = await getCascadeKeywordMatchedItems(cw, 'default', refresh);
        totalCascade += matched.length;
        for (const item of matched.slice(0, 20)) {
          if (!previewMap.has(item.id)) previewMap.set(item.id, item);
        }
      } catch {
        // Ignore
      }
    }
    for (const item of storedPortalItems) {
      if (matchesPhrase(buildItemSearchHaystack(item), cw)) {
        totalCascade += 1;
        if (!previewMap.has(item.id)) previewMap.set(item.id, item);
      }
    }
    termCounts.set(cw.toLowerCase(), totalCascade);
  });

  const keywordCounts: Record<string, number> = {};
  for (const kw of cleanKeywords) {
    keywordCounts[kw.toLowerCase()] = termCounts.get(kw.toLowerCase()) ?? 0;
  }

  const filterCounts: Record<string, number> = {};
  await runWithConcurrency(options.filters, 1, async (f) => {
    if (f.platforms.length > 0 && !platforms.some((pid) => f.platforms.includes(pid))) {
      filterCounts[f.id] = 0;
      return;
    }
    if (isSimpleButbFilter(f)) {
      const fTerms = getFilterSearchTerms(f);
      if (fTerms.length > 0) {
        let sum = 0;
        for (const t of fTerms) {
          sum += termCounts.get(t.toLowerCase()) ?? 0;
        }
        filterCounts[f.id] = sum;
        return;
      }
    }
    let count = 0;
    if (useButb) {
      try {
        const matched = await getComplexFilterMatchedItems(f, 'default', refresh);
        count += matched.length;
        for (const item of matched.slice(0, 20)) {
          if (!previewMap.has(item.id)) previewMap.set(item.id, item);
        }
      } catch {
        // Ignore
      }
    }
    filterCounts[f.id] = count;
  });

  return {
    keywordCounts,
    filterCounts,
    previewItems: Array.from(previewMap.values()).slice(0, 200),
  };
}

export async function queryMultiCatalog(options: {
  q?: string;
  keywords?: string[];
  filters?: SavedFilter[];
  platforms?: PlatformId[];
  allPlatforms?: PlatformId[];
  page?: number;
  pageSize?: number;
  sort?: ButbCatalogSort;
  minBudget?: number | null;
  maxBudget?: number | null;
  includeWithoutPrice?: boolean;
  refresh?: boolean;
  searchParams?: TenderSearchParams;
  userAgent?: string;
  platformMeta: { name: string; endpoint: string; format: string };
  platformMetaMap?: Partial<Record<PlatformId, { name: string; endpoint: string; format: string }>>;
}): Promise<{
  items: TenderItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  latencyMs: number;
  priceBounds: PriceBounds | null;
  platformStat: PlatformStat;
  platformStats: PlatformStat[];
  platformCounts?: Partial<Record<PlatformId, number>>;
  requestUrls: Partial<Record<PlatformId, string>>;
  platformErrors: Partial<Record<PlatformId, PortalErrorInfo>>;
  debugInfo?: PortalDebugInfo;
  totalHint?: string;
}> {
  const started = Date.now();
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const pageSize = Math.min(50, Math.max(1, Math.floor(Number(options.pageSize) || 20)));
  const sort: ButbCatalogSort = options.sort || 'default';
  const refresh = Boolean(options.refresh);
  const searchParams = options.searchParams;
  const customQuery = (options.q || searchParams?.text || '').trim();
  const platforms: PlatformId[] =
    Array.isArray(options.platforms) && options.platforms.length > 0
      ? Array.from(new Set(options.platforms))
      : ['ppt_butb'];

  const butbMeta = options.platformMetaMap?.ppt_butb || options.platformMeta;
  const useButb = platforms.includes('ppt_butb');
  const portalPlatforms = platforms.filter(isPortalPlatform);
  const isSingleButb = useButb && portalPlatforms.length === 0;

  const minBudget =
    typeof options.minBudget === 'number' && Number.isFinite(options.minBudget)
      ? options.minBudget
      : null;
  const maxBudget =
    typeof options.maxBudget === 'number' && Number.isFinite(options.maxBudget)
      ? options.maxBudget
      : null;
  const hasBudgetFilter = minBudget !== null || maxBudget !== null;
  const includeWithoutPrice =
    typeof options.includeWithoutPrice === 'boolean'
      ? options.includeWithoutPrice
      : !hasBudgetFilter;
  const needsBudgetPoolFilter = hasBudgetFilter || !includeWithoutPrice;

  const simpleTermMap = new Map<string, string>();
  const cascadeTerms: string[] = [];
  const complexFilters: SavedFilter[] = [];

  if (!customQuery) {
    for (const rawKw of options.keywords || []) {
      const t = rawKw.trim();
      if (t.length < 2) continue;
      const key = t.toLowerCase();
      if (isCascadeKeyword(t)) {
        if (!cascadeTerms.some((c) => c.toLowerCase() === key)) {
          cascadeTerms.push(t);
        }
      } else if (!simpleTermMap.has(key)) {
        simpleTermMap.set(key, t);
      }
    }

    for (const f of options.filters || []) {
      if (f.platforms.length > 0 && !platforms.some((pid) => f.platforms.includes(pid))) {
        continue;
      }
      if (isSimpleButbFilter(f)) {
        const fTerms = getFilterSearchTerms(f);
        if (fTerms.length > 0) {
          for (const t of fTerms) {
            const key = t.toLowerCase();
            if (!simpleTermMap.has(key)) simpleTermMap.set(key, t);
          }
          continue;
        }
      }
      complexFilters.push(f);
    }
  }

  const terms = Array.from(simpleTermMap.values());
  const requestUrls: Partial<Record<PlatformId, string>> = {};
  const platformErrors: Partial<Record<PlatformId, PortalErrorInfo>> = {};

  // === Helper: Execute БУТБ catalog selection (active submission-deadline pool) ===
  const executeButbForSelection = async (): Promise<{
    items: TenderItem[];
    totalCount: number;
    bounds: PriceBounds | null;
    stat: PlatformStat;
    isPooled: boolean;
  }> => {
    const bStart = Date.now();
    const hasSp = hasAnySearchParams(searchParams, ['text']);
    const minDeadlineYmd = getCurrentMinDeadlineYmd();

    try {
      const mergedMap = new Map<string, TenderItem>();

      if (customQuery) {
        if (isCascadeKeyword(customQuery)) {
          const matched = (await getCascadeKeywordMatchedItems(customQuery, sort, refresh)).filter(
            (it) =>
              isTenderDeadlineActive(it, minDeadlineYmd) &&
              (!hasSp || matchesSearchParams(it, searchParams))
          );
          for (const item of matched) mergedMap.set(item.id, item);
        } else {
          const pool = await getButbFromStartDatePool(
            customQuery,
            refresh,
            false,
            searchParams
          );
          for (const item of pool) mergedMap.set(item.id, item);
        }
      } else if (terms.length === 0 && cascadeTerms.length === 0 && complexFilters.length === 0) {
        const pool = await getButbFromStartDatePool('', refresh, false, searchParams);
        for (const item of pool) mergedMap.set(item.id, item);
      } else {
        for (const term of terms) {
          const pool = await getButbFromStartDatePool(term, refresh, false, searchParams);
          for (const item of pool) mergedMap.set(item.id, item);
        }
        for (const cw of cascadeTerms) {
          const items = (await getCascadeKeywordMatchedItems(cw, sort, refresh)).filter(
            (it) =>
              isTenderDeadlineActive(it, minDeadlineYmd) &&
              (!hasSp || matchesSearchParams(it, searchParams))
          );
          for (const item of items) mergedMap.set(item.id, item);
        }
        for (const f of complexFilters) {
          const items = (await getComplexFilterMatchedItems(f, sort, refresh)).filter(
            (it) =>
              isTenderDeadlineActive(it, minDeadlineYmd) &&
              (!hasSp || matchesSearchParams(it, searchParams))
          );
          for (const item of items) mergedMap.set(item.id, item);
        }
      }

      const list = Array.from(mergedMap.values()).map(stampTenderPriceMark);
      return {
        items: list,
        totalCount: list.length,
        bounds: computeBoundsFromItems(list),
        stat: {
          id: 'ppt_butb',
          ...butbMeta,
          status: 'ok',
          count: list.length,
          latencyMs: Date.now() - bStart,
        },
        isPooled: true,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка загрузки БУТБ';
      platformErrors.ppt_butb = { platform: 'ppt_butb', error: msg, code: 'UPSTREAM_ERROR' };
      const dbFallback = await queryPlatformTendersFromDb({
        platformId: 'ppt_butb',
        searchParams: customQuery ? { ...(searchParams || {}), text: customQuery } : searchParams,
        limit: 50000,
      }).catch(() => [] as TenderItem[]);
      return {
        items: dbFallback,
        totalCount: dbFallback.length,
        bounds: computeBoundsFromItems(dbFallback),
        stat: {
          id: 'ppt_butb',
          ...butbMeta,
          status: 'error',
          count: dbFallback.length,
          latencyMs: Date.now() - bStart,
          error: msg,
        },
        isPooled: true,
      };
    }
  };

  // === Fast Path: Pure БУТБ catalog ===
  if (isSingleButb) {
    requestUrls.ppt_butb = 'https://ppt.butb.by/orderslist/?lang=ru&order_type=offers_substitution';
    const butbRes = await executeButbForSelection();
    const bounds = butbRes.bounds ?? computeBoundsFromItems(butbRes.items);
    const filtered = needsBudgetPoolFilter
      ? butbRes.items.filter((item) =>
          matchesBudgetRange(item, minBudget, maxBudget, includeWithoutPrice)
        )
      : butbRes.items;
    const effectiveSort: ButbCatalogSort = sort === 'default' ? 'date' : sort;
    const sorted = sortTenderItems(filtered, effectiveSort);
    const totalCount = sorted.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const pageItems = sorted.slice(start, start + pageSize);
    const latencyMs = Date.now() - started;

    const otherPlatforms = Array.isArray(options.allPlatforms)
      ? options.allPlatforms.filter((pid) => pid !== 'ppt_butb')
      : [];
    const extraCounts =
      otherPlatforms.length > 0
        ? await computeAllPlatformCounts({
            platforms: otherPlatforms,
            q: customQuery,
            keywords: options.keywords,
            filters: options.filters,
            minBudget,
            maxBudget,
            includeWithoutPrice,
            searchParams,
          }).catch(() => ({} as Partial<Record<PlatformId, number>>))
        : {};

    return {
      items: pageItems,
      totalCount,
      page: safePage,
      pageSize,
      totalPages,
      latencyMs,
      priceBounds: bounds,
      platformStat: { ...butbRes.stat, count: totalCount },
      platformStats: [{ ...butbRes.stat, count: totalCount }],
      platformCounts: { ...extraCounts, ppt_butb: totalCount },
      requestUrls,
      platformErrors,
    };
  }

  // === Multi-Platform & Portal Catalogs (goszakupki, icetrade, gias, ahstep [+ ppt_butb]) ===
  const allPlatformStats: PlatformStat[] = [];
  const mergedItemsMap = new Map<string, TenderItem>();
  const allBoundsParts: Array<PriceBounds | null> = [];
  let singlePortalDebugInfo: PortalDebugInfo | undefined;
  let singlePortalTotalHint: string | undefined;

  if (useButb) {
    requestUrls.ppt_butb = 'https://ppt.butb.by/orderslist/?lang=ru&order_type=offers_substitution';
    const butbRes = await executeButbForSelection();
    allPlatformStats.push(butbRes.stat);
    if (butbRes.bounds) allBoundsParts.push(butbRes.bounds);
    for (const item of butbRes.items) {
      if (!mergedItemsMap.has(item.id)) mergedItemsMap.set(item.id, item);
    }
  }

  // Query each portal in parallel (and also query SQLite persisted table!)
  const minDeadlineYmd = getCurrentMinDeadlineYmd();
  const portalTasks = portalPlatforms.map(async (pid) => {
    const meta = options.platformMetaMap?.[pid] || { name: pid, endpoint: '', format: 'HTML' };
    const portalRes = await fetchPortalCatalog(pid, {
      searchParams,
      query: customQuery,
      refresh,
      bypassCooldown: refresh,
      userAgent: options.userAgent,
    });
    requestUrls[pid] = portalRes.requestUrl;
    if (portalRes.portalError) {
      platformErrors[pid] = portalRes.portalError;
    }

    // Also include stored records from this platform's dedicated SQLite table that match query/searchParams
    const dbFilterParams: TenderSearchParams = {
      ...(searchParams || {}),
      ...(customQuery && !searchParams?.text ? { text: customQuery } : {}),
    };
    const dbStored = await queryPlatformTendersFromDb({
      platformId: pid,
      searchParams: dbFilterParams,
      limit: 50000,
    }).catch(() => [] as TenderItem[]);

    const combinedMap = new Map<string, TenderItem>();
    for (const liveItem of portalRes.items) {
      if (isTenderDeadlineActive(liveItem, minDeadlineYmd)) {
        combinedMap.set(liveItem.id, liveItem);
      }
    }
    for (const dbItem of dbStored) {
      if (!combinedMap.has(dbItem.id) && isTenderDeadlineActive(dbItem, minDeadlineYmd)) {
        combinedMap.set(dbItem.id, dbItem);
      }
    }

    let portalList = Array.from(combinedMap.values()).filter((it) =>
      matchesSearchParams(it, dbFilterParams)
    );
    if (!customQuery && (terms.length > 0 || cascadeTerms.length > 0)) {
      const kwList = [...terms, ...cascadeTerms];
      portalList = portalList.filter((it) =>
        kwList.some((kw) => matchesPhrase(buildItemSearchHaystack(it), kw))
      );
    }

    const portalStat: PlatformStat = {
      id: pid,
      ...meta,
      status: portalRes.portalError && portalList.length === 0 ? 'error' : 'ok',
      count: portalList.filter((it) =>
        matchesBudgetRange(it, minBudget, maxBudget, includeWithoutPrice)
      ).length,
      latencyMs: portalRes.latencyMs,
      ...(portalRes.portalError ? { error: portalRes.portalError.error } : {}),
    };

    return {
      pid,
      items: portalList,
      stat: portalStat,
      debugInfo: portalRes.debugInfo,
      totalHint: portalRes.totalHint,
    };
  });

  const portalResults = await Promise.all(portalTasks);
  for (const pr of portalResults) {
    allPlatformStats.push(pr.stat);
    for (const item of pr.items) {
      if (!mergedItemsMap.has(item.id)) mergedItemsMap.set(item.id, item);
    }
    if (portalPlatforms.length === 1 && !useButb) {
      singlePortalDebugInfo = pr.debugInfo;
      singlePortalTotalHint = pr.totalHint;
    }
  }

  const allPool = Array.from(mergedItemsMap.values()).map(stampTenderPriceMark);
  const computedPriceBounds = mergeBounds([
    ...allBoundsParts,
    computeBoundsFromItems(allPool),
  ]);

  const filteredPool = allPool.filter((item) =>
    matchesBudgetRange(item, minBudget, maxBudget, includeWithoutPrice)
  );
  const effectiveSort: ButbCatalogSort = sort === 'default' ? 'date' : sort;
  const sortedPool = sortTenderItems(filteredPool, effectiveSort);

  const totalCount = sortedPool.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const pageItems = sortedPool.slice(start, start + pageSize);
  const latencyMs = Date.now() - started;

  const computedCounts: Partial<Record<PlatformId, number>> = {};
  for (const st of allPlatformStats) {
    computedCounts[st.id] = st.count;
  }
  const missingPlatforms = Array.isArray(options.allPlatforms)
    ? options.allPlatforms.filter((pid) => computedCounts[pid] === undefined)
    : [];
  if (missingPlatforms.length > 0) {
    const extra = await computeAllPlatformCounts({
      platforms: missingPlatforms,
      q: customQuery,
      keywords: options.keywords,
      filters: options.filters,
      minBudget,
      maxBudget,
      includeWithoutPrice,
      searchParams,
    }).catch(() => ({} as Partial<Record<PlatformId, number>>));
    Object.assign(computedCounts, extra);
  }
  if (platforms.length === 1) {
    computedCounts[platforms[0]] = totalCount;
  }

  return {
    items: pageItems,
    totalCount,
    page: safePage,
    pageSize,
    totalPages,
    latencyMs,
    priceBounds: computedPriceBounds,
    platformStat: allPlatformStats[0] || {
      id: platforms[0],
      ...options.platformMeta,
      status: 'ok',
      count: totalCount,
      latencyMs,
    },
    platformStats: allPlatformStats,
    platformCounts: computedCounts,
    requestUrls,
    platformErrors,
    debugInfo: singlePortalDebugInfo,
    totalHint: singlePortalTotalHint,
  };
}

export async function computeAllPlatformCounts(options: {
  platforms: PlatformId[];
  q?: string;
  keywords?: string[];
  filters?: SavedFilter[];
  minBudget?: number | null;
  maxBudget?: number | null;
  includeWithoutPrice?: boolean;
  searchParams?: TenderSearchParams;
}): Promise<Partial<Record<PlatformId, number>>> {
  const counts: Partial<Record<PlatformId, number>> = {};
  const customQuery = (options.q || options.searchParams?.text || '').trim();
  const searchParams = options.searchParams;
  const minBudget =
    typeof options.minBudget === 'number' && Number.isFinite(options.minBudget)
      ? options.minBudget
      : null;
  const maxBudget =
    typeof options.maxBudget === 'number' && Number.isFinite(options.maxBudget)
      ? options.maxBudget
      : null;
  const hasBudgetFilter = minBudget !== null || maxBudget !== null;
  const includeWithoutPrice =
    typeof options.includeWithoutPrice === 'boolean'
      ? options.includeWithoutPrice
      : !hasBudgetFilter;
  const needsBudgetPoolFilter = hasBudgetFilter || !includeWithoutPrice;

  const cleanKeywords = !customQuery
    ? Array.from(
        new Set((options.keywords || []).map((k) => k.trim()).filter((k) => k.length >= 2))
      )
    : [];

  const simpleTerms: string[] = [];
  const cascadeTerms: string[] = [];
  for (const kw of cleanKeywords) {
    if (isCascadeKeyword(kw)) cascadeTerms.push(kw);
    else simpleTerms.push(kw);
  }

  const dbFilterParams: TenderSearchParams = {
    ...(searchParams || {}),
    ...(customQuery && !searchParams?.text ? { text: customQuery } : {}),
  };

  const minDeadlineYmd = getCurrentMinDeadlineYmd();

  await Promise.all(
    options.platforms.map(async (pid) => {
      if (isPortalPlatform(pid)) {
        const dbItems = await queryPlatformTendersFromDb({
          platformId: pid,
          searchParams: dbFilterParams,
          limit: 50000,
        }).catch(() => [] as TenderItem[]);
        const combined = new Map<string, TenderItem>();
        for (const it of dbItems) {
          if (isTenderDeadlineActive(it, minDeadlineYmd)) {
            combined.set(it.id, it);
          }
        }
        for (const cachedEntry of portalCatalogCache.values()) {
          for (const it of cachedEntry.items) {
            if (it.platformId === pid && !combined.has(it.id) && isTenderDeadlineActive(it, minDeadlineYmd)) {
              const stamped = stampTenderPriceMark(it);
              if (matchesSearchParams(stamped, dbFilterParams)) {
                combined.set(stamped.id, stamped);
              }
            }
          }
        }
        let list = Array.from(combined.values());
        if (cleanKeywords.length > 0) {
          list = list.filter((it) =>
            cleanKeywords.some((kw) => matchesPhrase(buildItemSearchHaystack(it), kw))
          );
        }
        counts[pid] = list.filter((it) =>
          matchesBudgetRange(it, minBudget, maxBudget, includeWithoutPrice)
        ).length;
        return;
      }

      if (pid === 'ppt_butb') {
        const hasSp = hasAnySearchParams(searchParams, ['text']);
        try {
          const mergedMap = new Map<string, TenderItem>();
          const termsToScan = customQuery
            ? [customQuery]
            : simpleTerms.length === 0 && cascadeTerms.length === 0
              ? ['']
              : simpleTerms;

          for (const term of termsToScan) {
            if (isCascadeKeyword(term)) {
              const items = (await getCascadeKeywordMatchedItems(term, 'default', false)).filter(
                (it) =>
                  isTenderDeadlineActive(it, minDeadlineYmd) &&
                  (!hasSp || matchesSearchParams(it, searchParams))
              );
              for (const it of items) mergedMap.set(it.id, it);
            } else {
              const pool = await getButbFromStartDatePool(term, false, false, searchParams);
              for (const it of pool) mergedMap.set(it.id, it);
            }
          }
          for (const cw of cascadeTerms) {
            const items = (await getCascadeKeywordMatchedItems(cw, 'default', false)).filter(
              (it) =>
                isTenderDeadlineActive(it, minDeadlineYmd) &&
                (!hasSp || matchesSearchParams(it, searchParams))
            );
            for (const it of items) mergedMap.set(it.id, it);
          }
          const matchedList = Array.from(mergedMap.values());
          counts.ppt_butb = needsBudgetPoolFilter
            ? matchedList.filter((it) =>
                matchesBudgetRange(it, minBudget, maxBudget, includeWithoutPrice)
              ).length
            : matchedList.length;
        } catch {
          const dbButb = await queryPlatformTendersFromDb({
            platformId: 'ppt_butb',
            includeWithoutPrice,
            minBudget,
            maxBudget,
            searchParams: dbFilterParams,
            limit: 50000,
          }).catch(() => [] as TenderItem[]);
          counts.ppt_butb =
            cleanKeywords.length > 0
              ? dbButb.filter((it) =>
                  cleanKeywords.some((kw) => matchesPhrase(buildItemSearchHaystack(it), kw))
                ).length
              : dbButb.length;
        }
      }
    })
  );

  return counts;
}

// =========================================================================
// 20-Minute Shared Background Cache Refresh Scheduler (All 5 Platforms)
// =========================================================================

let refreshCycleInProgress = false;
let schedulerTimer: NodeJS.Timeout | null = null;
let warmupTimer: NodeJS.Timeout | null = null;

async function runButbBackfillStep(minDeadlineYmd: string): Promise<number> {
  const rawCursor = await getAppSetting(BUTB_BACKFILL_CURSOR_KEY).catch(() => null);
  const parsedCursor = Number.parseInt(rawCursor || '5', 10);
  let currentPage = Number.isFinite(parsedCursor) && parsedCursor >= 5 ? parsedCursor : 5;
  let totalSaved = 0;

  for (let step = 0; step < BUTB_BACKFILL_PAGES_PER_CYCLE; step += 1) {
    // Pause briefly if foreground user queries are currently waiting on ppt.butb.by
    let waitLoops = 0;
    while (inFlightButbPoolRequests.size > 0 && waitLoops < 15) {
      await new Promise((r) => setTimeout(r, 400));
      waitLoops += 1;
    }

    const res = await enqueueButbUpstream(() =>
      fetchPptButbOffersActiveDeadline({
        keyword: '',
        minDeadlineYmd,
        startPage: currentPage,
        maxPages: 1,
      })
    );

    const fresh = res.items
      .map(stampTenderPriceMark)
      .filter((it) => isTenderDeadlineActive(it, minDeadlineYmd));
    if (fresh.length > 0) {
      await upsertPlatformTenders('ppt_butb', fresh).catch(() => {});
      totalSaved += fresh.length;
    }

    currentPage += 1;
    if (currentPage > Math.max(5, res.totalPages)) {
      currentPage = 5;
    }
    await setAppSetting(BUTB_BACKFILL_CURSOR_KEY, String(currentPage)).catch(() => {});
  }

  return totalSaved;
}

export async function runSharedCacheRefreshCycle(options?: {
  onRefreshPlatformCache?: () => Promise<void>;
}): Promise<{ refreshedTerms: number }> {
  if (refreshCycleInProgress) {
    return { refreshedTerms: 0 };
  }
  refreshCycleInProgress = true;
  let refreshedTerms = 0;

  try {
    const minDeadlineYmd = getCurrentMinDeadlineYmd();

    // 0. Purge expired tenders whose submission deadline ended strictly before today
    await purgeExpiredPlatformTenders(minDeadlineYmd).catch(() => {});

    // 1. Refresh newest ppt.butb.by offers
    await getButbFromStartDatePool('', true, true).catch(() => {});
    refreshedTerms += 1;

    // 2. Refresh each of the 4 portals with request_end_from = today (into dedicated SQLite tables)
    for (const pid of PORTAL_IDS) {
      try {
        await fetchPortalCatalog(pid, {
          searchParams: {},
          refresh: true,
          bypassCooldown: true,
        });
        refreshedTerms += 1;
      } catch {
        // Sync state error is already recorded by fetchPortalCatalog
      }
      await new Promise((r) => setTimeout(r, 400));
    }

    // 3. Collect unique active keywords from all user workspaces + recent searches for БУТБ
    const termMap = new Map<string, string>();
    const workspaceKeywords = await getAllActiveWorkspaceKeywords().catch(() => [] as string[]);
    for (const kw of workspaceKeywords) {
      const clean = kw.trim();
      if (clean.length < 2) continue;
      const lower = clean.toLowerCase();
      if (!termMap.has(lower)) termMap.set(lower, clean);
    }

    for (const entry of recentHotQueries.values()) {
      const clean = entry.keyword.trim();
      if (clean.length < 2) continue;
      const lower = clean.toLowerCase();
      if (!termMap.has(lower)) termMap.set(lower, clean);
    }

    try {
      const recentDbEntries = await listRecentSharedCacheEntries(6 * 60 * 60 * 1000);
      for (const dbItem of recentDbEntries) {
        if (dbItem.source !== 'ppt_butb') continue;
        const kw = typeof dbItem.meta?.keyword === 'string' ? dbItem.meta.keyword.trim() : '';
        if (kw.length < 2) continue;
        const lower = kw.toLowerCase();
        if (!termMap.has(lower)) termMap.set(lower, kw);
      }
    } catch {
      // Ignore
    }

    const activeTerms = Array.from(termMap.values()).slice(0, 35);
    for (const term of activeTerms) {
      try {
        if (isCascadeKeyword(term)) {
          await getCascadeKeywordMatchedItems(term, 'date', true, true);
        } else {
          await getButbFromStartDatePool(term, true, true);
        }
        refreshedTerms += 1;
      } catch {
        // Keep refreshing remaining terms
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    // 4. Incrementally backfill deeper active-deadline ppt.butb.by pages into SQLite
    await runButbBackfillStep(minDeadlineYmd).catch(() => {});

    if (options?.onRefreshPlatformCache) {
      await options.onRefreshPlatformCache().catch(() => {});
    }

    await pruneExpiredSharedCache(24 * 60 * 60 * 1000).catch(() => {});
  } finally {
    refreshCycleInProgress = false;
  }

  return { refreshedTerms };
}

export function startSharedCacheScheduler(options?: {
  intervalMs?: number;
  warmupDelayMs?: number;
  onRefreshPlatformCache?: () => Promise<void>;
}): void {
  const intervalMs = Math.max(60_000, options?.intervalMs ?? SHARED_CACHE_TTL_MS);
  const warmupDelayMs = Math.max(2_000, options?.warmupDelayMs ?? 8_000);

  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  if (warmupTimer) {
    clearTimeout(warmupTimer);
    warmupTimer = null;
  }

  warmupTimer = setTimeout(() => {
    void runSharedCacheRefreshCycle({
      onRefreshPlatformCache: options?.onRefreshPlatformCache,
    }).catch(() => {});
  }, warmupDelayMs);
  warmupTimer.unref?.();

  schedulerTimer = setInterval(() => {
    void runSharedCacheRefreshCycle({
      onRefreshPlatformCache: options?.onRefreshPlatformCache,
    }).catch(() => {});
  }, intervalMs);
  schedulerTimer.unref?.();
}
