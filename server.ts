import 'dotenv/config';
import crypto from 'crypto';
import dns from 'dns/promises';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import mammoth from 'mammoth';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import * as XLSX from 'xlsx';
import { ALL_PLATFORM_IDS, PLATFORMS_REGISTRY } from './src/data/platforms.ts';
import type {
  ParsedDocumentResult,
  PlatformId,
  PlatformStat,
  PortalPlatformId,
  SavedFilter,
  SearchProgressEvent,
  SubscriptionPlanId,
  TenderComment,
  TenderItem,
  TenderSearchParams,
  TenderWorkflowMeta,
  WorkspaceState,
} from './src/types/tender.ts';
import {
  MANUAL_REFRESH_COOLDOWN_MS,
  SHARED_CACHE_STALE_GRACE_MS,
  SHARED_CACHE_TTL_MS,
  clearCatalogQueryCache,
  computeAllPlatformCounts,
  computeCatalogCounts,
  computeSelectionPriceBounds,
  fetchPortalCatalog,
  isPortalPlatform,
  queryMultiCatalog,
  startSharedCacheScheduler,
} from './server/catalogQuery.ts';
import {
  fetchPptButbOffersActiveDeadline,
  fetchTenderDetailFromPortal,
  lookupBelarusCounterparty,
  requestUrl,
  type ButbCatalogSort,
} from './server/adapters.ts';
import {
  ALLOWED_SEARCH_KEYS,
  UpstreamFetchError,
  assertHtmlIsValidTenderPage,
  buildSearchUrl,
  clearSessionCookies,
  fetchTenderDetail as fetchPortalTenderDetail,
  getPortalSessionStatus,
  isBrowserFetchAvailable,
  normalizePlatform,
  parsePostedTendersHtml,
  parseTenderDetailHtml,
  resolveSafePlatformUrl,
  setManualSessionCookie,
  tenderDetailToItemPatch,
  tenderSummaryToTenderItem,
} from './server/portalAdapters.ts';
import {
  activateClientSubscription,
  addClientComment,
  authenticateClient,
  authenticateStaffMember,
  cancelClientActiveSubscription,
  cancelSubscriptionReceipt,
  createIssueReport,
  createStaffMemberAccount,
  deleteAllResolvedIssueReports,
  deleteResolvedIssueReport,
  deleteStaffMemberAccount,
  getAllPlatformSyncStates,
  getClientBilling,
  getClientById,
  getCurrentMinDeadlineYmd,
  getOrCreateAdminWorkspaceClient,
  getOwnerAnalytics,
  getOwnerPasscodeStatus,
  getSharedCacheEntry,
  getStaffMemberForSession,
  initializeDatabase,
  isTenderDeadlineActive,
  listRecentSharedCacheEntries,
  loadClientWorkspace,
  registerClient,
  saveClientWorkspace,
  saveContactRequest,
  setSharedCacheEntry,
  signOwnerToken,
  signSessionToken,
  stampTenderPriceMark,
  updateAdminPassword,
  updateClientCredentialsByOwner,
  updateClientPlan,
  updateClientWorkflow,
  updateIssueReportStatus,
  updatePlatformSyncState,
  updatePlatformTenderEnrichment,
  updateStaffCredentialsByOwner,
  upsertPlatformTenders,
  verifyAdminLoginCredentials,
  verifyOwnerToken,
  verifySessionToken,
  verifySessionTokenPayload,
} from './server/database.ts';
import type { IssuePriority, IssueStatus } from './src/types/tender.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const QUEUE_PAUSE_MS = 320;

interface AuthedRequest extends Request {
  clientId?: string;
  memberId?: string;
  memberRole?: 'admin' | 'manager';
}

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

function extractBearerClientId(req: Request): string | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  return verifySessionToken(token);
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = token ? verifySessionTokenPayload(token) : null;
  if (!payload) {
    res.status(401).json({ error: 'Требуется авторизация в Tender One' });
    return;
  }
  req.clientId = payload.clientId;
  req.memberId = payload.memberId;
  req.memberRole = payload.memberRole;
  next();
}

function requireOwnerAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token || !verifyOwnerToken(token)) {
    res.status(401).json({ error: 'Требуется вход в кабинет владельца Tender One' });
    return;
  }
  next();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isBlockedPrivateIp(rawIp: string): boolean {
  const ip = rawIp.replace(/^::ffff:/i, '').trim().toLowerCase();
  if (!ip) return true;
  if (ip === '::1' || ip === '::' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) {
    return true;
  }
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

function isBlockedPrivateUrl(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    if (parsed.username || parsed.password) return true;
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal'
    ) {
      return true;
    }
    if (net.isIP(host)) {
      return isBlockedPrivateIp(host);
    }
    return false;
  } catch {
    return true;
  }
}

async function assertSafePublicUrl(targetUrl: string): Promise<URL> {
  if (isBlockedPrivateUrl(targetUrl)) {
    throw new Error('Некорректный или запрещённый URL');
  }
  const parsed = new URL(targetUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!net.isIP(host)) {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0 || records.some((r) => isBlockedPrivateIp(r.address))) {
      throw new Error('Запросы к внутренним IP-адресам запрещены');
    }
  }
  return parsed;
}

function createRateLimiter(windowMs: number, maxRequests: number, errorMessage: string) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const current = hits.get(key);
    if (!current || now >= current.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      if (hits.size > 5000) {
        for (const [k, v] of hits) {
          if (now >= v.resetAt) hits.delete(k);
        }
      }
      next();
      return;
    }
    if (current.count >= maxRequests) {
      res.status(429).json({ error: errorMessage });
      return;
    }
    current.count += 1;
    next();
  };
}

function extractPdfTextFallback(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const matches: string[] = [];
  const parenRegex = /\(([^()\\]{3,120})\)/g;
  let m: RegExpExecArray | null;
  while ((m = parenRegex.exec(raw)) !== null) {
    const candidate = m[1].replace(/[^\x20-\x7E\u0400-\u04FF]/g, ' ').trim();
    if (candidate.length >= 3) {
      matches.push(candidate);
    }
  }
  const utfText = buffer.toString('utf8').replace(/[^\x20-\x7E\n\r\u0400-\u04FF.,:;()\-–—%№"«»/]/g, ' ');
  const readableLines = utfText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 15 && /[а-яА-Яa-zA-Z]{4,}/.test(l))
    .slice(0, 120);

  const combined = [...matches.slice(0, 200), ...readableLines].join('\n').trim();
  return (
    combined ||
    'PDF содержит сжатый или отсканированный поток. Используйте встроенный просмотр PDF или откройте оригинал по ссылке.'
  );
}

async function parseDocumentBuffer(buffer: Buffer, fileName: string): Promise<ParsedDocumentResult> {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.docx')) {
    const htmlRes = await mammoth.convertToHtml({ buffer });
    const textRes = await mammoth.extractRawText({ buffer });
    return {
      name: fileName,
      ext: 'docx',
      html: htmlRes.value,
      text: textRes.value,
    };
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheets = workbook.SheetNames.map((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, defval: '' }) as string[][];
      return {
        name: sheetName,
        rows: rows.slice(0, 250).map((r) => r.map((cell) => String(cell ?? ''))),
      };
    });
    const text = sheets
      .map((s) => `[Лист: ${s.name}]\n` + s.rows.map((r) => r.join(' | ')).join('\n'))
      .join('\n\n');
    return {
      name: fileName,
      ext: 'xlsx',
      sheets,
      text,
    };
  }

  if (lower.endsWith('.pdf')) {
    const text = extractPdfTextFallback(buffer);
    return {
      name: fileName,
      ext: 'pdf',
      text,
    };
  }

  return {
    name: fileName,
    ext: 'other',
    text: buffer.toString('utf8').slice(0, 25000),
  };
}

const PLATFORM_META_MAP = Object.fromEntries(
  PLATFORMS_REGISTRY.map((p) => [p.id, { name: p.name, endpoint: p.endpoint, format: p.format }])
) as Partial<Record<PlatformId, { name: string; endpoint: string; format: string }>>;

const EXTRA_BUTB_SEARCH_KEYS: Array<keyof TenderSearchParams> = [
  'tnved',
  'fabricator',
  'description',
  'country',
  'currency',
  'isProducer',
  'statusOffer',
];
const ALL_ALLOWED_SEARCH_KEYS: Array<keyof TenderSearchParams> = [
  ...ALLOWED_SEARCH_KEYS,
  ...EXTRA_BUTB_SEARCH_KEYS,
];

function sanitizeSearchParams(raw: unknown): TenderSearchParams {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const out: TenderSearchParams = {};
  for (const key of ALL_ALLOWED_SEARCH_KEYS) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      out[key] = val.trim().slice(0, 200);
    }
  }
  return out;
}

async function fetchPlatformById(
  platformId: PlatformId,
  keyword: string,
  limit = 20,
  userAgent?: string
): Promise<{ items: TenderItem[]; totalCount?: number; latencyMs: number }> {
  const minDeadlineYmd = getCurrentMinDeadlineYmd();
  if (platformId === 'ppt_butb') {
    const res = await fetchPptButbOffersActiveDeadline({
      keyword,
      minDeadlineYmd,
      maxPages: keyword.trim() ? 40 : 4,
    });
    const stamped = res.items
      .map(stampTenderPriceMark)
      .filter((it) => isTenderDeadlineActive(it, minDeadlineYmd));
    if (stamped.length > 0) {
      void upsertPlatformTenders('ppt_butb', stamped).catch(() => {});
    }
    return {
      items: stamped.slice(0, limit),
      totalCount: stamped.length,
      latencyMs: res.latencyMs,
    };
  }
  if (isPortalPlatform(platformId)) {
    const res = await fetchPortalCatalog(platformId, {
      query: keyword,
      refresh: false,
      userAgent,
    });
    if (res.portalError && res.items.length === 0) {
      throw new Error(res.portalError.error);
    }
    const filtered = res.items.filter((it) => isTenderDeadlineActive(it, minDeadlineYmd));
    return {
      items: filtered.slice(0, limit),
      totalCount: filtered.length,
      latencyMs: res.latencyMs,
    };
  }
  return { items: [], totalCount: 0, latencyMs: 0 };
}

type TenderDetailResult = Awaited<ReturnType<typeof fetchTenderDetailFromPortal>>;

interface CachedPlatformSearchEntry {
  items: TenderItem[];
  totalCount?: number;
  latencyMs: number;
  cachedAt: number;
}

interface CachedDetailEntry {
  detail: TenderDetailResult;
  cachedAt: number;
}

const DETAIL_CACHE_TTL_MS = 20 * 60 * 1000;
const DETAIL_CACHE_STALE_GRACE_MS = 60 * 60 * 1000;

const platformSearchCache = new Map<string, CachedPlatformSearchEntry>();
const inFlightPlatformSearches = new Map<string, Promise<CachedPlatformSearchEntry>>();
const tenderDetailCache = new Map<string, CachedDetailEntry>();
const inFlightDetailRequests = new Map<string, Promise<TenderDetailResult>>();

function buildBoundedCacheKey(prefix: string, rawKey: string): string {
  const full = `${prefix}:${rawKey}`;
  if (full.length <= 240) return full;
  const hash = crypto.createHash('sha1').update(rawKey).digest('hex');
  return `${prefix}:h:${hash}`;
}

function pruneSimpleCache<T>(map: Map<string, T>, maxEntries: number): void {
  if (map.size <= maxEntries) return;
  const toDelete = map.size - maxEntries;
  let i = 0;
  for (const key of map.keys()) {
    map.delete(key);
    if (++i >= toDelete) break;
  }
}

function fetchPlatformUpstreamAndStore(
  platformId: PlatformId,
  keyword: string,
  limit: number,
  memKey: string,
  dbKey: string,
  fallback?: CachedPlatformSearchEntry
): Promise<CachedPlatformSearchEntry> {
  const existing = inFlightPlatformSearches.get(memKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      const res = await fetchPlatformById(platformId, keyword, limit);
      const entry: CachedPlatformSearchEntry = {
        items: res.items,
        totalCount: res.totalCount,
        latencyMs: res.latencyMs,
        cachedAt: Date.now(),
      };
      platformSearchCache.set(memKey, entry);
      pruneSimpleCache(platformSearchCache, 350);
      void setSharedCacheEntry(
        dbKey,
        platformId,
        {
          items: res.items,
          totalCount: res.totalCount,
          latencyMs: res.latencyMs,
        },
        SHARED_CACHE_TTL_MS,
        {
          kind: 'platform_search',
          platformId,
          keyword: keyword.trim(),
          limit,
        }
      ).catch(() => {});
      return entry;
    } catch (err) {
      if (fallback) return fallback;
      throw err;
    }
  })().finally(() => {
    inFlightPlatformSearches.delete(memKey);
  });

  inFlightPlatformSearches.set(memKey, task);
  return task;
}

async function fetchPlatformWithSharedCache(
  platformId: PlatformId,
  keyword: string,
  limit = 20,
  options?: { refresh?: boolean; bypassCooldown?: boolean }
): Promise<{ items: TenderItem[]; totalCount?: number; latencyMs: number; fromCache: boolean }> {
  const cleanKw = keyword.trim();
  const memKey = `${platformId}::${cleanKw.toLowerCase()}::${limit}`;
  const dbKey = buildBoundedCacheKey('platform', memKey);
  const refresh = Boolean(options?.refresh);
  const bypassCooldown = Boolean(options?.bypassCooldown);
  const now = Date.now();

  let cached = platformSearchCache.get(memKey);
  if (!cached) {
    try {
      const dbEntry = await getSharedCacheEntry<{
        items: TenderItem[];
        totalCount?: number;
        latencyMs?: number;
      }>(dbKey);
      if (dbEntry && dbEntry.payload && Array.isArray(dbEntry.payload.items)) {
        const minDeadlineYmd = getCurrentMinDeadlineYmd();
        cached = {
          items: dbEntry.payload.items.filter((it) => isTenderDeadlineActive(it, minDeadlineYmd)),
          totalCount: dbEntry.payload.totalCount,
          latencyMs: Number(dbEntry.payload.latencyMs) || 1,
          cachedAt: dbEntry.fetchedAtMs,
        };
        platformSearchCache.set(memKey, cached);
        pruneSimpleCache(platformSearchCache, 350);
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
        totalCount: cached.totalCount,
        latencyMs: 1,
        fromCache: true,
      };
    }
    if (!refresh && ageMs < SHARED_CACHE_STALE_GRACE_MS) {
      void fetchPlatformUpstreamAndStore(platformId, cleanKw, limit, memKey, dbKey, cached).catch(
        () => {}
      );
      return {
        items: cached.items,
        totalCount: cached.totalCount,
        latencyMs: 1,
        fromCache: true,
      };
    }
  }

  const fresh = await fetchPlatformUpstreamAndStore(
    platformId,
    cleanKw,
    limit,
    memKey,
    dbKey,
    cached
  );
  return {
    items: fresh.items,
    totalCount: fresh.totalCount,
    latencyMs: fresh.latencyMs,
    fromCache: false,
  };
}

function fetchDetailUpstreamAndStore(
  url: string,
  platform: PlatformId,
  memKey: string,
  dbKey: string,
  fallback?: CachedDetailEntry,
  userAgent?: string
): Promise<TenderDetailResult> {
  const existing = inFlightDetailRequests.get(memKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      let detail: TenderDetailResult;
      if (isPortalPlatform(platform)) {
        const portalDetail = await fetchPortalTenderDetail(url, platform, userAgent);
        detail = tenderDetailToItemPatch(portalDetail, url, platform);
      } else {
        detail = await fetchTenderDetailFromPortal(url, platform);
      }
      if (typeof detail.budgetAmount === 'number' && Number.isFinite(detail.budgetAmount) && detail.budgetAmount > 0) {
        detail.hasPrice = true;
      }
      void updatePlatformTenderEnrichment(platform, url, detail).catch(() => {});

      const entry: CachedDetailEntry = { detail, cachedAt: Date.now() };
      tenderDetailCache.set(memKey, entry);
      pruneSimpleCache(tenderDetailCache, 250);
      void setSharedCacheEntry(dbKey, `detail:${platform}`, detail, DETAIL_CACHE_TTL_MS, {
        kind: 'tender_detail',
        platform,
        url,
      }).catch(() => {});
      return detail;
    } catch (err) {
      if (fallback) return fallback.detail;
      throw err;
    }
  })().finally(() => {
    inFlightDetailRequests.delete(memKey);
  });

  inFlightDetailRequests.set(memKey, task);
  return task;
}

async function fetchDetailWithSharedCache(
  url: string,
  platform: PlatformId,
  userAgent?: string
): Promise<TenderDetailResult> {
  const urlHash = crypto.createHash('sha1').update(url).digest('hex');
  const memKey = `${platform}::${urlHash}`;
  const dbKey = `detail:${platform}:${urlHash}`;
  const now = Date.now();

  let cached = tenderDetailCache.get(memKey);
  if (!cached) {
    try {
      const dbEntry = await getSharedCacheEntry<TenderDetailResult>(dbKey);
      if (dbEntry && dbEntry.payload) {
        cached = { detail: dbEntry.payload, cachedAt: dbEntry.fetchedAtMs };
        tenderDetailCache.set(memKey, cached);
        pruneSimpleCache(tenderDetailCache, 250);
      }
    } catch {
      // Ignore L2 read error
    }
  }

  if (cached) {
    const ageMs = now - cached.cachedAt;
    if (ageMs < DETAIL_CACHE_TTL_MS) {
      return cached.detail;
    }
    if (ageMs < DETAIL_CACHE_STALE_GRACE_MS) {
      void fetchDetailUpstreamAndStore(url, platform, memKey, dbKey, cached, userAgent).catch(() => {});
      return cached.detail;
    }
  }

  return fetchDetailUpstreamAndStore(url, platform, memKey, dbKey, cached, userAgent);
}

async function refreshRecentPlatformCaches(): Promise<void> {
  const targets = new Map<string, { platformId: PlatformId; keyword: string; limit: number }>();

  for (const [memKey, entry] of platformSearchCache.entries()) {
    const parts = memKey.split('::');
    const pid = parts[0] as PlatformId;
    if (!ALL_PLATFORM_IDS.includes(pid) || pid === 'ppt_butb') continue;
    const kw = parts.slice(1, -1).join('::');
    const limit = Math.max(10, Math.min(50, Number(parts[parts.length - 1]) || 20));
    if (Date.now() - entry.cachedAt < 6 * 60 * 60 * 1000) {
      targets.set(memKey, { platformId: pid, keyword: kw, limit });
    }
  }

  try {
    const recentDb = await listRecentSharedCacheEntries(6 * 60 * 60 * 1000);
    for (const row of recentDb) {
      if (row.meta?.kind !== 'platform_search') continue;
      const pid = row.meta.platformId as PlatformId;
      if (!ALL_PLATFORM_IDS.includes(pid) || pid === 'ppt_butb') continue;
      const kw = typeof row.meta.keyword === 'string' ? row.meta.keyword : '';
      const limit = Math.max(10, Math.min(50, Number(row.meta.limit) || 20));
      const key = `${pid}::${kw.trim().toLowerCase()}::${limit}`;
      if (!targets.has(key)) {
        targets.set(key, { platformId: pid, keyword: kw, limit });
      }
    }
  } catch {
    // Ignore DB read errors during scheduled cycle
  }

  const list = Array.from(targets.values()).slice(0, 25);
  for (const item of list) {
    try {
      await fetchPlatformWithSharedCache(item.platformId, item.keyword, item.limit, {
        refresh: true,
        bypassCooldown: true,
      });
    } catch {
      // Keep refreshing remaining entries
    }
    await sleep(150);
  }
}

const authRateLimiter = createRateLimiter(
  10 * 60 * 1000,
  12,
  'Слишком много попыток входа. Пожалуйста, повторите через 10 минут.'
);

const publicFormRateLimiter = createRateLimiter(
  10 * 60 * 1000,
  15,
  'Слишком много запросов. Повторите попытку чуть позже.'
);

async function startServer() {
  const storageEngine = await initializeDatabase();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    const minDeadlineDate = getCurrentMinDeadlineYmd();
    res.json({
      ok: true,
      service: 'Tender One',
      storage: 'sqlite',
      pollIntervalMin: 20,
      minDeadlineDate,
      monitoringStartDate: minDeadlineDate,
      browserAvailable: isBrowserFetchAvailable(),
      cookies: getPortalSessionStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/platforms/status', requireAuth, async (_req, res) => {
    try {
      const platforms = await getAllPlatformSyncStates();
      const minDeadlineDate = getCurrentMinDeadlineYmd();
      res.json({
        ok: true,
        pollIntervalMin: 20,
        minDeadlineDate,
        monitoringStartDate: minDeadlineDate,
        browserAvailable: isBrowserFetchAvailable(),
        cookies: getPortalSessionStatus(),
        platforms,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка чтения статуса площадок' });
    }
  });

  // --- Portal Session Cookies & Manual HTML Recovery (from testPodkl) ---
  app.post('/api/session', requireAuth, (req, res) => {
    const body = req.body as { cookie?: unknown; platform?: unknown; userAgent?: unknown } | undefined;
    const platform = normalizePlatform(body?.platform);
    const rawCookie = typeof body?.cookie === 'string' ? body.cookie.trim() : '';
    const clientUa =
      typeof body?.userAgent === 'string' && body.userAgent.trim()
        ? body.userAgent.trim()
        : req.get('user-agent') || undefined;
    if (!rawCookie) {
      res.status(400).json({ error: 'Передайте строку Cookie (например PHPSESSID=...)' });
      return;
    }
    setManualSessionCookie(rawCookie, platform, clientUa);
    clearCatalogQueryCache(true);
    res.json({ ok: true, platform, cookies: getPortalSessionStatus() });
  });

  app.delete('/api/session', requireAuth, (req, res) => {
    const platform = req.query.platform ? normalizePlatform(req.query.platform) : undefined;
    clearSessionCookies(platform);
    clearCatalogQueryCache(true);
    res.json({ ok: true, cookies: getPortalSessionStatus() });
  });

  app.post('/api/tenders/parse-html', requireAuth, async (req, res) => {
    const body = req.body as
      | { platform?: unknown; html?: unknown; requestUrl?: unknown }
      | undefined;
    const platform: PortalPlatformId = normalizePlatform(body?.platform);
    const html = typeof body?.html === 'string' ? body.html : '';
    const rawUrl = typeof body?.requestUrl === 'string' ? body.requestUrl : '';
    const resolved = rawUrl
      ? resolveSafePlatformUrl(rawUrl, platform)
      : { url: buildSearchUrl(platform, {}), platform };

    if (!html.trim()) {
      res.status(400).json({ error: 'Передайте HTML-код страницы со списком тендеров' });
      return;
    }
    const validationError = assertHtmlIsValidTenderPage(html, platform);
    if (validationError) {
      res.status(400).json({ error: validationError, code: 'INVALID_IMPORTED_HTML' });
      return;
    }

    const safeUrl = resolved?.url || buildSearchUrl(platform, {});
    const minDeadlineYmd = getCurrentMinDeadlineYmd();
    const parsed = parsePostedTendersHtml(html, safeUrl, safeUrl, platform, 15000);
    const items = parsed.items
      .map((s) => stampTenderPriceMark(tenderSummaryToTenderItem(s, platform)))
      .filter((it) => isTenderDeadlineActive(it, minDeadlineYmd));

    if (items.length > 0) {
      await upsertPlatformTenders(platform, items);
      await updatePlatformSyncState(platform, { status: 'ok', latencyMs: 1 });
      clearCatalogQueryCache(true);
    }

    res.json({
      ok: true,
      platform,
      items,
      totalCount: items.length,
      requestUrl: safeUrl,
      totalHint: parsed.totalHint,
      debugInfo: parsed.debugInfo,
    });
  });

  app.post('/api/tender/parse-html', requireAuth, async (req, res) => {
    const body = req.body as { platform?: unknown; html?: unknown; url?: unknown } | undefined;
    const platform: PortalPlatformId = normalizePlatform(body?.platform);
    const html = typeof body?.html === 'string' ? body.html : '';
    const rawUrl = typeof body?.url === 'string' ? body.url : '';
    const resolved = resolveSafePlatformUrl(rawUrl, platform);

    if (!resolved) {
      res.status(400).json({
        error: 'Некорректная ссылка карточки тендера',
        code: 'INVALID_URL',
      });
      return;
    }
    if (!html.trim()) {
      res.status(400).json({ error: 'Передайте HTML-код карточки тендера' });
      return;
    }
    const validationError = assertHtmlIsValidTenderPage(html, platform);
    if (validationError) {
      res.status(400).json({ error: validationError, code: 'INVALID_IMPORTED_HTML' });
      return;
    }

    const rawDetail = parseTenderDetailHtml(html, resolved.url, resolved.platform);
    const detail = tenderDetailToItemPatch(rawDetail, resolved.url, resolved.platform);
    await updatePlatformTenderEnrichment(resolved.platform, resolved.url, detail).catch(() => {});

    res.json({
      ok: true,
      platform: resolved.platform,
      detail,
      rawDetail,
    });
  });

  // --- Auth & Client Account Routes ---
  app.post('/api/auth/register', authRateLimiter, async (req, res) => {
    try {
      const { unp, email, phone, password, companyName, planId } = (req.body || {}) as {
        unp?: string;
        email?: string;
        phone?: string;
        password?: string;
        companyName?: string;
        planId?: SubscriptionPlanId;
      };

      const cleanUnp = String(unp || '').replace(/\s+/g, '');
      const cleanEmail = String(email || '').trim();
      const cleanPhone = String(phone || '').trim();
      const rawPassword = String(password || '');

      if (!/^\d{9,12}$/.test(cleanUnp)) {
        res.status(400).json({ error: 'УНП / ИНН должен содержать от 9 до 12 цифр' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Укажите корректную электронную почту' });
        return;
      }
      if (cleanPhone.replace(/\D/g, '').length < 9) {
        res.status(400).json({ error: 'Укажите корректный номер телефона' });
        return;
      }
      if (rawPassword.length < 6) {
        res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
        return;
      }

      const validPlan: SubscriptionPlanId =
        planId === 'month_3' || planId === 'year_1' ? planId : 'month_1';

      const client = await registerClient({
        unp: cleanUnp,
        email: cleanEmail,
        phone: cleanPhone,
        password: rawPassword,
        companyName,
        planId: validPlan,
      });

      const token = signSessionToken(client.id);
      res.status(201).json({ ok: true, token, client });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка регистрации';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/auth/login', authRateLimiter, async (req, res) => {
    try {
      const { identifier, password } = (req.body || {}) as {
        identifier?: string;
        password?: string;
      };
      if (!identifier?.trim() || !password) {
        res.status(400).json({ error: 'Введите логин (почту/УНП) и пароль' });
        return;
      }

      if (await verifyAdminLoginCredentials(identifier, password)) {
        const adminClient = await getOrCreateAdminWorkspaceClient();
        const token = signSessionToken(adminClient.id);
        const ownerToken = signOwnerToken();
        res.json({ ok: true, isAdmin: true, token, ownerToken, client: adminClient });
        return;
      }

      const client = await authenticateClient(identifier, password);
      if (client) {
        const token = signSessionToken(client.id);
        res.json({ ok: true, isAdmin: false, token, client });
        return;
      }

      const staffAuth = await authenticateStaffMember(identifier, password);
      if (!staffAuth) {
        res.status(401).json({ error: 'Неверный логин/почта/УНП или пароль' });
        return;
      }

      const staffToken = signSessionToken(staffAuth.client.id, {
        memberId: staffAuth.staff.id,
        memberRole: staffAuth.staff.role,
      });
      res.json({
        ok: true,
        isAdmin: false,
        token: staffToken,
        client: staffAuth.client,
        staffMember: {
          id: staffAuth.staff.id,
          name: staffAuth.staff.name,
          role: staffAuth.staff.role,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка входа' });
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    const client = await getClientById(req.clientId!);
    if (!client) {
      res.status(401).json({ error: 'Аккаунт не найден' });
      return;
    }
    let staffMember: { id: string; name: string; role: 'admin' | 'manager' } | undefined;
    if (req.memberId) {
      const found = await getStaffMemberForSession(req.clientId!, req.memberId);
      if (!found) {
        res.status(401).json({ error: 'Учётная запись сотрудника не найдена' });
        return;
      }
      staffMember = found;
    }
    res.json({
      ok: true,
      client,
      memberRole: req.memberRole || 'admin',
      ...(staffMember ? { staffMember } : {}),
    });
  });

  app.post('/api/auth/plan', requireAuth, async (req: AuthedRequest, res) => {
    if (req.memberRole === 'manager') {
      res.status(403).json({ error: 'Управление подпиской доступно только администратору компании' });
      return;
    }
    const { planId } = (req.body || {}) as { planId?: SubscriptionPlanId };
    if (planId !== 'month_1' && planId !== 'month_3' && planId !== 'year_1') {
      res.status(400).json({ error: 'Некорректный тариф' });
      return;
    }
    const client = await updateClientPlan(req.clientId!, planId);
    if (!client) {
      res.status(404).json({ error: 'Клиент не найден' });
      return;
    }
    res.json({ ok: true, client });
  });

  app.get('/api/auth/billing', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.memberRole === 'manager') {
        res.status(403).json({ error: 'Раздел подписок и чеков доступен только администратору компании' });
        return;
      }
      const billing = await getClientBilling(req.clientId!);
      if (!billing) {
        res.status(404).json({ error: 'Аккаунт не найден' });
        return;
      }
      res.json(billing);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось загрузить историю оплат' });
    }
  });

  app.post('/api/contact-request', publicFormRateLimiter, async (req, res) => {
    const { name, contact, message } = (req.body || {}) as {
      name?: string;
      contact?: string;
      message?: string;
    };
    if (!name?.trim() || !contact?.trim()) {
      res.status(400).json({ error: 'Укажите имя и контакт для связи' });
      return;
    }
    await saveContactRequest(name.trim(), contact.trim(), (message || '').trim());
    res.json({ ok: true });
  });

  // --- Quick Problem / Issue Reporting ---
  app.post('/api/issues', publicFormRateLimiter, async (req, res) => {
    try {
      const { contact, section, category, priority, description } = (req.body || {}) as {
        contact?: string;
        section?: string;
        category?: string;
        priority?: IssuePriority;
        description?: string;
      };

      const cleanDesc = String(description || '').trim();
      if (cleanDesc.length < 5) {
        res.status(400).json({ error: 'Опишите проблему подробнее (минимум 5 символов)' });
        return;
      }

      const clientId = extractBearerClientId(req);
      const client = clientId ? await getClientById(clientId) : null;
      const cleanContact = String(contact || '').trim() || (client ? `${client.phone} / ${client.email}` : '');

      if (!cleanContact) {
        res.status(400).json({ error: 'Укажите телефон, почту или Telegram для обратной связи' });
        return;
      }

      const issue = await createIssueReport({
        clientId: client?.id || null,
        unp: client?.unp || '',
        companyName: client?.companyName || '',
        contact: cleanContact,
        section: section?.trim() || 'Общий раздел',
        category: category?.trim() || 'Технический сбой',
        priority: priority === 'high' ? 'high' : 'normal',
        description: cleanDesc,
      });

      res.status(201).json({ ok: true, issue });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось сохранить обращение' });
    }
  });

  // --- Owner Analytics & Administration Routes ---
  app.get('/api/owner/status', async (_req, res) => {
    const status = await getOwnerPasscodeStatus();
    res.json({ ok: true, ...status });
  });

  app.get('/api/owner/me', requireOwnerAuth, (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/owner/login', authRateLimiter, async (req, res) => {
    try {
      const { identifier, login, password, passcode } = (req.body || {}) as {
        identifier?: string;
        login?: string;
        password?: string;
        passcode?: string;
      };
      const cleanLogin = String(identifier || login || 'Admin').trim();
      const cleanPass = String(password || passcode || '');
      if (!cleanLogin || !cleanPass.trim()) {
        res.status(400).json({ error: 'Введите логин и пароль администратора' });
        return;
      }
      const valid = await verifyAdminLoginCredentials(cleanLogin, cleanPass);
      if (!valid) {
        res.status(401).json({ error: 'Неверный логин или пароль администратора' });
        return;
      }
      const token = signOwnerToken();
      res.json({ ok: true, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка входа владельца' });
    }
  });

  app.post('/api/owner/workspace-session', requireOwnerAuth, async (_req, res) => {
    try {
      const adminClient = await getOrCreateAdminWorkspaceClient();
      const token = signSessionToken(adminClient.id);
      res.json({ ok: true, token, client: adminClient });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось открыть кабинет' });
    }
  });

  app.post('/api/owner/change-password', requireOwnerAuth, async (req, res) => {
    try {
      const { currentPassword, newPassword } = (req.body || {}) as {
        currentPassword?: string;
        newPassword?: string;
      };
      const expectedUser = (process.env.ADMIN_LOGIN || 'Admin').trim();
      const valid = await verifyAdminLoginCredentials(expectedUser, String(currentPassword || ''));
      if (!valid) {
        res.status(401).json({ error: 'Текущий пароль администратора указан неверно' });
        return;
      }
      await updateAdminPassword(String(newPassword || ''));
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Не удалось обновить пароль' });
    }
  });

  app.get('/api/owner/analytics', requireOwnerAuth, async (req, res) => {
    try {
      const from = typeof req.query.from === 'string' && req.query.from.trim() ? req.query.from.trim() : undefined;
      const to = typeof req.query.to === 'string' && req.query.to.trim() ? req.query.to.trim() : undefined;
      const analytics = await getOwnerAnalytics(from, to);
      res.json(analytics);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось собрать аналитику' });
    }
  });

  app.post('/api/owner/clients/:clientId/activate', requireOwnerAuth, async (req, res) => {
    try {
      const { clientId } = req.params;
      const { planId, amountByn, note } = (req.body || {}) as {
        planId?: SubscriptionPlanId;
        amountByn?: number;
        note?: string;
      };
      if (planId !== 'month_1' && planId !== 'month_3' && planId !== 'year_1') {
        res.status(400).json({ error: 'Укажите корректный тариф' });
        return;
      }
      const updated = await activateClientSubscription(
        clientId,
        planId,
        typeof amountByn === 'number' ? amountByn : undefined,
        note
      );
      if (!updated) {
        res.status(404).json({ error: 'Клиент не найден' });
        return;
      }
      res.json({ ok: true, client: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось активировать подписку' });
    }
  });

  app.post('/api/owner/clients/:clientId/cancel', requireOwnerAuth, async (req, res) => {
    try {
      const { clientId } = req.params;
      const updated = await cancelClientActiveSubscription(clientId);
      if (!updated) {
        res.status(404).json({ error: 'Клиент не найден' });
        return;
      }
      res.json({ ok: true, client: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось отменить подписку' });
    }
  });

  app.post('/api/owner/receipts/:receiptId/cancel', requireOwnerAuth, async (req, res) => {
    try {
      const receiptId = Number(req.params.receiptId);
      if (!Number.isFinite(receiptId) || receiptId <= 0) {
        res.status(400).json({ error: 'Некорректный номер чека' });
        return;
      }
      const updated = await cancelSubscriptionReceipt(receiptId);
      if (!updated) {
        res.status(404).json({ error: 'Чек не найден' });
        return;
      }
      res.json({ ok: true, client: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось отменить чек' });
    }
  });

  app.patch('/api/owner/clients/:clientId/credentials', requireOwnerAuth, async (req, res) => {
    try {
      const { clientId } = req.params;
      const { companyName, unp, email, phone, newPassword } = (req.body || {}) as {
        companyName?: string;
        unp?: string;
        email?: string;
        phone?: string;
        newPassword?: string;
      };
      const updated = await updateClientCredentialsByOwner(clientId, {
        companyName,
        unp,
        email,
        phone,
        newPassword,
      });
      if (!updated) {
        res.status(404).json({ error: 'Компания не найдена' });
        return;
      }
      res.json({ ok: true, client: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Не удалось обновить учётные данные' });
    }
  });

  app.patch('/api/owner/clients/:clientId/staff/:memberId/credentials', requireOwnerAuth, async (req, res) => {
    try {
      const { clientId, memberId } = req.params;
      const { login, newPassword, name, position } = (req.body || {}) as {
        login?: string;
        newPassword?: string;
        name?: string;
        position?: string;
      };
      const updated = await updateStaffCredentialsByOwner(clientId, memberId, {
        login,
        newPassword,
        name,
        position,
      });
      if (!updated) {
        res.status(404).json({ error: 'Сотрудник не найден' });
        return;
      }
      res.json({ ok: true, staff: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Не удалось обновить данные сотрудника' });
    }
  });

  app.patch('/api/owner/issues/:issueId', requireOwnerAuth, async (req, res) => {
    try {
      const { issueId } = req.params;
      const { status, ownerNote } = (req.body || {}) as { status?: IssueStatus; ownerNote?: string };
      if (status !== 'open' && status !== 'in_progress' && status !== 'resolved') {
        res.status(400).json({ error: 'Некорректный статус обращения' });
        return;
      }
      const updated = await updateIssueReportStatus(issueId, status, ownerNote);
      if (!updated) {
        res.status(404).json({ error: 'Обращение не найдено' });
        return;
      }
      res.json({ ok: true, issue: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось обновить обращение' });
    }
  });

  app.delete('/api/owner/issues/resolved', requireOwnerAuth, async (_req, res) => {
    try {
      const deletedCount = await deleteAllResolvedIssueReports();
      res.json({ ok: true, deletedCount });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Не удалось удалить решённые обращения' });
    }
  });

  app.delete('/api/owner/issues/:issueId', requireOwnerAuth, async (req, res) => {
    try {
      const { issueId } = req.params;
      const result = await deleteResolvedIssueReport(issueId);
      if (result === 'not_found') {
        res.status(404).json({ error: 'Обращение не найдено' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Не удалось удалить обращение' });
    }
  });

  // --- Per-Client Workspace Persistence (MySQL / SQLite) ---
  app.get('/api/workspace', requireAuth, async (req: AuthedRequest, res) => {
    const state = await loadClientWorkspace(req.clientId!);
    res.json(state);
  });

  app.put('/api/workspace', requireAuth, async (req: AuthedRequest, res) => {
    const current = await loadClientWorkspace(req.clientId!);
    const incoming = (req.body || {}) as Partial<WorkspaceState>;
    const updated: WorkspaceState = {
      ...current,
      ...incoming,
      team: req.memberRole === 'manager' ? current.team : (incoming.team || current.team),
      activeUserId: req.memberRole === 'manager' ? current.activeUserId : (incoming.activeUserId || current.activeUserId),
    };
    await saveClientWorkspace(req.clientId!, updated);
    res.json({ ok: true });
  });

  // --- Company Staff Management (Admin only) ---
  app.post('/api/team/members', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.memberRole === 'manager') {
        res.status(403).json({ error: 'Добавлять сотрудников может только администратор компании' });
        return;
      }
      const { name, position, login, password, role } = (req.body || {}) as {
        name?: string;
        position?: string;
        login?: string;
        password?: string;
        role?: 'admin' | 'manager';
      };
      const result = await createStaffMemberAccount(req.clientId!, {
        name: String(name || ''),
        position: String(position || ''),
        login: String(login || ''),
        password: String(password || ''),
        role: role === 'admin' ? 'admin' : 'manager',
      });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Не удалось добавить сотрудника' });
    }
  });

  app.delete('/api/team/members/:memberId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.memberRole === 'manager') {
        res.status(403).json({ error: 'Удалять сотрудников может только администратор компании' });
        return;
      }
      const memberId = String(req.params.memberId || '').trim();
      if (!memberId) {
        res.status(400).json({ error: 'Не указан сотрудник' });
        return;
      }
      const team = await deleteStaffMemberAccount(req.clientId!, memberId);
      res.json({ ok: true, team });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Не удалось удалить сотрудника' });
    }
  });

  app.post('/api/workspace/workflow', requireAuth, async (req: AuthedRequest, res) => {
    const { tenderIds, patch } = (req.body || {}) as {
      tenderIds: string[];
      patch: Partial<TenderWorkflowMeta>;
    };
    if (!Array.isArray(tenderIds)) {
      res.status(400).json({ error: 'tenderIds array required' });
      return;
    }
    const workflow = await updateClientWorkflow(req.clientId!, tenderIds, patch || {});
    res.json({ ok: true, workflow });
  });

  app.post('/api/workspace/comments', requireAuth, async (req: AuthedRequest, res) => {
    const { tenderId, comment } = (req.body || {}) as { tenderId: string; comment: TenderComment };
    if (!tenderId || !comment?.text) {
      res.status(400).json({ error: 'tenderId and comment required' });
      return;
    }
    const list = await addClientComment(req.clientId!, tenderId, comment);
    res.json({ ok: true, comments: list });
  });

  app.post('/api/workspace/touch', requireAuth, async (req: AuthedRequest, res) => {
    const state = await loadClientWorkspace(req.clientId!);
    const { seenTenderIds } = (req.body || {}) as { seenTenderIds?: string[] };
    state.lastVisitedAt = new Date().toISOString();
    if (Array.isArray(seenTenderIds)) {
      const merged = new Set([...(state.seenTenderIds || []), ...seenTenderIds]);
      state.seenTenderIds = Array.from(merged).slice(-1200);
    }
    await saveClientWorkspace(req.clientId!, state);
    res.json({ ok: true, lastVisitedAt: state.lastVisitedAt, seenTenderIds: state.seenTenderIds });
  });

  // --- Queued / Throttled SSE Search across configured platforms ---
  app.get('/api/tenders/stream-search', requireAuth, async (req: AuthedRequest, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let aborted = false;
    req.on('close', () => {
      aborted = true;
    });

    const sendEvent = (payload: SearchProgressEvent) => {
      if (!aborted) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const queryRaw = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const keywordsParam = typeof req.query.keywords === 'string' ? req.query.keywords : '';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const pauseMs = Math.min(Math.max(Number(req.query.pauseMs) || QUEUE_PAUSE_MS, 200), 800);
    const requestedRaw =
      typeof req.query.platforms === 'string'
        ? req.query.platforms.split(',').map((s) => s.trim())
        : ALL_PLATFORM_IDS;

    const enabledPlatforms = requestedRaw.filter((p): p is PlatformId =>
      ALL_PLATFORM_IDS.includes(p as PlatformId)
    );

    if (enabledPlatforms.length === 0) {
      sendEvent({
        type: 'done',
        platformStats: [],
        fetchedAt: new Date().toISOString(),
        foundSoFar: 0,
      });
      res.end();
      return;
    }

    const parsedKeywords = keywordsParam
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);

    const searchQueue = queryRaw
      ? [queryRaw]
      : parsedKeywords.length > 0
        ? parsedKeywords.slice(0, 12)
        : [];

    const tasks: Array<{ platformId: PlatformId; keyword: string }> = [];
    for (const pid of enabledPlatforms) {
      if (pid === 'ppt_butb') {
        if (searchQueue.length > 0) {
          for (const kw of searchQueue.slice(0, 8)) {
            tasks.push({ platformId: pid, keyword: kw });
          }
        } else {
          tasks.push({ platformId: pid, keyword: '' });
        }
      } else {
        tasks.push({ platformId: pid, keyword: queryRaw || '' });
      }
    }

    const total = Math.max(tasks.length, 1);
    const seenIds = new Set<string>();
    const allItems: TenderItem[] = [];
    let reportedTotalCount: number | undefined;
    const keywordTotalCounts: Record<string, number> = {};
    const statsMap = Object.fromEntries(
      enabledPlatforms.map((pid) => {
        const meta = PLATFORM_META_MAP[pid] || { name: pid, endpoint: '', format: '' };
        return [pid, { id: pid, ...meta, status: 'ok', count: 0, latencyMs: 0 }];
      })
    ) as Record<PlatformId, PlatformStat>;

    const latencies = Object.fromEntries(enabledPlatforms.map((pid) => [pid, []])) as unknown as Record<
      PlatformId,
      number[]
    >;
    const failedPlatforms = new Set<PlatformId>();

    for (let i = 0; i < tasks.length; i++) {
      if (aborted) break;
      const task = tasks[i];
      const meta = PLATFORM_META_MAP[task.platformId] || { name: task.platformId, endpoint: '', format: '' };

      if (failedPlatforms.has(task.platformId)) {
        sendEvent({
          type: 'progress',
          current: i + 1,
          total,
          percent: Math.round(((i + 1) / total) * 100),
          platformId: task.platformId,
          platformName: meta.name,
          keyword: task.keyword || 'каталог импортозамещения',
          foundSoFar: allItems.length,
        });
        continue;
      }

      sendEvent({
        type: 'progress',
        current: i + 1,
        total,
        percent: Math.round(((i + 1) / total) * 100),
        platformId: task.platformId,
        platformName: meta.name,
        keyword: task.keyword || 'каталог импортозамещения',
        foundSoFar: allItems.length,
      });

      let usedCache = false;
      try {
        const fetchLimit = task.platformId === 'ppt_butb' ? 50 : 20;
        const result = await fetchPlatformWithSharedCache(task.platformId, task.keyword, fetchLimit, {
          refresh: forceRefresh,
        });
        usedCache = result.fromCache;
        latencies[task.platformId].push(result.latencyMs);
        if (tasks.length === 1 && typeof result.totalCount === 'number') {
          reportedTotalCount = result.totalCount;
        }
        if (task.keyword && typeof result.totalCount === 'number') {
          keywordTotalCounts[task.keyword] = (keywordTotalCounts[task.keyword] || 0) + result.totalCount;
        }
        const fresh: TenderItem[] = [];
        for (const item of result.items) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            allItems.push(item);
            fresh.push(item);
          }
        }
        statsMap[task.platformId].count += fresh.length;
        if (fresh.length > 0) {
          sendEvent({ type: 'items', items: fresh });
        }
      } catch (err) {
        failedPlatforms.add(task.platformId);
        statsMap[task.platformId].status = 'error';
        statsMap[task.platformId].error = err instanceof Error ? err.message : 'Ошибка подключения';
      }

      if (i < tasks.length - 1 && !aborted) {
        await sleep(usedCache ? 15 : pauseMs);
      }
    }

    const platformStats = enabledPlatforms.map((pid) => {
      const s = statsMap[pid];
      const lats = latencies[pid];
      return {
        ...s,
        latencyMs: lats.length > 0 ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length) : 0,
      };
    });

    const clientId = req.clientId;
    if (clientId && allItems.length > 0) {
      const state = await loadClientWorkspace(clientId);
      const mergedMap = new Map<string, TenderItem>();
      for (const item of [...allItems, ...state.cachedTenders]) {
        if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
      }
      state.cachedTenders = Array.from(mergedMap.values()).slice(0, 300);
      await saveClientWorkspace(clientId, state);
    }

    sendEvent({
      type: 'done',
      platformStats,
      fetchedAt: new Date().toISOString(),
      foundSoFar: allItems.length,
      totalCount: reportedTotalCount ?? allItems.length,
      keywordTotalCounts,
    });
    res.end();
  });

  const parseCatalogPlatforms = (raw: unknown): PlatformId[] => {
    const allowed: PlatformId[] = ALL_PLATFORM_IDS;
    if (Array.isArray(raw)) {
      const valid = raw.filter(
        (x): x is PlatformId => typeof x === 'string' && allowed.includes(x as PlatformId)
      );
      if (valid.length > 0) return Array.from(new Set(valid));
    } else if (typeof raw === 'string' && raw.trim()) {
      const valid = raw
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is PlatformId => allowed.includes(s as PlatformId));
      if (valid.length > 0) return Array.from(new Set(valid));
    }
    return ALL_PLATFORM_IDS;
  };

  // --- Live Paginated Catalog Endpoint (20 records per page from ppt.butb.by, backed by shared L1+L2 cache) ---
  app.get('/api/tenders/catalog', requireAuth, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.min(50, Math.max(1, Math.floor(Number(req.query.pageSize) || 20)));
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const sortRaw = typeof req.query.sort === 'string' ? req.query.sort : 'default';
    const sort: ButbCatalogSort =
      sortRaw === 'budget_desc' || sortRaw === 'budget_asc' || sortRaw === 'date' || sortRaw === 'deadline'
        ? sortRaw
        : 'default';
    const platforms = parseCatalogPlatforms(req.query.platforms);

    const meta = PLATFORM_META_MAP['ppt_butb'] || {
      name: 'БУТБ (ppt.butb.by)',
      endpoint: 'https://ppt.butb.by/PPT-Rest/api/offers/tnved',
      format: 'REST JSON',
    };

    try {
      const result = await queryMultiCatalog({
        q: query,
        platforms,
        page,
        pageSize,
        sort,
        refresh,
        platformMeta: meta,
        platformMetaMap: PLATFORM_META_MAP,
      });
      res.json({
        ok: true,
        items: result.items,
        totalCount: result.totalCount,
        page: result.page,
        pageSize: result.pageSize,
        totalPages: result.totalPages,
        latencyMs: result.latencyMs,
        fetchedAt: new Date().toISOString(),
        platformStat: result.platformStat,
        platformStats: result.platformStats,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось загрузить каталог площадок',
      });
    }
  });

  // --- Multi-Keyword & Multi-Filter Counts Endpoint ---
  app.post('/api/tenders/catalog-counts', requireAuth, async (req, res) => {
    const body = (req.body || {}) as {
      keywords?: unknown;
      filters?: unknown;
      platforms?: unknown;
      refresh?: unknown;
    };
    const keywords = Array.isArray(body.keywords)
      ? body.keywords.filter((x): x is string => typeof x === 'string')
      : [];
    const filters = Array.isArray(body.filters) ? (body.filters as SavedFilter[]) : [];
    const platforms = parseCatalogPlatforms(body.platforms);
    const refresh = Boolean(body.refresh);

    try {
      const result = await computeCatalogCounts({
        keywords,
        filters,
        platforms,
        refresh,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось подсчитать количество позиций',
      });
    }
  });

  // --- Multi-Keyword Paginated Catalog Endpoint (All 5 Platforms + SearchParams + has_price) ---
  app.post('/api/tenders/catalog-query', requireAuth, async (req, res) => {
    const body = (req.body || {}) as {
      q?: unknown;
      keywords?: unknown;
      filters?: unknown;
      platforms?: unknown;
      allPlatforms?: unknown;
      page?: unknown;
      pageSize?: unknown;
      sort?: unknown;
      minBudget?: unknown;
      maxBudget?: unknown;
      includeWithoutPrice?: unknown;
      refresh?: unknown;
      searchParams?: unknown;
    };

    const q = typeof body.q === 'string' ? body.q.trim() : '';
    const keywords = Array.isArray(body.keywords)
      ? body.keywords.filter((x): x is string => typeof x === 'string')
      : [];
    const filters = Array.isArray(body.filters) ? (body.filters as SavedFilter[]) : [];
    const platforms = parseCatalogPlatforms(body.platforms);
    const allPlatforms = Array.isArray(body.allPlatforms)
      ? parseCatalogPlatforms(body.allPlatforms)
      : undefined;
    const page = Math.max(1, Math.floor(Number(body.page) || 1));
    const pageSize = Math.min(50, Math.max(1, Math.floor(Number(body.pageSize) || 20)));
    const sortRaw = typeof body.sort === 'string' ? body.sort : 'default';
    const sort: ButbCatalogSort =
      sortRaw === 'budget_desc' || sortRaw === 'budget_asc' || sortRaw === 'date' || sortRaw === 'deadline'
        ? sortRaw
        : 'default';
    const minBudget =
      typeof body.minBudget === 'number' && Number.isFinite(body.minBudget) ? body.minBudget : null;
    const maxBudget =
      typeof body.maxBudget === 'number' && Number.isFinite(body.maxBudget) ? body.maxBudget : null;
    const includeWithoutPrice =
      typeof body.includeWithoutPrice === 'boolean' ? body.includeWithoutPrice : undefined;
    const refresh = Boolean(body.refresh);
    const searchParams = sanitizeSearchParams(body.searchParams);
    const userAgent = req.get('user-agent') || undefined;

    const meta = PLATFORM_META_MAP['ppt_butb'] || {
      name: 'БУТБ (ppt.butb.by)',
      endpoint: 'https://ppt.butb.by/PPT-Rest/api/offers/tnved',
      format: 'REST JSON',
    };

    try {
      const result = await queryMultiCatalog({
        q,
        keywords,
        filters,
        platforms,
        allPlatforms,
        page,
        pageSize,
        sort,
        minBudget,
        maxBudget,
        includeWithoutPrice,
        refresh,
        searchParams,
        userAgent,
        platformMeta: meta,
        platformMetaMap: PLATFORM_META_MAP,
      });
      res.json({
        ok: true,
        ...result,
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось загрузить каталог площадок',
      });
    }
  });

  // --- Live Per-Platform Filtered Counts ---
  app.post('/api/tenders/platform-counts', requireAuth, async (req, res) => {
    const body = (req.body || {}) as {
      q?: unknown;
      keywords?: unknown;
      filters?: unknown;
      platforms?: unknown;
      minBudget?: unknown;
      maxBudget?: unknown;
      includeWithoutPrice?: unknown;
      searchParams?: unknown;
    };

    const q = typeof body.q === 'string' ? body.q.trim() : '';
    const keywords = Array.isArray(body.keywords)
      ? body.keywords.filter((x): x is string => typeof x === 'string')
      : [];
    const filters = Array.isArray(body.filters) ? (body.filters as SavedFilter[]) : [];
    const platforms = parseCatalogPlatforms(body.platforms);
    const minBudget =
      typeof body.minBudget === 'number' && Number.isFinite(body.minBudget) ? body.minBudget : null;
    const maxBudget =
      typeof body.maxBudget === 'number' && Number.isFinite(body.maxBudget) ? body.maxBudget : null;
    const includeWithoutPrice =
      typeof body.includeWithoutPrice === 'boolean' ? body.includeWithoutPrice : undefined;
    const searchParams = sanitizeSearchParams(body.searchParams);

    try {
      const platformCounts = await computeAllPlatformCounts({
        platforms,
        q,
        keywords,
        filters,
        minBudget,
        maxBudget,
        includeWithoutPrice,
        searchParams,
      });
      res.json({ ok: true, platformCounts });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось подсчитать позиции по площадкам',
      });
    }
  });

  // --- Global Lower/Upper Price Bounds for Active Selection (Only has_price = 1 tenders) ---
  app.post('/api/tenders/price-bounds', requireAuth, async (req, res) => {
    const body = (req.body || {}) as {
      q?: unknown;
      keywords?: unknown;
      filters?: unknown;
      platforms?: unknown;
      refresh?: unknown;
      searchParams?: unknown;
    };
    const q = typeof body.q === 'string' ? body.q.trim() : '';
    const keywords = Array.isArray(body.keywords)
      ? body.keywords.filter((x): x is string => typeof x === 'string')
      : [];
    const filters = Array.isArray(body.filters) ? (body.filters as SavedFilter[]) : [];
    const platforms = parseCatalogPlatforms(body.platforms);
    const refresh = Boolean(body.refresh);
    const searchParams = sanitizeSearchParams(body.searchParams);
    const userAgent = req.get('user-agent') || undefined;

    try {
      const priceBounds = await computeSelectionPriceBounds({
        q,
        keywords,
        filters,
        platforms,
        searchParams,
        refresh,
        userAgent,
      });
      res.json({ ok: true, priceBounds });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось определить границы стоимости',
      });
    }
  });

  // --- Standard Fast Search Endpoint (backed by shared cache) ---
  app.get('/api/tenders/search', requireAuth, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const requestedRaw =
      typeof req.query.platforms === 'string'
        ? req.query.platforms.split(',').map((s) => s.trim())
        : ALL_PLATFORM_IDS;

    const enabledPlatforms = requestedRaw.filter((p): p is PlatformId =>
      ALL_PLATFORM_IDS.includes(p as PlatformId)
    );

    if (enabledPlatforms.length === 0) {
      res.json({
        items: [],
        platformStats: [],
        fetchedAt: new Date().toISOString(),
        query,
      });
      return;
    }

    const allItems: TenderItem[] = [];
    const platformStats: PlatformStat[] = [];

    for (const pid of enabledPlatforms) {
      const started = Date.now();
      const meta = PLATFORM_META_MAP[pid] || { name: pid, endpoint: '', format: '' };
      let usedCache = false;
      try {
        const result = await fetchPlatformWithSharedCache(pid, query, 20, { refresh: forceRefresh });
        usedCache = result.fromCache;
        allItems.push(...result.items);
        platformStats.push({
          id: pid,
          ...meta,
          status: 'ok',
          count: result.items.length,
          latencyMs: result.latencyMs,
        });
      } catch (err) {
        platformStats.push({
          id: pid,
          ...meta,
          status: 'error',
          count: 0,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : 'Ошибка подключения',
        });
      }
      if (!usedCache) {
        await sleep(160);
      }
    }

    res.json({
      items: allItems,
      platformStats,
      fetchedAt: new Date().toISOString(),
      query,
    });
  });

  // --- On-Demand Tender Detail Scraper (backed by shared cache + SQLite enrichment) ---
  app.get('/api/tenders/detail', requireAuth, async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url : '';
    const platform = typeof req.query.platform === 'string' ? (req.query.platform as PlatformId) : 'ppt_butb';
    const userAgent = req.get('user-agent') || undefined;
    try {
      await assertSafePublicUrl(url);
      const detail = await fetchDetailWithSharedCache(url, platform, userAgent);
      res.json({ ok: true, detail });
    } catch (err) {
      if (err instanceof UpstreamFetchError) {
        res.status(502).json({
          ok: false,
          error: err.message,
          code: err.code,
          details: err.details,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Не удалось загрузить детали закупки';
      const status = msg.includes('Некорректный') || msg.includes('запрещены') ? 400 : 502;
      res.status(status).json({
        ok: false,
        error: msg,
      });
    }
  });

  // --- In-Cabinet Document Parser ---
  app.post('/api/documents/parse', requireAuth, async (req, res) => {
    try {
      const { url, fileName, base64 } = (req.body || {}) as {
        url?: string;
        fileName?: string;
        base64?: string;
      };

      if (base64 && fileName) {
        const buffer = Buffer.from(base64, 'base64');
        const parsed = await parseDocumentBuffer(buffer, fileName);
        res.json(parsed);
        return;
      }

      if (!url) {
        res.status(400).json({ error: 'Укажите URL документа или загрузите файл' });
        return;
      }
      await assertSafePublicUrl(url);

      const upstream = await requestUrl(url, { timeoutMs: 10000 });
      if (!upstream.ok) {
        res.status(502).json({ error: `Не удалось скачать файл: HTTP ${upstream.status}` });
        return;
      }

      const name = fileName || url.split('/').pop()?.split('?')[0] || 'document.docx';
      const parsed = await parseDocumentBuffer(upstream.bodyBuffer, name);
      res.json(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка разбора документа';
      const status = msg.includes('Некорректный') || msg.includes('запрещены') ? 400 : 500;
      res.status(status).json({
        name: 'document',
        ext: 'other',
        text: '',
        error: msg,
      } satisfies ParsedDocumentResult);
    }
  });

  // --- Counterparty Lookup (EGR RB + MNS) ---
  app.get('/api/counterparty/lookup', requireAuth, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.status(400).json({ error: 'Введите УНП (9 цифр) или название компании' });
      return;
    }
    try {
      const dossier = await lookupBelarusCounterparty(q);
      res.json({ ok: true, dossier });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось получить сведения из ЕГР РБ',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Tender One server listening on http://0.0.0.0:${PORT} (DB: ${storageEngine === 'sqlite' ? 'SQLite data/tender_one.sqlite' : storageEngine})`
    );
    startSharedCacheScheduler({
      intervalMs: SHARED_CACHE_TTL_MS,
      warmupDelayMs: 8_000,
      onRefreshPlatformCache: refreshRecentPlatformCaches,
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
