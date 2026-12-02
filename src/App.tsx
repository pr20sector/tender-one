import {
  AlertTriangle,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Cookie,
  Download,
  EyeOff,
  FileUp,
  LayoutGrid,
  Menu,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Table as TableIcon,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AnalyticsView } from './components/AnalyticsView';
import { AuthPage } from './components/AuthPage';
import { BillingView } from './components/BillingView';
import { ConnectorsView } from './components/ConnectorsView';
import { CounterpartyView } from './components/CounterpartyView';
import { FiltersAndKeywordsView } from './components/FiltersAndKeywordsView';
import { LandingPage } from './components/LandingPage';
import { OwnerDashboard } from './components/OwnerDashboard';
import {
  detectTenderMapRegion,
  MAP_REGIONS,
  type MapRegionId,
  ProcurementMap,
} from './components/ProcurementMap';
import { ReportIssueModal } from './components/ReportIssueModal';
import { Sidebar, type ActiveTab } from './components/Sidebar';
import { TeamView } from './components/TeamView';
import { TenderCards } from './components/TenderCards';
import { TenderDrawer } from './components/TenderDrawer';
import { TenderTable } from './components/TenderTable';
import { ALL_PLATFORM_IDS, PLATFORMS_BY_ID, PLATFORMS_REGISTRY } from './data/platforms';
import type {
  ClientAccount,
  KeywordEntry,
  PlatformId,
  PlatformStat,
  PortalPlatformId,
  SubscriptionPlanId,
  TeamMember,
  TenderItem,
  TenderSearchParams,
  TenderStage,
  WorkspaceState,
} from './types/tender';
import { matchesPhrase } from './utils/keywordMatcher';

type SortMode = 'deadline' | 'date' | 'budget_desc' | 'budget_asc';
type AppScreen = 'landing' | 'auth' | 'workspace' | 'owner';

interface PortalErrorInfo {
  platform: PlatformId;
  error: string;
  code?: string;
  details?: string;
  requestUrl?: string;
}

const PORTAL_RECOVERY_CODES = new Set([
  'HTTP_403',
  'BOT_VERIFICATION',
  'AUTH_REQUIRED',
  'SPA_BROWSER_REQUIRED',
]);

const SLIDER_STEPS = 1000;

function sliderPosToPrice(pos: number, min: number, max: number): number {
  if (max <= min) return min;
  if (pos <= 0) return min;
  if (pos >= SLIDER_STEPS) return max;
  const t = pos / SLIDER_STEPS;
  const isSkewed = max > Math.max(1, min) * 80;
  const ratio = isSkewed ? Math.pow(t, 2.4) : t;
  return Math.round(min + (max - min) * ratio);
}

function priceToSliderPos(price: number, min: number, max: number): number {
  if (max <= min) return 0;
  const clamped = Math.max(min, Math.min(max, price));
  const norm = (clamped - min) / (max - min);
  const isSkewed = max > Math.max(1, min) * 80;
  const t = isSkewed ? Math.pow(norm, 1 / 2.4) : norm;
  return Math.round(t * SLIDER_STEPS);
}

function parseBudgetInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function hasTenderPrice(item: TenderItem): boolean {
  return (
    item.hasPrice === true ||
    (typeof item.budgetAmount === 'number' &&
      Number.isFinite(item.budgetAmount) &&
      item.budgetAmount > 0)
  );
}

function sanitizeClientSearchParams(params: TenderSearchParams): TenderSearchParams {
  const out: TenderSearchParams = {};
  for (const [k, v] of Object.entries(params)) {
    if (k === 'price_from' || k === 'price_to') continue;
    if (typeof v === 'string' && v.trim()) {
      (out as Record<string, string>)[k] = v.trim();
    }
  }
  return out;
}

function countActiveSearchParams(params: TenderSearchParams): number {
  return Object.values(params).filter((v) => typeof v === 'string' && v.trim().length > 0).length;
}

function matchesClientSearchParams(item: TenderItem, params: TenderSearchParams): boolean {
  const clean = sanitizeClientSearchParams(params);
  if (Object.keys(clean).length === 0) return true;
  if (clean.num) {
    const needle = clean.num.toLowerCase();
    if (!`${item.externalId} ${item.title}`.toLowerCase().includes(needle)) return false;
  }
  if (clean.iceGiasNum) {
    const needle = clean.iceGiasNum.toLowerCase();
    if (!`${item.externalId} ${item.title}`.toLowerCase().includes(needle)) return false;
  }
  if (clean.unp) {
    const needle = clean.unp.replace(/\s+/g, '');
    if (!item.buyerUnp.replace(/\s+/g, '').includes(needle)) return false;
  }
  if (clean.customer_text) {
    if (!item.buyer.toLowerCase().includes(clean.customer_text.toLowerCase())) return false;
  }
  if (clean.okrb) {
    const needle = clean.okrb.toLowerCase();
    const okrbJoined = [...(item.okrbCodes || []), ...item.lots.map((l) => l.okrbCode)]
      .join(' ')
      .toLowerCase();
    if (!okrbJoined.includes(needle)) return false;
  }
  if (clean.tnved) {
    const needle = clean.tnved.toLowerCase();
    const code = `${item.butbMeta?.tnvedCode || ''} ${(item.okrbCodes || []).join(' ')}`.toLowerCase();
    if (!code.includes(needle)) return false;
  }
  if (clean.fabricator) {
    const prod = (item.butbMeta?.producer || item.buyer || '').toLowerCase();
    if (!prod.includes(clean.fabricator.toLowerCase())) return false;
  }
  if (clean.description) {
    const hay = `${item.title} ${item.description} ${item.butbMeta?.brandName || ''}`.toLowerCase();
    if (!hay.includes(clean.description.toLowerCase())) return false;
  }
  if (clean.country) {
    const c = (item.country || item.butbMeta?.originCountry || '').toLowerCase();
    if (!c.includes(clean.country.toLowerCase())) return false;
  }
  if (clean.currency) {
    if ((item.budgetCurrency || '').toUpperCase() !== clean.currency.toUpperCase()) return false;
  }
  if (clean.isProducer === 'true' && item.butbMeta?.isProducer !== true) return false;
  if (clean.isProducer === 'false' && item.butbMeta?.isProducer !== false) return false;
  if (clean.statusOffer === 'open' && item.status !== 'active') return false;
  if (clean.statusOffer === 'close' && item.status === 'active') return false;

  const pFrom = parseBudgetInput(clean.price_from || '');
  const pTo = parseBudgetInput(clean.price_to || '');
  if (pFrom !== null && (!hasTenderPrice(item) || item.budgetAmount! < pFrom)) return false;
  if (pTo !== null && (!hasTenderPrice(item) || item.budgetAmount! > pTo)) return false;

  const getClientMinskYmd = (iso?: string | null): string | null => {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Minsk',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  };

  if (clean.created_from && item.publishedAt) {
    const pubYmd = getClientMinskYmd(item.publishedAt);
    if (pubYmd && pubYmd < clean.created_from) return false;
  }
  if (clean.created_to && item.publishedAt) {
    const pubYmd = getClientMinskYmd(item.publishedAt);
    if (pubYmd && pubYmd > clean.created_to) return false;
  }
  if (clean.request_end_from && item.deadlineAt) {
    const deadYmd = getClientMinskYmd(item.deadlineAt);
    if (deadYmd && deadYmd < clean.request_end_from) return false;
  }
  if (clean.request_end_to && item.deadlineAt) {
    const deadYmd = getClientMinskYmd(item.deadlineAt);
    if (deadYmd && deadYmd > clean.request_end_to) return false;
  }
  return true;
}

function matchesBudgetBounds(
  item: TenderItem,
  minVal: number | null,
  maxVal: number | null,
  includeWithoutPrice: boolean
): boolean {
  if (!hasTenderPrice(item)) {
    return includeWithoutPrice;
  }
  if (minVal !== null && item.budgetAmount! < minVal) return false;
  if (maxVal !== null && item.budgetAmount! > maxVal) return false;
  return true;
}

const STORAGE_KEYS = {
  authToken: 'tender_one_auth_token',
  ownerToken: 'tender_one_owner_token',
  screen: 'tender_one_screen',
  activeTab: 'tender_one_active_tab',
  queuePrefs: 'tender_one_queue_prefs',
} as const;

interface QueuePrefs {
  viewMode?: 'table' | 'cards';
  sortMode?: SortMode;
  autoRefreshMin?: number;
  queryInput?: string;
  selectedKeywordIds?: string[];
  selectedPlatforms?: PlatformId[];
  minBudgetText?: string;
  maxBudgetText?: string;
  includeWithoutPrice?: boolean;
  pinnedWithoutPrice?: boolean;
  activeMapRegion?: MapRegionId | null;
  currentPage?: number;
  searchParams?: TenderSearchParams;
}

const VALID_SORT_MODES: SortMode[] = ['deadline', 'date', 'budget_desc', 'budget_asc'];

function readQueuePrefs(clientId: string): QueuePrefs | null {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEYS.queuePrefs}:${clientId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as QueuePrefs) : null;
  } catch {
    return null;
  }
}

function writeQueuePrefs(clientId: string, prefs: QueuePrefs | null): void {
  try {
    const key = `${STORAGE_KEYS.queuePrefs}:${clientId}`;
    if (prefs === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(prefs));
    }
  } catch {
    // ignore storage errors
  }
}

const VALID_TABS: ActiveTab[] = [
  'queue',
  'saved',
  'hidden',
  'map',
  'filters',
  'counterparty',
  'analytics',
  'team',
  'connectors',
  'billing',
];

function readStoredString(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStoredString(key: string, value: string | null): void {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

function buildCriteriaSignature(kwList: KeywordEntry[]): string {
  const kws = kwList
    .filter((k) => k.enabled)
    .map((k) => k.word.trim().toLowerCase())
    .filter(Boolean)
    .sort();
  return JSON.stringify({ kws });
}

function isOwnerRoute(): boolean {
  try {
    return window.location.pathname === '/owner' || window.location.hash === '#owner';
  } catch {
    return false;
  }
}

export default function App() {
  const [restoringSession, setRestoringSession] = useState<boolean>(() =>
    Boolean(readStoredString(STORAGE_KEYS.authToken) || readStoredString(STORAGE_KEYS.ownerToken))
  );
  const [screen, setScreen] = useState<AppScreen>(() => (isOwnerRoute() ? 'owner' : 'landing'));
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [preselectedPlan, setPreselectedPlan] = useState<SubscriptionPlanId>('year_1');
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [client, setClient] = useState<ClientAccount | null>(null);
  const [ownerToken, setOwnerToken] = useState<string | null>(null);
  const [sessionMember, setSessionMember] = useState<{
    id: string;
    name: string;
    role: 'admin' | 'manager';
  } | null>(null);
  const [issueModalOpen, setIssueModalOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('queue');
  const [activeMapRegion, setActiveMapRegion] = useState<MapRegionId | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Per-client workspace state from Express + MySQL / DB
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [keywords, setKeywords] = useState<KeywordEntry[]>([]);
  const [workflow, setWorkflow] = useState<WorkspaceState['workflow']>({});
  const [comments, setComments] = useState<WorkspaceState['comments']>({});
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [activeUserId, setActiveUserId] = useState('usr-admin');
  const [lastVisitedAt, setLastVisitedAt] = useState<string>(new Date(Date.now() - 86400000).toISOString());
  const [seenTenderIds, setSeenTenderIds] = useState<Set<string>>(() => new Set());
  const [baselineEstablished, setBaselineEstablished] = useState(false);
  const [autoRefreshMin, setAutoRefreshMin] = useState<number>(20);

  // Tender queue state
  const [tenders, setTenders] = useState<TenderItem[]>([]);
  const [platformStats, setPlatformStats] = useState<PlatformStat[]>([]);
  const [disabledPlatforms, setDisabledPlatforms] = useState<PlatformId[]>([]);
  const [queryInput, setQueryInput] = useState('');
  const [selectedPlatforms, setSelectedPlatforms] = useState<PlatformId[]>(() =>
    ALL_PLATFORM_IDS.slice(0, 1)
  );
  const [selectedKeywordIds, setSelectedKeywordIds] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [sortMode, setSortMode] = useState<SortMode>('date');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [selectedTender, setSelectedTender] = useState<TenderItem | null>(null);
  const [counterpartyPreset, setCounterpartyPreset] = useState('');

  // Multi-parameter filter & portal error/recovery state
  const [searchParams, setSearchParams] = useState<TenderSearchParams>({});
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [portalRequestUrls, setPortalRequestUrls] = useState<Partial<Record<PlatformId, string>>>({});
  const [portalErrors, setPortalErrors] = useState<Partial<Record<PlatformId, PortalErrorInfo>>>({});
  const [cookieInput, setCookieInput] = useState('');
  const [savingCookie, setSavingCookie] = useState(false);
  const [cookieSavedNotice, setCookieSavedNotice] = useState<string | null>(null);
  const [showHtmlPaste, setShowHtmlPaste] = useState(false);
  const [htmlInput, setHtmlInput] = useState('');
  const [importingHtml, setImportingHtml] = useState(false);
  const [htmlImportError, setHtmlImportError] = useState<string | null>(null);
  const [activeCookies, setActiveCookies] = useState<Partial<Record<PortalPlatformId, boolean>>>({});

  // Budget filter & dual-slider state
  const [priceBounds, setPriceBounds] = useState<{ min: number; max: number } | null>(null);
  const [loadingPriceBounds, setLoadingPriceBounds] = useState(false);
  const [minBudgetText, setMinBudgetText] = useState('');
  const [maxBudgetText, setMaxBudgetText] = useState('');
  const [budgetFilter, setBudgetFilter] = useState<{ min: number | null; max: number | null }>({
    min: null,
    max: null,
  });
  const [includeWithoutPrice, setIncludeWithoutPrice] = useState(true);

  const PAGE_SIZE = 20;
  const [currentPage, setCurrentPage] = useState(1);
  const [catalogTotalCount, setCatalogTotalCount] = useState<number | null>(null);
  const [catalogPageItems, setCatalogPageItems] = useState<TenderItem[] | null>(null);
  const [catalogSearchQuery, setCatalogSearchQuery] = useState('');
  const [serverKeywordTotals, setServerKeywordTotals] = useState<Record<string, number>>({});
  const [platformCounts, setPlatformCounts] = useState<Partial<Record<PlatformId, number>>>({});
  const [loadingPage, setLoadingPage] = useState(false);

  // Sequential / throttled search state
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    current: number;
    total: number;
    percent: number;
    platformName: string;
    keyword: string;
    foundSoFar: number;
  } | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const catalogReqSeqRef = useRef(0);
  const boundsReqSeqRef = useRef(0);
  const lastBoundsSigRef = useRef('');
  const budgetDebounceRef = useRef<number | null>(null);
  const queryDebounceRef = useRef<number | null>(null);
  const searchParamsDebounceRef = useRef<number | null>(null);
  const searchParamsRef = useRef<TenderSearchParams>({});
  const queryInputRef = useRef('');
  const selectedKeywordIdsRef = useRef<string[]>([]);
  const sortModeRef = useRef<SortMode>('date');
  const budgetFilterRef = useRef<{ min: number | null; max: number | null }>({
    min: null,
    max: null,
  });
  const includeWithoutPriceRef = useRef(true);
  const pinnedWithoutPriceRef = useRef(false);
  const tendersRef = useRef<TenderItem[]>([]);
  const baselineRef = useRef(false);
  const searchingRef = useRef(false);
  const authTokenRef = useRef<string | null>(null);
  const lastSyncedCriteriaRef = useRef<string>('');
  const keywordsRef = useRef<KeywordEntry[]>([]);
  const selectedPlatformsRef = useRef<PlatformId[]>(ALL_PLATFORM_IDS.slice(0, 1));

  useEffect(() => {
    tendersRef.current = tenders;
  }, [tenders]);

  useEffect(() => {
    baselineRef.current = baselineEstablished;
  }, [baselineEstablished]);

  useEffect(() => {
    searchingRef.current = searching;
  }, [searching]);

  useEffect(() => {
    authTokenRef.current = authToken;
  }, [authToken]);

  useEffect(() => {
    keywordsRef.current = keywords;
  }, [keywords]);

  useEffect(() => {
    selectedPlatformsRef.current = selectedPlatforms;
  }, [selectedPlatforms]);

  useEffect(() => {
    budgetFilterRef.current = budgetFilter;
  }, [budgetFilter]);

  useEffect(() => {
    includeWithoutPriceRef.current = includeWithoutPrice;
  }, [includeWithoutPrice]);

  useEffect(() => {
    searchParamsRef.current = searchParams;
  }, [searchParams]);

  useEffect(() => {
    queryInputRef.current = queryInput;
  }, [queryInput]);

  useEffect(() => {
    selectedKeywordIdsRef.current = selectedKeywordIds;
  }, [selectedKeywordIds]);

  useEffect(() => {
    sortModeRef.current = sortMode;
  }, [sortMode]);

  // Restore active client / staff / owner session after browser reload
  useEffect(() => {
    let cancelled = false;
    const savedAuth = readStoredString(STORAGE_KEYS.authToken);
    const savedOwner = readStoredString(STORAGE_KEYS.ownerToken);
    const savedScreen = readStoredString(STORAGE_KEYS.screen);
    const savedTab = readStoredString(STORAGE_KEYS.activeTab);

    if (!savedAuth && !savedOwner) {
      setRestoringSession(false);
      return;
    }

    void (async () => {
      let validOwnerToken: string | null = null;
      if (savedOwner) {
        try {
          const ownerRes = await fetch('/api/owner/me', {
            headers: { Authorization: `Bearer ${savedOwner}` },
          });
          if (ownerRes.ok) {
            validOwnerToken = savedOwner;
          }
        } catch {
          validOwnerToken = null;
        }
      }

      let validClient: ClientAccount | null = null;
      let validStaff: { id: string; name: string; role: 'admin' | 'manager' } | null = null;
      let validAuth: string | null = null;

      if (savedAuth) {
        try {
          const meRes = await fetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${savedAuth}` },
          });
          const meData = (await meRes.json().catch(() => ({}))) as {
            ok?: boolean;
            client?: ClientAccount;
            staffMember?: { id: string; name: string; role: 'admin' | 'manager' };
          };
          if (meRes.ok && meData.ok && meData.client) {
            validAuth = savedAuth;
            validClient = meData.client;
            validStaff = meData.staffMember || null;
          }
        } catch {
          validAuth = null;
        }
      }

      if (cancelled) return;

      if (!validOwnerToken) {
        writeStoredString(STORAGE_KEYS.ownerToken, null);
      }
      if (!validAuth) {
        writeStoredString(STORAGE_KEYS.authToken, null);
        writeStoredString(STORAGE_KEYS.activeTab, null);
      }

      if (validOwnerToken) {
        setOwnerToken(validOwnerToken);
      }
      if (validAuth && validClient) {
        setAuthToken(validAuth);
        setClient(validClient);
        setSessionMember(validStaff);
        setTeam([
          {
            id: validStaff?.id || 'usr-admin',
            name: validStaff?.name || validClient.companyName,
            role: validStaff?.role || 'admin',
            position: validStaff
              ? validStaff.role === 'admin'
                ? 'Администратор'
                : 'Сотрудник'
              : 'Руководитель аккаунта',
            email: validStaff ? '' : validClient.email,
          },
        ]);
        setActiveUserId(validStaff ? validStaff.id : 'usr-admin');
        if (savedTab && VALID_TABS.includes(savedTab as ActiveTab)) {
          const requestedTab = savedTab as ActiveTab;
          const isManager = validStaff?.role === 'manager';
          setActiveTab(requestedTab === 'billing' && isManager ? 'queue' : requestedTab);
        }
      }

      if (isOwnerRoute() || (savedScreen === 'owner' && validOwnerToken)) {
        setScreen('owner');
      } else if (validAuth && validClient && savedScreen !== 'landing') {
        setScreen('workspace');
      } else if (!validAuth && !validOwnerToken) {
        writeStoredString(STORAGE_KEYS.screen, null);
      }

      setRestoringSession(false);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Persist session state into localStorage after initial restoration completes
  useEffect(() => {
    if (restoringSession) return;
    writeStoredString(STORAGE_KEYS.authToken, authToken);
    writeStoredString(STORAGE_KEYS.ownerToken, ownerToken);
    if (screen === 'workspace' || screen === 'owner') {
      writeStoredString(STORAGE_KEYS.screen, screen);
    } else {
      writeStoredString(STORAGE_KEYS.screen, null);
    }
    if (authToken) {
      writeStoredString(STORAGE_KEYS.activeTab, activeTab);
    }
  }, [restoringSession, authToken, ownerToken, screen, activeTab]);

  useEffect(() => {
    const onRouteSync = () => {
      if (isOwnerRoute()) {
        setScreen('owner');
      }
    };
    window.addEventListener('popstate', onRouteSync);
    window.addEventListener('hashchange', onRouteSync);
    return () => {
      window.removeEventListener('popstate', onRouteSync);
      window.removeEventListener('hashchange', onRouteSync);
    };
  }, []);

  const handleOpenAdminWorkspace = useCallback(
    async (targetTab: ActiveTab = 'queue') => {
      if (authToken && client) {
        setActiveTab(targetTab);
        setScreen('workspace');
        return;
      }
      if (!ownerToken) return;
      try {
        const res = await fetch('/api/owner/workspace-session', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}` },
        });
        const data = await res.json();
        if (res.ok && data.ok && data.token && data.client) {
          setSessionMember(null);
          setAuthToken(data.token);
          setClient(data.client);
          setActiveTab(targetTab);
          setScreen('workspace');
        }
      } catch {
        // fallback stay on current screen
      }
    },
    [authToken, client, ownerToken]
  );

  const activeUser = useMemo<TeamMember>(() => {
    if (sessionMember) {
      const matched = team.find((m) => m.id === sessionMember.id);
      if (matched) return matched;
      return {
        id: sessionMember.id,
        name: sessionMember.name,
        role: sessionMember.role,
        position: sessionMember.role === 'admin' ? 'Администратор' : 'Сотрудник',
        email: '',
      };
    }
    return (
      team.find((m) => m.id === activeUserId) ||
      team[0] || {
        id: 'usr-admin',
        name: client?.companyName || 'Профиль компании',
        role: 'admin',
        position: 'Руководитель аккаунта',
        email: client?.email || '',
      }
    );
  }, [team, activeUserId, sessionMember, client]);

  const canViewBilling = activeUser.role === 'admin';

  useEffect(() => {
    if (activeTab === 'billing' && !canViewBilling) {
      setActiveTab('queue');
    }
  }, [activeTab, canViewBilling]);

  const enabledPlatforms = useMemo(
    () => ALL_PLATFORM_IDS.filter((id) => !disabledPlatforms.includes(id)),
    [disabledPlatforms]
  );

  const enabledKeywordsList = useMemo(() => keywords.filter((k) => k.enabled), [keywords]);

  const enabledKeywords = useMemo(
    () => enabledKeywordsList.map((k) => k.word),
    [enabledKeywordsList]
  );

  const persistWorkspacePatch = useCallback(
    (patch: Partial<WorkspaceState>) => {
      if (!authTokenRef.current) return;
      fetch('/api/workspace', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authTokenRef.current}`,
        },
        body: JSON.stringify(patch),
      }).catch(() => {});
    },
    []
  );

  const fetchCatalogCounts = useCallback(
    async (
      kwsList: string[],
      refresh = false,
      tokenOverride?: string,
      platformsOverride?: PlatformId[]
    ) => {
      const tokenForReq = tokenOverride || authTokenRef.current;
      if (!tokenForReq) return;
      const baseEnabled = enabledPlatforms.length > 0 ? enabledPlatforms : ALL_PLATFORM_IDS;
      const targetCandidate = (platformsOverride || selectedPlatformsRef.current).find((id) =>
        baseEnabled.includes(id)
      );
      const effectivePlatforms = targetCandidate ? [targetCandidate] : baseEnabled.slice(0, 1);
      try {
        const res = await fetch('/api/tenders/catalog-counts', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenForReq}`,
          },
          body: JSON.stringify({
            keywords: kwsList,
            filters: [],
            platforms: effectivePlatforms,
            refresh,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          keywordCounts?: Record<string, number>;
          previewItems?: TenderItem[];
        };
        if (!res.ok || !data.ok) return;
        if (data.keywordCounts) {
          setServerKeywordTotals(data.keywordCounts);
        }
        if (Array.isArray(data.previewItems) && data.previewItems.length > 0) {
          setTenders((prev) => {
            const map = new Map<string, TenderItem>();
            for (const item of data.previewItems!) {
              map.set(item.id, item);
            }
            for (const existing of prev) {
              if (!map.has(existing.id)) map.set(existing.id, existing);
            }
            return Array.from(map.values());
          });
        }
      } catch {
        // ignore background count refresh errors
      }
    },
    [enabledPlatforms]
  );

  const fetchPriceBoundsForSelection = useCallback(
    async (
      cleanQ: string,
      kwsToQuery: string[],
      refresh = false,
      tokenOverride?: string,
      platformsOverride?: PlatformId[],
      paramsOverride?: TenderSearchParams
    ) => {
      const tokenForReq = tokenOverride || authTokenRef.current;
      if (!tokenForReq) return;
      const baseEnabled = enabledPlatforms.length > 0 ? enabledPlatforms : ALL_PLATFORM_IDS;
      const targetCandidate = (platformsOverride || selectedPlatformsRef.current).find((id) =>
        baseEnabled.includes(id)
      );
      const effectivePlatforms = targetCandidate ? [targetCandidate] : baseEnabled.slice(0, 1);
      const cleanParams = sanitizeClientSearchParams(paramsOverride ?? searchParamsRef.current);
      const reqId = ++boundsReqSeqRef.current;
      setLoadingPriceBounds(true);
      try {
        const res = await fetch('/api/tenders/price-bounds', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenForReq}`,
          },
          body: JSON.stringify({
            q: cleanQ,
            keywords: kwsToQuery,
            filters: [],
            platforms: effectivePlatforms,
            searchParams: cleanParams,
            refresh,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          priceBounds?: { min: number; max: number } | null;
        };
        if (reqId !== boundsReqSeqRef.current) return;
        if (res.ok && data.ok) {
          setPriceBounds(data.priceBounds ?? null);
        }
      } catch {
        // ignore price bounds failure
      } finally {
        if (reqId === boundsReqSeqRef.current) {
          setLoadingPriceBounds(false);
        }
      }
    },
    [enabledPlatforms]
  );

  const fetchCatalogForSelection = useCallback(
    async (
      pageNum: number,
      options: {
        keywordIds?: string[];
        overrideKeywordsList?: KeywordEntry[];
        platformsOverride?: PlatformId[];
        customQuery?: string;
        sortOverride?: SortMode;
        minBudget?: number | null;
        maxBudget?: number | null;
        includeWithoutPrice?: boolean;
        searchParamsOverride?: TenderSearchParams;
        resetBudget?: boolean;
        refresh?: boolean;
        tokenOverride?: string;
      } = {}
    ) => {
      const tokenForReq = options.tokenOverride || authTokenRef.current;
      if (!tokenForReq) return;

      if (catalogAbortRef.current) {
        catalogAbortRef.current.abort();
      }
      const controller = new AbortController();
      catalogAbortRef.current = controller;

      const reqSeq = ++catalogReqSeqRef.current;
      const safePage = Math.max(1, Math.floor(pageNum));
      const cleanQ = (
        options.customQuery !== undefined ? options.customQuery : queryInputRef.current
      ).trim();
      const sortToUse = options.sortOverride || sortModeRef.current;
      const kwIdsToUse = options.keywordIds ?? selectedKeywordIdsRef.current;
      const paramsToUse = sanitizeClientSearchParams(
        options.searchParamsOverride ?? searchParamsRef.current
      );

      const baseEnabled = enabledPlatforms.length > 0 ? enabledPlatforms : ALL_PLATFORM_IDS;
      const targetCandidate = (options.platformsOverride || selectedPlatformsRef.current).find((id) =>
        baseEnabled.includes(id)
      );
      const effectivePlatforms = targetCandidate ? [targetCandidate] : baseEnabled.slice(0, 1);

      const allEnabledKws = (options.overrideKeywordsList ?? keywordsRef.current).filter((k) => k.enabled);
      const activeSelectedKws = allEnabledKws.filter((k) => kwIdsToUse.includes(k.id));

      // By default (no word selected) NO keyword filter is sent — full platform catalog is queried.
      const activeKwsToQuery = cleanQ ? [] : activeSelectedKws.map((k) => k.word);

      const selectionSig = JSON.stringify({
        q: cleanQ,
        kws: activeKwsToQuery,
        platforms: [...effectivePlatforms].sort(),
        params: paramsToUse,
      });
      const selectionChanged = selectionSig !== lastBoundsSigRef.current;
      const shouldResetBudget = Boolean(options.resetBudget);

      if (shouldResetBudget) {
        if (budgetDebounceRef.current) {
          window.clearTimeout(budgetDebounceRef.current);
          budgetDebounceRef.current = null;
        }
        budgetFilterRef.current = { min: null, max: null };
        setBudgetFilter({ min: null, max: null });
        setMinBudgetText('');
        setMaxBudgetText('');
        pinnedWithoutPriceRef.current = false;
        includeWithoutPriceRef.current = true;
        setIncludeWithoutPrice(true);
      }
      if (selectionChanged) {
        lastBoundsSigRef.current = selectionSig;
        setPriceBounds(null);
      }

      const resolvedMinBudget = shouldResetBudget
        ? null
        : options.minBudget !== undefined
          ? options.minBudget
          : budgetFilterRef.current.min;
      const resolvedMaxBudget = shouldResetBudget
        ? null
        : options.maxBudget !== undefined
          ? options.maxBudget
          : budgetFilterRef.current.max;
      const resolvedIncludeWithoutPrice = shouldResetBudget
        ? true
        : options.includeWithoutPrice !== undefined
          ? options.includeWithoutPrice
          : includeWithoutPriceRef.current;

      setLoadingPage(true);
      setSearchError(null);
      try {
        const res = await fetch('/api/tenders/catalog-query', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenForReq}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            page: safePage,
            pageSize: PAGE_SIZE,
            sort: sortToUse,
            q: cleanQ,
            keywords: activeKwsToQuery,
            filters: [],
            platforms: effectivePlatforms,
            allPlatforms: baseEnabled,
            minBudget: resolvedMinBudget,
            maxBudget: resolvedMaxBudget,
            includeWithoutPrice: resolvedIncludeWithoutPrice,
            searchParams: paramsToUse,
            refresh: Boolean(options.refresh),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          items?: TenderItem[];
          totalCount?: number;
          page?: number;
          priceBounds?: { min: number; max: number } | null;
          platformStat?: PlatformStat;
          platformStats?: PlatformStat[];
          platformCounts?: Partial<Record<PlatformId, number>>;
          requestUrls?: Partial<Record<PlatformId, string>>;
          platformErrors?: Partial<Record<PlatformId, PortalErrorInfo>>;
          error?: string;
        };
        if (reqSeq !== catalogReqSeqRef.current) return;
        if (!res.ok || !data.ok || !Array.isArray(data.items)) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }

        const resolvedTotal = typeof data.totalCount === 'number' ? data.totalCount : data.items.length;
        setCatalogPageItems(data.items);
        setCatalogTotalCount(resolvedTotal);
        setCatalogSearchQuery(cleanQ);
        setCurrentPage(data.page || safePage);
        setPortalRequestUrls(data.requestUrls || {});
        setPortalErrors(data.platformErrors || {});
        if (data.platformCounts) {
          setPlatformCounts({
            ...data.platformCounts,
            ...(effectivePlatforms.length === 1 ? { [effectivePlatforms[0]]: resolvedTotal } : {}),
          });
        } else if (effectivePlatforms.length === 1) {
          setPlatformCounts((prev) => ({ ...prev, [effectivePlatforms[0]]: resolvedTotal }));
        }

        if (data.priceBounds !== undefined) {
          setPriceBounds(data.priceBounds ?? null);
          setLoadingPriceBounds(false);

          const hasManualBudget =
            resolvedMinBudget !== null || resolvedMaxBudget !== null;
          const nextBounds = data.priceBounds;
          const isDisjoint =
            Boolean(nextBounds) &&
            hasManualBudget &&
            ((resolvedMinBudget !== null && resolvedMinBudget > nextBounds!.max) ||
              (resolvedMaxBudget !== null && resolvedMaxBudget < nextBounds!.min) ||
              (resolvedMinBudget !== null &&
                resolvedMaxBudget !== null &&
                resolvedMinBudget > resolvedMaxBudget));
          if (selectionChanged && isDisjoint) {
            const nextIncludeWithout = pinnedWithoutPriceRef.current
              ? includeWithoutPriceRef.current
              : true;
            budgetFilterRef.current = { min: null, max: null };
            setBudgetFilter({ min: null, max: null });
            setMinBudgetText('');
            setMaxBudgetText('');
            if (!pinnedWithoutPriceRef.current) {
              includeWithoutPriceRef.current = true;
              setIncludeWithoutPrice(true);
            }
            void fetchCatalogForSelection(1, {
              keywordIds: kwIdsToUse,
              overrideKeywordsList: options.overrideKeywordsList,
              platformsOverride: effectivePlatforms,
              customQuery: cleanQ,
              sortOverride: sortToUse,
              minBudget: null,
              maxBudget: null,
              includeWithoutPrice: nextIncludeWithout,
              searchParamsOverride: paramsToUse,
              tokenOverride: tokenForReq,
            });
            return;
          }
        } else if (selectionChanged || options.refresh) {
          void fetchPriceBoundsForSelection(
            cleanQ,
            activeKwsToQuery,
            Boolean(options.refresh),
            tokenForReq,
            effectivePlatforms,
            paramsToUse
          );
        }

        if (cleanQ) {
          setServerKeywordTotals((prev) => ({ ...prev, [cleanQ.toLowerCase()]: resolvedTotal }));
        } else if (activeKwsToQuery.length === 1 && resolvedMinBudget === null && resolvedMaxBudget === null) {
          setServerKeywordTotals((prev) => ({
            ...prev,
            [activeKwsToQuery[0].trim().toLowerCase()]: resolvedTotal,
          }));
        }

        setTenders((prev) => {
          const map = new Map<string, TenderItem>();
          for (const item of data.items!) {
            map.set(item.id, item);
          }
          for (const existing of prev) {
            if (!map.has(existing.id)) map.set(existing.id, existing);
          }
          return Array.from(map.values());
        });

        if (Array.isArray(data.platformStats) && data.platformStats.length > 0) {
          setPlatformStats(data.platformStats);
        } else if (data.platformStat) {
          setPlatformStats([data.platformStat]);
        }

        if (!baselineRef.current && data.items.length > 0) {
          const initialIds = data.items.map((t) => t.id);
          baselineRef.current = true;
          setBaselineEstablished(true);
          setSeenTenderIds((prev) => {
            const next = new Set(prev);
            for (const id of initialIds) next.add(id);
            return next;
          });
          fetch('/api/workspace/touch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${tokenForReq}`,
            },
            body: JSON.stringify({ seenTenderIds: initialIds }),
          }).catch(() => {});
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqSeq === catalogReqSeqRef.current) {
          const errMsg = err instanceof Error ? err.message : 'Не удалось загрузить страницу каталога';
          setSearchError(errMsg);
          setCatalogPageItems([]);
          setCatalogTotalCount(0);
          if (effectivePlatforms.length === 1) {
            setPlatformCounts((prev) => ({ ...prev, [effectivePlatforms[0]]: 0 }));
          }
          setPlatformStats(
            effectivePlatforms.map((pid) => {
              const meta = PLATFORMS_REGISTRY.find((p) => p.id === pid);
              return {
                id: pid,
                name: meta?.name || pid,
                endpoint: meta?.endpoint || '',
                format: meta?.format || '',
                status: 'error' as const,
                count: 0,
                latencyMs: 0,
                error: errMsg,
              };
            })
          );
        }
      } finally {
        if (reqSeq === catalogReqSeqRef.current) {
          setLoadingPage(false);
        }
      }
    },
    [enabledPlatforms, fetchPriceBoundsForSelection]
  );

  const runStreamSearch = useCallback(
    (
      mode: 'custom' | 'dictionary',
      customQuery?: string,
      overrideKeywordsList?: KeywordEntry[],
      platformsOverride?: PlatformId[],
      tokenOverride?: string,
      refresh = false,
      catalogOverrides?: {
        keywordIds?: string[];
        sortOverride?: SortMode;
        minBudget?: number | null;
        maxBudget?: number | null;
        includeWithoutPrice?: boolean;
        searchParamsOverride?: TenderSearchParams;
        resetBudget?: boolean;
        page?: number;
      }
    ) => {
      if (streamAbortRef.current) {
        streamAbortRef.current.abort();
        streamAbortRef.current = null;
      }

      const tokenForStream = tokenOverride || authTokenRef.current;
      if (!tokenForStream) return;

      const baseEnabled = enabledPlatforms.length > 0 ? enabledPlatforms : ALL_PLATFORM_IDS;
      const targetCandidate = (platformsOverride || selectedPlatformsRef.current).find((id) =>
        baseEnabled.includes(id)
      );
      const finalPlatforms = targetCandidate ? [targetCandidate] : baseEnabled.slice(0, 1);
      if (finalPlatforms.length === 0) {
        setSearching(false);
        setProgress(null);
        return;
      }

      const cleanCustom = customQuery?.trim() || '';
      const kwsObjects = overrideKeywordsList !== undefined ? overrideKeywordsList : keywordsRef.current;
      const enabledKwWords = kwsObjects.filter((k) => k.enabled).map((k) => k.word);

      if (enabledKwWords.length > 0) {
        void fetchCatalogCounts(enabledKwWords, refresh, tokenForStream, finalPlatforms);
      }

      void fetchCatalogForSelection(catalogOverrides?.page ?? 1, {
        customQuery: mode === 'custom' ? cleanCustom : '',
        overrideKeywordsList: kwsObjects,
        platformsOverride: finalPlatforms,
        keywordIds: catalogOverrides?.keywordIds,
        sortOverride: catalogOverrides?.sortOverride,
        minBudget: catalogOverrides?.minBudget,
        maxBudget: catalogOverrides?.maxBudget,
        includeWithoutPrice: catalogOverrides?.includeWithoutPrice,
        searchParamsOverride: catalogOverrides?.searchParamsOverride,
        resetBudget: catalogOverrides?.resetBudget,
        refresh,
        tokenOverride: tokenForStream,
      });
    },
    [enabledPlatforms, fetchCatalogCounts, fetchCatalogForSelection]
  );

  // Load client workspace right after login/registration
  useEffect(() => {
    if (!authToken || !client) return;
    let cancelled = false;
    setWorkspaceLoaded(false);

    fetch('/api/workspace', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => {
        if (!r.ok) throw new Error('Unauthorized');
        return r.json();
      })
      .then((ws: WorkspaceState) => {
        if (cancelled) return;
        const wsKeywords = ws.keywords || [];
        setKeywords(wsKeywords);
        keywordsRef.current = wsKeywords;
        setWorkflow(ws.workflow || {});
        setComments(ws.comments || {});
        if (Array.isArray(ws.team) && ws.team.length > 0) setTeam(ws.team);
        if (ws.activeUserId) setActiveUserId(ws.activeUserId);
        const wsDisabled = Array.isArray(ws.disabledPlatforms)
          ? ws.disabledPlatforms.filter((id) => ALL_PLATFORM_IDS.includes(id))
          : [];
        const safeDisabled =
          ALL_PLATFORM_IDS.length === 0
            ? []
            : wsDisabled.length >= ALL_PLATFORM_IDS.length
              ? wsDisabled.slice(0, -1)
              : wsDisabled;
        const activeIds = ALL_PLATFORM_IDS.filter((id) => !safeDisabled.includes(id));
        setDisabledPlatforms(safeDisabled);
        setSelectedPlatforms(activeIds.slice(0, 1));

        if (ws.lastVisitedAt) setLastVisitedAt(ws.lastVisitedAt);
        if (Array.isArray(ws.seenTenderIds) && ws.seenTenderIds.length > 0) {
          setSeenTenderIds(new Set(ws.seenTenderIds));
          baselineRef.current = true;
          setBaselineEstablished(true);
        } else {
          setSeenTenderIds(new Set());
          baselineRef.current = false;
          setBaselineEstablished(false);
        }
        if (Array.isArray(ws.cachedTenders) && ws.cachedTenders.length > 0) {
          setTenders(ws.cachedTenders);
          tendersRef.current = ws.cachedTenders;
        } else {
          setTenders([]);
          tendersRef.current = [];
        }
        const savedPrefs = readQueuePrefs(client.id);
        const restoredViewMode: 'table' | 'cards' =
          savedPrefs?.viewMode === 'cards' ? 'cards' : 'table';
        const restoredSortMode: SortMode =
          savedPrefs?.sortMode && VALID_SORT_MODES.includes(savedPrefs.sortMode)
            ? savedPrefs.sortMode
            : 'date';
        const restoredAutoRefresh =
          typeof savedPrefs?.autoRefreshMin === 'number' &&
          [0, 1, 5, 20].includes(savedPrefs.autoRefreshMin)
            ? savedPrefs.autoRefreshMin
            : 20;
        const restoredQuery = typeof savedPrefs?.queryInput === 'string' ? savedPrefs.queryInput : '';
        const restoredSearchParams =
          savedPrefs?.searchParams && typeof savedPrefs.searchParams === 'object'
            ? sanitizeClientSearchParams(savedPrefs.searchParams)
            : {};
        const enabledKwList = wsKeywords.filter((k) => k.enabled);
        const restoredKwIds = Array.isArray(savedPrefs?.selectedKeywordIds)
          ? savedPrefs.selectedKeywordIds.filter((id) => enabledKwList.some((k) => k.id === id))
          : [];
        const restoredSingle = Array.isArray(savedPrefs?.selectedPlatforms)
          ? savedPrefs.selectedPlatforms.find((id) => activeIds.includes(id))
          : undefined;
        const finalRestoredPlatforms = restoredSingle ? [restoredSingle] : activeIds.slice(0, 1);
        const restoredMinText =
          typeof savedPrefs?.minBudgetText === 'string' ? savedPrefs.minBudgetText : '';
        const restoredMaxText =
          typeof savedPrefs?.maxBudgetText === 'string' ? savedPrefs.maxBudgetText : '';
        const restoredMinNum = parseBudgetInput(restoredMinText);
        const restoredMaxNum = parseBudgetInput(restoredMaxText);
        const restoredHasRange = restoredMinNum !== null || restoredMaxNum !== null;
        const restoredPinned = Boolean(savedPrefs?.pinnedWithoutPrice);
        const restoredIncludeWithoutPrice =
          typeof savedPrefs?.includeWithoutPrice === 'boolean'
            ? savedPrefs.includeWithoutPrice
            : !restoredHasRange;
        const restoredMapRegion =
          savedPrefs?.activeMapRegion && MAP_REGIONS.some((r) => r.id === savedPrefs.activeMapRegion)
            ? savedPrefs.activeMapRegion
            : null;
        const restoredPage =
          typeof savedPrefs?.currentPage === 'number' && savedPrefs.currentPage >= 1
            ? Math.floor(savedPrefs.currentPage)
            : 1;

        selectedPlatformsRef.current = finalRestoredPlatforms;
        setSelectedPlatforms(finalRestoredPlatforms);
        setViewMode(restoredViewMode);
        setSortMode(restoredSortMode);
        setAutoRefreshMin(restoredAutoRefresh);
        setQueryInput(restoredQuery);
        searchParamsRef.current = restoredSearchParams;
        setSearchParams(restoredSearchParams);
        if (countActiveSearchParams(restoredSearchParams) > 0) {
          setShowAdvancedFilters(true);
        }
        setSelectedKeywordIds(restoredKwIds);
        setMinBudgetText(restoredMinText);
        setMaxBudgetText(restoredMaxText);
        const restoredFilter = { min: restoredMinNum, max: restoredMaxNum };
        budgetFilterRef.current = restoredFilter;
        setBudgetFilter(restoredFilter);
        pinnedWithoutPriceRef.current = restoredPinned;
        includeWithoutPriceRef.current = restoredIncludeWithoutPrice;
        setIncludeWithoutPrice(restoredIncludeWithoutPrice);
        setActiveMapRegion(restoredMapRegion);
        setCurrentPage(restoredPage);
        setPriceBounds(null);

        const cleanRestoredQ = restoredQuery.trim();
        const activeSelectedForBounds = enabledKwList.filter((k) => restoredKwIds.includes(k.id));
        const activeKwsForBounds = cleanRestoredQ
          ? []
          : activeSelectedForBounds.map((k) => k.word);
        lastBoundsSigRef.current = JSON.stringify({
          q: cleanRestoredQ,
          kws: activeKwsForBounds,
          platforms: [...finalRestoredPlatforms].sort(),
          params: restoredSearchParams,
        });

        setWorkspaceLoaded(true);
        lastSyncedCriteriaRef.current = buildCriteriaSignature(wsKeywords);

        // Load portal cookie flags cleanly
        fetch('/api/platforms/status', {
          headers: { Authorization: `Bearer ${authToken}` },
        })
          .then((r) => r.json())
          .then((st) => {
            if (!cancelled && st?.ok && st.cookies) {
              setActiveCookies(st.cookies);
            }
          })
          .catch(() => {});

        if (finalRestoredPlatforms.length > 0) {
          runStreamSearch(
            cleanRestoredQ ? 'custom' : 'dictionary',
            cleanRestoredQ || undefined,
            wsKeywords,
            finalRestoredPlatforms,
            authToken,
            false,
            {
              keywordIds: restoredKwIds,
              sortOverride: restoredSortMode,
              minBudget: restoredMinNum,
              maxBudget: restoredMaxNum,
              includeWithoutPrice: restoredIncludeWithoutPrice,
              searchParamsOverride: restoredSearchParams,
              page: restoredPage,
            }
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setWorkspaceLoaded(true);
        }
      });

    return () => {
      cancelled = true;
      streamAbortRef.current?.abort();
    };
  }, [authToken, client?.id]);

  // Refresh keyword chip counts (and selected results) when active keywords change
  useEffect(() => {
    if (!workspaceLoaded || !authToken || screen !== 'workspace') return;
    const sig = buildCriteriaSignature(keywords);
    if (sig === lastSyncedCriteriaRef.current) return;

    const timer = window.setTimeout(() => {
      lastSyncedCriteriaRef.current = sig;
      const enabledIds = new Set(keywords.filter((k) => k.enabled).map((k) => k.id));
      const prunedKwIds = selectedKeywordIdsRef.current.filter((id) => enabledIds.has(id));
      if (prunedKwIds.length !== selectedKeywordIdsRef.current.length) {
        selectedKeywordIdsRef.current = prunedKwIds;
        setSelectedKeywordIds(prunedKwIds);
      }
      const enabledWords = keywords.filter((k) => k.enabled).map((k) => k.word);
      const curPlatform = selectedPlatformsRef.current.slice(0, 1);
      if (enabledWords.length > 0 && curPlatform.length > 0) {
        void fetchCatalogCounts(enabledWords, false, authTokenRef.current || undefined, curPlatform);
      } else {
        setServerKeywordTotals({});
      }
      if (enabledPlatforms.length > 0 && selectedKeywordIdsRef.current.length > 0) {
        setCurrentPage(1);
        runStreamSearch(queryInputRef.current.trim() ? 'custom' : 'dictionary', queryInputRef.current);
      }
    }, 380);

    return () => window.clearTimeout(timer);
  }, [workspaceLoaded, authToken, screen, keywords, enabledPlatforms.length, fetchCatalogCounts, runStreamSearch]);

  // Periodic background auto-refresh while inside workspace
  useEffect(() => {
    if (screen !== 'workspace' || !authToken || !workspaceLoaded || autoRefreshMin <= 0 || enabledPlatforms.length === 0) return;
    const intervalMs = autoRefreshMin * 60 * 1000;
    const timer = window.setInterval(() => {
      if (searchingRef.current) return;
      runStreamSearch(queryInput.trim() ? 'custom' : 'dictionary', queryInput);
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [screen, authToken, workspaceLoaded, autoRefreshMin, queryInput, runStreamSearch]);

  // Persist queue filters, budget bounds, unpriced toggle, platform selection, and view settings across page refreshes
  useEffect(() => {
    if (!workspaceLoaded || !authToken || !client?.id) return;
    writeQueuePrefs(client.id, {
      viewMode,
      sortMode,
      autoRefreshMin,
      queryInput,
      selectedKeywordIds,
      selectedPlatforms,
      minBudgetText,
      maxBudgetText,
      includeWithoutPrice,
      pinnedWithoutPrice: pinnedWithoutPriceRef.current,
      activeMapRegion,
      currentPage,
      searchParams,
    });
  }, [
    workspaceLoaded,
    authToken,
    client?.id,
    viewMode,
    sortMode,
    autoRefreshMin,
    queryInput,
    selectedKeywordIds,
    selectedPlatforms,
    minBudgetText,
    maxBudgetText,
    includeWithoutPrice,
    activeMapRegion,
    currentPage,
    searchParams,
  ]);

  const handleStopSearch = () => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
    setSearching(false);
    setProgress(null);
  };

  const handleLogout = () => {
    handleStopSearch();
    if (client?.id) {
      writeQueuePrefs(client.id, null);
    }
    writeStoredString(STORAGE_KEYS.authToken, null);
    writeStoredString(STORAGE_KEYS.ownerToken, null);
    writeStoredString(STORAGE_KEYS.screen, null);
    writeStoredString(STORAGE_KEYS.activeTab, null);
    setAuthToken(null);
    setClient(null);
    setOwnerToken(null);
    setSessionMember(null);
    setActiveMapRegion(null);
    setActiveTab('queue');
    setKeywords([]);
    setWorkflow({});
    setComments({});
    setTeam([]);
    setActiveUserId('usr-admin');
    setSeenTenderIds(new Set());
    setBaselineEstablished(false);
    setDisabledPlatforms([]);
    const defaultPlatforms = ALL_PLATFORM_IDS.slice(0, 1);
    setSelectedPlatforms(defaultPlatforms);
    selectedPlatformsRef.current = defaultPlatforms;
    setSelectedKeywordIds([]);
    budgetFilterRef.current = { min: null, max: null };
    setBudgetFilter({ min: null, max: null });
    setMinBudgetText('');
    setMaxBudgetText('');
    pinnedWithoutPriceRef.current = false;
    includeWithoutPriceRef.current = true;
    setIncludeWithoutPrice(true);
    setPriceBounds(null);
    lastBoundsSigRef.current = '';
    setQueryInput('');
    searchParamsRef.current = {};
    setSearchParams({});
    setShowAdvancedFilters(false);
    setPortalRequestUrls({});
    setPortalErrors({});
    setCookieInput('');
    setCookieSavedNotice(null);
    setShowHtmlPaste(false);
    setHtmlInput('');
    setHtmlImportError(null);
    setActiveCookies({});
    setSelectedTender(null);
    setCounterpartyPreset('');
    setTenders([]);
    setCatalogPageItems(null);
    setCatalogTotalCount(null);
    setCatalogSearchQuery('');
    setServerKeywordTotals({});
    setPlatformCounts({});
    if (queryDebounceRef.current) window.clearTimeout(queryDebounceRef.current);
    if (searchParamsDebounceRef.current) window.clearTimeout(searchParamsDebounceRef.current);
    if (budgetDebounceRef.current) window.clearTimeout(budgetDebounceRef.current);
    catalogAbortRef.current?.abort();
    setCurrentPage(1);
    setPlatformStats([]);
    setWorkspaceLoaded(false);
    setScreen('landing');
  };

  const handleUpdateWorkflow = async (ids: string[], patch: Partial<{ saved: boolean; hidden: boolean; stage: TenderStage }>) => {
    if (ids.length === 0 || !authToken) return;
    const now = new Date().toISOString();
    setWorkflow((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        const cur = next[id] || { saved: false, hidden: false, stage: 'none', updatedBy: activeUser.name, updatedAt: now };
        next[id] = { ...cur, ...patch, updatedBy: activeUser.name, updatedAt: now };
      }
      return next;
    });
    fetch('/api/workspace/workflow', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ tenderIds: ids, patch: { ...patch, updatedBy: activeUser.name } }),
    }).catch(() => {});
  };

  const handleAddComment = async (tenderId: string, text: string) => {
    if (!authToken) return;
    const comment = {
      id: `cmt-${Date.now()}`,
      tenderId,
      authorId: activeUser.id,
      authorName: activeUser.name,
      text,
      createdAt: new Date().toISOString(),
    };
    setComments((prev) => ({
      ...prev,
      [tenderId]: [comment, ...(prev[tenderId] || [])],
    }));
    await fetch('/api/workspace/comments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ tenderId, comment }),
    });
  };

  const handleEnrichTender = (tenderId: string, patch: Partial<TenderItem>) => {
    setTenders((prev) => prev.map((t) => (t.id === tenderId ? { ...t, ...patch } : t)));
    setCatalogPageItems((prev) => (prev ? prev.map((t) => (t.id === tenderId ? { ...t, ...patch } : t)) : null));
    setSelectedTender((prev) => (prev && prev.id === tenderId ? { ...prev, ...patch } : prev));
  };

  const keywordCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const kw of enabledKeywordsList) {
      const localCount = tenders.filter(
        (t) =>
          !workflow[t.id]?.hidden &&
          selectedPlatforms.includes(t.platformId) &&
          matchesPhrase(`${t.title} ${t.description} ${t.buyer} ${t.region} ${t.country || ''}`, kw.word)
      ).length;
      const serverCount = serverKeywordTotals[kw.word.trim().toLowerCase()];
      map[kw.id] = serverCount !== undefined ? serverCount : localCount;
    }
    return map;
  }, [enabledKeywordsList, tenders, workflow, selectedPlatforms, serverKeywordTotals]);

  const effectiveKeywordsList = useMemo(() => {
    if (selectedKeywordIds.length === 0) return [];
    return enabledKeywordsList.filter((k) => selectedKeywordIds.includes(k.id));
  }, [selectedKeywordIds, enabledKeywordsList]);

  const hasActiveCriteria = effectiveKeywordsList.length > 0;

  const localQueueWithoutBudget = useMemo(() => {
    return tenders.filter((t) => {
      const wf = workflow[t.id];
      if (activeTab === 'saved') return Boolean(wf?.saved) && !wf?.hidden;
      if (activeTab === 'hidden') return Boolean(wf?.hidden);
      if (wf?.hidden) return false;

      if (!enabledPlatforms.includes(t.platformId)) return false;
      if (!selectedPlatforms.includes(t.platformId)) return false;

      if (queryInput.trim()) {
        const hay = `${t.title} ${t.description} ${t.buyer} ${t.buyerUnp} ${t.externalId}`;
        if (!matchesPhrase(hay, queryInput)) return false;
      }

      if (countActiveSearchParams(searchParams) > 0) {
        if (!matchesClientSearchParams(t, searchParams)) return false;
      }

      if (activeTab === 'queue' && activeMapRegion) {
        if (detectTenderMapRegion(t) !== activeMapRegion) return false;
      }

      if (hasActiveCriteria && !queryInput.trim()) {
        const hay = `${t.title} ${t.description} ${t.buyer} ${t.region} ${t.country || ''}`;
        const matchesKw = effectiveKeywordsList.some((kw) => matchesPhrase(hay, kw.word));
        if (!matchesKw) return false;
      }

      return true;
    });
  }, [
    tenders,
    workflow,
    activeTab,
    activeMapRegion,
    enabledPlatforms,
    selectedPlatforms,
    queryInput,
    searchParams,
    effectiveKeywordsList,
    hasActiveCriteria,
  ]);

  const queueItems = useMemo(() => {
    const hasFilter =
      budgetFilter.min !== null || budgetFilter.max !== null || !includeWithoutPrice;
    const list = hasFilter
      ? localQueueWithoutBudget.filter((t) =>
          matchesBudgetBounds(t, budgetFilter.min, budgetFilter.max, includeWithoutPrice)
        )
      : [...localQueueWithoutBudget];

    list.sort((a, b) => {
      if (sortMode === 'deadline') {
        const da = a.deadlineAt ? new Date(a.deadlineAt).getTime() : Number.MAX_SAFE_INTEGER;
        const db = b.deadlineAt ? new Date(b.deadlineAt).getTime() : Number.MAX_SAFE_INTEGER;
        return da - db;
      }
      if (sortMode === 'date') {
        const pa = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
        const pb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
        return pb - pa;
      }
      if (sortMode === 'budget_desc') {
        return (b.budgetAmount || 0) - (a.budgetAmount || 0);
      }
      return (a.budgetAmount || Number.MAX_SAFE_INTEGER) - (b.budgetAmount || Number.MAX_SAFE_INTEGER);
    });

    return list;
  }, [localQueueWithoutBudget, budgetFilter, includeWithoutPrice, sortMode]);

  const activeHighlightKeywords = useMemo(() => {
    if (effectiveKeywordsList.length > 0) return effectiveKeywordsList.map((k) => k.word);
    return queryInput.trim() ? [queryInput.trim()] : [];
  }, [effectiveKeywordsList, queryInput]);

  const effectiveCatalogPlatforms = useMemo(() => {
    const firstValid = selectedPlatforms.find((id) => enabledPlatforms.includes(id));
    if (firstValid) return [firstValid];
    return enabledPlatforms.slice(0, 1);
  }, [selectedPlatforms, enabledPlatforms]);

  const activeSinglePlatform: PlatformId | null =
    effectiveCatalogPlatforms.length === 1 ? effectiveCatalogPlatforms[0] : null;

  const isServerCatalogActive =
    activeTab === 'queue' && !activeMapRegion && effectiveCatalogPlatforms.length > 0;

  const resolvedPriceBounds = useMemo(() => {
    if (isServerCatalogActive) return priceBounds;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const item of localQueueWithoutBudget) {
      if (hasTenderPrice(item)) {
        const amt = item.budgetAmount!;
        if (amt < min) min = amt;
        if (amt > max) max = amt;
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    return { min: Math.floor(min), max: Math.ceil(max) };
  }, [isServerCatalogActive, priceBounds, localQueueWithoutBudget]);

  const pagedTotalCount = isServerCatalogActive
    ? catalogTotalCount ?? (activeSinglePlatform ? (platformCounts[activeSinglePlatform] ?? 0) : 0)
    : queueItems.length;

  const totalPages = Math.max(1, Math.ceil(pagedTotalCount / PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const visibleQueueItems = useMemo(() => {
    if (isServerCatalogActive && catalogPageItems) {
      return catalogPageItems.filter(
        (t) =>
          !workflow[t.id]?.hidden &&
          matchesBudgetBounds(t, budgetFilter.min, budgetFilter.max, includeWithoutPrice)
      );
    }
    const start = (safeCurrentPage - 1) * PAGE_SIZE;
    return queueItems.slice(start, start + PAGE_SIZE);
  }, [
    isServerCatalogActive,
    catalogPageItems,
    workflow,
    budgetFilter,
    includeWithoutPrice,
    queueItems,
    safeCurrentPage,
  ]);

  const mapTenders = useMemo(() => {
    const byId = new Map<string, TenderItem>();
    if (Array.isArray(catalogPageItems)) {
      for (const t of catalogPageItems) byId.set(t.id, t);
    }
    for (const t of tenders) {
      if (!byId.has(t.id)) byId.set(t.id, t);
    }
    return Array.from(byId.values()).filter((t) => !workflow[t.id]?.hidden);
  }, [catalogPageItems, tenders, workflow]);

  const scheduleServerBudgetSync = (
    nextMin: number | null,
    nextMax: number | null,
    nextIncludeWithoutPrice: boolean,
    immediate = false
  ) => {
    if (!isServerCatalogActive) return;
    if (budgetDebounceRef.current) {
      window.clearTimeout(budgetDebounceRef.current);
      budgetDebounceRef.current = null;
    }
    if (immediate) {
      void fetchCatalogForSelection(1, {
        customQuery: queryInputRef.current,
        minBudget: nextMin,
        maxBudget: nextMax,
        includeWithoutPrice: nextIncludeWithoutPrice,
      });
      return;
    }
    budgetDebounceRef.current = window.setTimeout(() => {
      void fetchCatalogForSelection(1, {
        customQuery: queryInputRef.current,
        minBudget: nextMin,
        maxBudget: nextMax,
        includeWithoutPrice: nextIncludeWithoutPrice,
      });
    }, 200);
  };

  const applyBudgetFilter = (
    nextMin: number | null,
    nextMax: number | null,
    nextMinText: string,
    nextMaxText: string,
    immediate = false
  ) => {
    const nextFilter = { min: nextMin, max: nextMax };
    const hasRange = nextMin !== null || nextMax !== null;
    const nextIncludeWithoutPrice = pinnedWithoutPriceRef.current
      ? includeWithoutPriceRef.current
      : !hasRange;

    setMinBudgetText(nextMinText);
    setMaxBudgetText(nextMaxText);
    setBudgetFilter(nextFilter);
    budgetFilterRef.current = nextFilter;
    setIncludeWithoutPrice(nextIncludeWithoutPrice);
    includeWithoutPriceRef.current = nextIncludeWithoutPrice;
    setCurrentPage(1);
    scheduleServerBudgetSync(nextMin, nextMax, nextIncludeWithoutPrice, immediate);
  };

  const handleBudgetSliderChange = (nextMin: number, nextMax: number) => {
    if (!resolvedPriceBounds) return;
    const clampedMin = Math.max(resolvedPriceBounds.min, Math.min(nextMin, nextMax));
    const clampedMax = Math.min(resolvedPriceBounds.max, Math.max(clampedMin, nextMax));
    const finalMin = clampedMin > resolvedPriceBounds.min ? clampedMin : null;
    const finalMax = clampedMax < resolvedPriceBounds.max ? clampedMax : null;
    applyBudgetFilter(
      finalMin,
      finalMax,
      finalMin !== null ? String(finalMin) : '',
      finalMax !== null ? String(finalMax) : ''
    );
  };

  const handleManualBudgetInput = (which: 'min' | 'max', rawValue: string) => {
    const nextMinText = which === 'min' ? rawValue : minBudgetText;
    const nextMaxText = which === 'max' ? rawValue : maxBudgetText;
    const parsedMin = parseBudgetInput(nextMinText);
    const parsedMax = parseBudgetInput(nextMaxText);
    applyBudgetFilter(parsedMin, parsedMax, nextMinText, nextMaxText);
  };

  const handleToggleIncludeWithoutPrice = () => {
    pinnedWithoutPriceRef.current = true;
    const nextInclude = !includeWithoutPriceRef.current;
    includeWithoutPriceRef.current = nextInclude;
    setIncludeWithoutPrice(nextInclude);
    setCurrentPage(1);
    scheduleServerBudgetSync(budgetFilterRef.current.min, budgetFilterRef.current.max, nextInclude, true);
  };

  const handleResetBudget = () => {
    pinnedWithoutPriceRef.current = false;
    applyBudgetFilter(null, null, '', '', true);
  };

  const handleQueryInputChange = (nextVal: string) => {
    setQueryInput(nextVal);
    queryInputRef.current = nextVal;
    let nextKwIds = selectedKeywordIdsRef.current;
    if (nextVal.trim() && nextKwIds.length > 0) {
      nextKwIds = [];
      selectedKeywordIdsRef.current = [];
      setSelectedKeywordIds([]);
    }
    setCurrentPage(1);
    if (queryDebounceRef.current) {
      window.clearTimeout(queryDebounceRef.current);
      queryDebounceRef.current = null;
    }
    queryDebounceRef.current = window.setTimeout(() => {
      void fetchCatalogForSelection(1, {
        customQuery: nextVal,
        keywordIds: nextKwIds,
      });
    }, 320);
  };

  const handleSearchParamChange = (
    key: keyof TenderSearchParams,
    value: string,
    immediate = false
  ) => {
    const nextParams: TenderSearchParams = { ...searchParamsRef.current, [key]: value };
    searchParamsRef.current = nextParams;
    setSearchParams(nextParams);
    setCurrentPage(1);

    if (searchParamsDebounceRef.current) {
      window.clearTimeout(searchParamsDebounceRef.current);
      searchParamsDebounceRef.current = null;
    }

    const cleaned = sanitizeClientSearchParams(nextParams);
    if (immediate) {
      void fetchCatalogForSelection(1, {
        searchParamsOverride: cleaned,
        customQuery: queryInputRef.current,
      });
      return;
    }

    searchParamsDebounceRef.current = window.setTimeout(() => {
      void fetchCatalogForSelection(1, {
        searchParamsOverride: sanitizeClientSearchParams(searchParamsRef.current),
        customQuery: queryInputRef.current,
      });
    }, 320);
  };

  const handleResetAllParameters = () => {
    if (queryDebounceRef.current) {
      window.clearTimeout(queryDebounceRef.current);
      queryDebounceRef.current = null;
    }
    if (searchParamsDebounceRef.current) {
      window.clearTimeout(searchParamsDebounceRef.current);
      searchParamsDebounceRef.current = null;
    }
    if (budgetDebounceRef.current) {
      window.clearTimeout(budgetDebounceRef.current);
      budgetDebounceRef.current = null;
    }
    queryInputRef.current = '';
    setQueryInput('');
    setCatalogSearchQuery('');
    selectedKeywordIdsRef.current = [];
    setSelectedKeywordIds([]);
    searchParamsRef.current = {};
    setSearchParams({});
    budgetFilterRef.current = { min: null, max: null };
    setBudgetFilter({ min: null, max: null });
    setMinBudgetText('');
    setMaxBudgetText('');
    pinnedWithoutPriceRef.current = false;
    includeWithoutPriceRef.current = true;
    setIncludeWithoutPrice(true);
    setActiveMapRegion(null);
    sortModeRef.current = 'date';
    setSortMode('date');
    setCurrentPage(1);

    void fetchCatalogForSelection(1, {
      customQuery: '',
      keywordIds: [],
      searchParamsOverride: {},
      sortOverride: 'date',
      minBudget: null,
      maxBudget: null,
      includeWithoutPrice: true,
      resetBudget: true,
    });
  };

  const handlePageChange = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, totalPages));
    setCheckedIds(new Set());
    if (isServerCatalogActive) {
      void fetchCatalogForSelection(clamped, { customQuery: queryInputRef.current });
    } else {
      setCurrentPage(clamped);
    }
  };

  const handleToggleDisabledPlatform = useCallback(
    (platformId: PlatformId) => {
      const isDisabled = disabledPlatforms.includes(platformId);
      if (!isDisabled && enabledPlatforms.length <= 1) return;
      const nextDisabled = isDisabled
        ? disabledPlatforms.filter((id) => id !== platformId)
        : [...disabledPlatforms, platformId];
      setDisabledPlatforms(nextDisabled);
      persistWorkspacePatch({ disabledPlatforms: nextDisabled });

      const nextEnabled = ALL_PLATFORM_IDS.filter((id) => !nextDisabled.includes(id));
      const curFirst = selectedPlatformsRef.current.find((id) => nextEnabled.includes(id));
      const finalSelected = curFirst ? [curFirst] : nextEnabled.slice(0, 1);

      selectedPlatformsRef.current = finalSelected;
      setSelectedPlatforms(finalSelected);
      setCurrentPage(1);
      setCatalogPageItems(null);
      setCatalogTotalCount(null);
      if (finalSelected.length > 0) {
        runStreamSearch(
          queryInput.trim() ? 'custom' : 'dictionary',
          queryInput || undefined,
          undefined,
          finalSelected,
          undefined,
          false,
          { page: 1 }
        );
      }
    },
    [disabledPlatforms, enabledPlatforms.length, persistWorkspacePatch, queryInput, runStreamSearch]
  );

  const handleSavePortalSessionCookie = async (platform: PortalPlatformId) => {
    if (!authToken || !cookieInput.trim()) return;
    setSavingCookie(true);
    setCookieSavedNotice(null);
    setHtmlImportError(null);
    try {
      const res = await fetch('/api/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          platform,
          cookie: cookieInput.trim(),
          userAgent: navigator.userAgent,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        cookies?: Partial<Record<PortalPlatformId, boolean>>;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (data.cookies) setActiveCookies(data.cookies);
      setCookieInput('');
      setCookieSavedNotice('Cookie сохранены — повторяем запрос...');
      runStreamSearch(
        queryInput.trim() ? 'custom' : 'dictionary',
        queryInput || undefined,
        undefined,
        selectedPlatformsRef.current,
        undefined,
        true,
        { page: 1 }
      );
    } catch (err) {
      setHtmlImportError(err instanceof Error ? err.message : 'Не удалось сохранить Cookie');
    } finally {
      setSavingCookie(false);
    }
  };

  const handleClearPortalSessionCookie = async (platform: PortalPlatformId) => {
    if (!authToken) return;
    try {
      const res = await fetch(`/api/session?platform=${encodeURIComponent(platform)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        cookies?: Partial<Record<PortalPlatformId, boolean>>;
      };
      if (res.ok && data.ok) {
        if (data.cookies) setActiveCookies(data.cookies);
        setCookieSavedNotice('Cookie сброшены.');
      }
    } catch {
      // ignore
    }
  };

  const handleImportPortalListHtml = async (platform: PortalPlatformId, rawHtml: string) => {
    if (!authToken || !rawHtml.trim()) return;
    setImportingHtml(true);
    setHtmlImportError(null);
    try {
      const res = await fetch('/api/tenders/parse-html', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          platform,
          html: rawHtml,
          requestUrl: portalRequestUrls[platform] || PLATFORMS_BY_ID[platform].defaultUrl,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        items?: TenderItem[];
        totalCount?: number;
        requestUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !Array.isArray(data.items)) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const resolvedHtmlTotal = typeof data.totalCount === 'number' ? data.totalCount : data.items.length;
      setCatalogPageItems(data.items);
      setCatalogTotalCount(resolvedHtmlTotal);
      setPlatformCounts((prev) => ({ ...prev, [platform]: resolvedHtmlTotal }));
      if (data.requestUrl) {
        setPortalRequestUrls((prev) => ({ ...prev, [platform]: data.requestUrl! }));
      }
      setPortalErrors((prev) => {
        const next = { ...prev };
        delete next[platform];
        return next;
      });
      setTenders((prev) => {
        const map = new Map<string, TenderItem>();
        for (const item of data.items!) map.set(item.id, item);
        for (const old of prev) if (!map.has(old.id)) map.set(old.id, old);
        return Array.from(map.values());
      });
      setShowHtmlPaste(false);
      setHtmlInput('');
    } catch (err) {
      setHtmlImportError(err instanceof Error ? err.message : 'Не удалось разобрать HTML страницы');
    } finally {
      setImportingHtml(false);
    }
  };

  const handleSwitchPlatformTab = (nextPlatform: PlatformId) => {
    const singleNext: PlatformId[] = [nextPlatform];
    setSelectedTender(null);
    setHtmlImportError(null);
    setCookieSavedNotice(null);
    setShowHtmlPaste(false);
    selectedPlatformsRef.current = singleNext;
    setSelectedPlatforms(singleNext);
    setCurrentPage(1);
    const knownCount = platformCounts[nextPlatform];
    setCatalogTotalCount(typeof knownCount === 'number' ? knownCount : null);
    runStreamSearch(
      queryInputRef.current.trim() ? 'custom' : 'dictionary',
      queryInputRef.current || undefined,
      undefined,
      singleNext,
      undefined,
      false,
      { page: 1 }
    );
  };

  const handleEnableAllPlatforms = useCallback(() => {
    setDisabledPlatforms([]);
    const curFirst = selectedPlatformsRef.current.find((id) => ALL_PLATFORM_IDS.includes(id));
    const singleSelected = curFirst ? [curFirst] : ALL_PLATFORM_IDS.slice(0, 1);
    selectedPlatformsRef.current = singleSelected;
    setSelectedPlatforms(singleSelected);
    setCurrentPage(1);
    setCatalogPageItems(null);
    setCatalogTotalCount(null);
    persistWorkspacePatch({ disabledPlatforms: [] });
    if (singleSelected.length > 0) {
      runStreamSearch(
        queryInput.trim() ? 'custom' : 'dictionary',
        queryInput || undefined,
        undefined,
        singleSelected,
        undefined,
        false,
        { page: 1 }
      );
    }
  }, [persistWorkspacePatch, queryInput, runStreamSearch]);

  const digestNewTenders = useMemo(() => {
    if (!baselineEstablished) return [];
    return tenders.filter((t) => !seenTenderIds.has(t.id) && !workflow[t.id]?.hidden);
  }, [tenders, baselineEstablished, seenTenderIds, workflow]);

  const sidebarCounts = useMemo(() => {
    let saved = 0;
    let hidden = 0;
    let queue = 0;
    for (const t of tenders) {
      const wf = workflow[t.id];
      if (wf?.hidden) hidden++;
      else {
        queue++;
        if (wf?.saved) saved++;
      }
    }

    return { queue, saved, hidden, digestNew: digestNewTenders.length };
  }, [tenders, workflow, digestNewTenders]);

  const handleExportExcel = () => {
    const exportList = isServerCatalogActive ? visibleQueueItems : queueItems;
    if (exportList.length === 0) return;
    const rows = exportList.map((t) => ({
      Площадка: t.platformName,
      Номер: t.externalId,
      Наименование: t.title,
      'Цена за ед.': t.butbMeta?.unitPrice ?? '',
      Количество: t.butbMeta?.quantity != null ? `${t.butbMeta.quantity} ${t.butbMeta.qntUnits || ''}`.trim() : '',
      'Сумма (с НДС)': t.budgetAmount ?? '',
      Валюта: t.budgetCurrency || 'BYN',
      'ТН ВЭД': t.butbMeta?.tnvedCode || '',
      'Страна происхождения': t.country || '',
      Поставщик: t.buyer,
      'Действует до': t.deadlineAt ? new Date(t.deadlineAt).toLocaleDateString('ru-RU') : '—',
      Этап: workflow[t.id]?.stage || 'none',
      Ссылка: t.url,
    }));
    const sheet = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Каталог БУТБ');
    XLSX.writeFile(wb, `tender-one-butb-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const pageTitleMap: Record<ActiveTab, string> = {
    queue: 'Список закупок',
    saved: 'Сохранённые закупки команды',
    hidden: 'Скрытые закупки',
    map: 'Интерактивная карта закупок',
    filters: 'Словарь ключевых слов',
    counterparty: 'Проверка контрагента (ЕГР / МНС)',
    analytics: 'Аналитика площадок и лотов',
    team: 'Команда и сотрудники',
    connectors: 'Площадки и парсеры',
    billing: 'Подписка и чеки оплаты',
  };

  if (restoringSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFD] text-slate-600 text-sm">
        <div className="flex items-center gap-3 bg-white border border-slate-200 rounded-2xl px-5 py-3.5 shadow-sm">
          <span className="w-4 h-4 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
          Восстановление сессии...
        </div>
      </div>
    );
  }

  if (screen === 'landing') {
    return (
      <>
        <LandingPage
          currentClient={client}
          onGoAuth={(mode, planId) => {
            setAuthMode(mode);
            if (planId) setPreselectedPlan(planId);
            setScreen('auth');
          }}
          onEnterWorkspace={() => setScreen('workspace')}
          onOpenReportIssue={() => setIssueModalOpen(true)}
        />
        <ReportIssueModal
          open={issueModalOpen}
          onClose={() => setIssueModalOpen(false)}
          defaultSection="Главная страница"
          client={client}
          authToken={authToken}
        />
      </>
    );
  }

  if (screen === 'owner') {
    return (
      <OwnerDashboard
        ownerToken={ownerToken}
        onSetOwnerToken={setOwnerToken}
        onOpenWorkspace={() => handleOpenAdminWorkspace('queue')}
        onBackLanding={() => {
          if (isOwnerRoute()) {
            window.history.replaceState(null, '', '/');
          }
          setScreen('landing');
        }}
      />
    );
  }

  if (screen === 'auth' || !authToken || !client) {
    return (
      <>
        <AuthPage
          initialMode={authMode}
          initialPlanId={preselectedPlan}
          onBackLanding={() => setScreen('landing')}
          onOpenReportIssue={() => setIssueModalOpen(true)}
          onAuthenticated={(token, authedClient, maybeOwnerToken, maybeStaff) => {
            setOwnerToken(maybeOwnerToken || null);
            setSessionMember(maybeStaff || null);
            setActiveMapRegion(null);
            setKeywords([]);
            setWorkflow({});
            setComments({});
            setTeam([
              {
                id: maybeStaff?.id || 'usr-admin',
                name: maybeStaff?.name || authedClient.companyName,
                role: maybeStaff?.role || 'admin',
                position: maybeStaff
                  ? maybeStaff.role === 'admin'
                    ? 'Администратор'
                    : 'Сотрудник'
                  : 'Руководитель аккаунта',
                email: maybeStaff ? '' : authedClient.email,
              },
            ]);
            setTenders([]);
            setCatalogPageItems(null);
            setCatalogTotalCount(null);
            setCatalogSearchQuery('');
            setServerKeywordTotals({});
            setSelectedKeywordIds([]);
            budgetFilterRef.current = { min: null, max: null };
            setBudgetFilter({ min: null, max: null });
            setMinBudgetText('');
            setMaxBudgetText('');
            pinnedWithoutPriceRef.current = false;
            includeWithoutPriceRef.current = true;
            setIncludeWithoutPrice(true);
            setPriceBounds(null);
            lastBoundsSigRef.current = '';
            setCurrentPage(1);
            setAuthToken(token);
            setClient(authedClient);
            setActiveUserId(maybeStaff ? maybeStaff.id : 'usr-admin');
            setActiveTab('queue');
            setScreen('workspace');
          }}
        />
        <ReportIssueModal
          open={issueModalOpen}
          onClose={() => setIssueModalOpen(false)}
          defaultSection="Вход и регистрация"
          client={client}
          authToken={authToken}
        />
      </>
    );
  }

  const failedPlatforms = platformStats.filter((p) => p.status === 'error');
  const isListView = activeTab === 'queue' || activeTab === 'saved' || activeTab === 'hidden';
  const activeMapRegionMeta = activeMapRegion
    ? MAP_REGIONS.find((r) => r.id === activeMapRegion) || null
    : null;

  return (
    <div className="min-h-screen flex bg-[#F8FAFD] text-slate-900">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'billing' && !canViewBilling) return;
          setActiveTab(tab);
          setCheckedIds(new Set());
        }}
        counts={sidebarCounts}
        team={team}
        activeUser={activeUser}
        lockedStaffSession={Boolean(sessionMember)}
        client={client}
        onSwitchUser={(id) => {
          if (sessionMember) return;
          setActiveUserId(id);
          persistWorkspacePatch({ activeUserId: id });
        }}
        onGoLanding={() => setScreen('landing')}
        onOpenReportIssue={() => setIssueModalOpen(true)}
        isServiceAdmin={Boolean(ownerToken)}
        onOpenOwnerAnalytics={() => setScreen('owner')}
        onLogout={handleLogout}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white/85 backdrop-blur-md border-b border-slate-200/90 px-4 sm:px-6 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Открыть меню"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-semibold text-slate-900 truncate whitespace-nowrap">
                {pageTitleMap[activeTab]}
              </h1>
              <div className="text-[11px] text-slate-500 truncate hidden sm:block">
                {client.companyName} ·{' '}
                {PLATFORMS_REGISTRY.length > 0
                  ? `Площадок в работе: ${enabledPlatforms.length} из ${PLATFORMS_REGISTRY.length}`
                  : 'Площадки не подключены'}
                {ownerToken ? ' · Режим администратора' : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {ownerToken && (
              <button
                type="button"
                onClick={() => setScreen('owner')}
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-full transition-colors whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Аналитика владельца
              </button>
            )}
            <button
              type="button"
              onClick={() => setIssueModalOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-full transition-colors whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Сообщить о проблеме
            </button>
            {isListView ? (
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={pagedTotalCount === 0}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 shadow-[0_1px_2px_rgba(37,99,235,0.2)]"
              >
                <Download className="w-3.5 h-3.5" />
                Выгрузить в Excel
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('queue')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 shadow-[0_1px_2px_rgba(37,99,235,0.2)]"
              >
                К списку закупок
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1360px] w-full mx-auto">
          {isListView && (
            <div className="space-y-4">
              {activeTab === 'queue' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-white border border-slate-200/90 rounded-2xl px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500">
                      <span>{isServerCatalogActive ? 'Позиций (всего)' : 'Закупок в ленте'}</span>
                      {loadingPage && isServerCatalogActive && (
                        <span className="text-[10px] text-blue-600 animate-pulse">обновление...</span>
                      )}
                    </div>
                    <div
                      className={`mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 transition-opacity ${
                        loadingPage && isServerCatalogActive ? 'opacity-60' : 'opacity-100'
                      }`}
                    >
                      {pagedTotalCount.toLocaleString('ru-RU')}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200/90 rounded-2xl px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                    <div className="text-[11px] font-medium text-slate-500">Сохранённых командой</div>
                    <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                      {sidebarCounts.saved}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200/90 rounded-2xl px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500">Активных площадок</div>
                      <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                        {PLATFORMS_REGISTRY.length === 0
                          ? '0'
                          : `${enabledPlatforms.length} / ${PLATFORMS_REGISTRY.length}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('connectors')}
                      className="text-[11px] font-medium text-blue-600 hover:underline whitespace-nowrap"
                    >
                      {PLATFORMS_REGISTRY.length === 0 ? 'Подробнее' : 'Настроить'}
                    </button>
                  </div>
                </div>
              )}

              {activeTab === 'queue' && (
                <div className="bg-white border border-slate-200/90 rounded-2xl p-4 space-y-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  {enabledPlatforms.length > 0 && (
                    <div
                      role="tablist"
                      aria-label="Площадки мониторинга"
                      className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/80"
                    >
                      {PLATFORMS_REGISTRY.filter((p) => enabledPlatforms.includes(p.id)).map((p) => {
                        const isOnlyThis = activeSinglePlatform === p.id;
                        const hasErr = Boolean(portalErrors[p.id]);
                        const tabCount = isOnlyThis
                          ? (catalogTotalCount ?? platformCounts[p.id])
                          : platformCounts[p.id];
                        return (
                          <button
                            key={p.id}
                            type="button"
                            role="tab"
                            aria-selected={isOnlyThis}
                            onClick={() => handleSwitchPlatformTab(p.id)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all whitespace-nowrap ${
                              isOnlyThis
                                ? 'bg-white text-blue-700 shadow-sm ring-1 ring-blue-200/80'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <span>{p.shortName}</span>
                            {typeof tabCount === 'number' && (
                              <span
                                className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded-md leading-none ${
                                  isOnlyThis
                                    ? 'bg-blue-50 text-blue-700'
                                    : 'bg-slate-200/70 text-slate-600'
                                }`}
                              >
                                {tabCount.toLocaleString('ru-RU')}
                              </span>
                            )}
                            {hasErr && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-amber-500"
                                title={portalErrors[p.id]?.error}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (enabledPlatforms.length === 0) {
                        setSearchError('Площадки временно отключены — список закупок будет пуст до их подключения.');
                        return;
                      }
                      if (queryDebounceRef.current) {
                        window.clearTimeout(queryDebounceRef.current);
                        queryDebounceRef.current = null;
                      }
                      let nextKwIds = selectedKeywordIdsRef.current;
                      if (queryInputRef.current.trim() && nextKwIds.length > 0) {
                        nextKwIds = [];
                        selectedKeywordIdsRef.current = [];
                        setSelectedKeywordIds([]);
                      }
                      setCurrentPage(1);
                      void fetchCatalogForSelection(1, {
                        customQuery: queryInputRef.current,
                        keywordIds: nextKwIds,
                      });
                    }}
                    className="flex flex-col lg:flex-row gap-2.5"
                  >
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={queryInput}
                        onChange={(e) => handleQueryInputChange(e.target.value)}
                        placeholder={
                          activeSinglePlatform
                            ? PLATFORMS_BY_ID[activeSinglePlatform].searchPlaceholder
                            : 'Поиск по закупкам выбранной площадки...'
                        }
                        className="w-full pl-10 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowAdvancedFilters((v) => !v)}
                        aria-expanded={showAdvancedFilters}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                          showAdvancedFilters || countActiveSearchParams(searchParams) > 0
                            ? 'bg-blue-50 border-blue-300 text-blue-800'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Фильтры
                        {countActiveSearchParams(searchParams) > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-blue-600 text-white rounded-full leading-none">
                            {countActiveSearchParams(searchParams)}
                          </span>
                        )}
                      </button>
                    </div>
                  </form>

                  {showAdvancedFilters && (
                    <div className="p-3.5 rounded-xl bg-slate-50/90 border border-slate-200/90 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800">
                          Фильтр по параметрам
                          {activeSinglePlatform ? ` · ${PLATFORMS_BY_ID[activeSinglePlatform].name}` : ''}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleResetAllParameters}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Очистить параметры
                          </button>
                        </div>
                      </div>

                      {activeSinglePlatform === 'ppt_butb' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Номер заявки</span>
                            <input
                              type="text"
                              value={searchParams.num || ''}
                              onChange={(e) => handleSearchParamChange('num', e.target.value)}
                              placeholder="Напр. 256674"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Код ТН ВЭД</span>
                            <input
                              type="text"
                              value={searchParams.tnved || ''}
                              onChange={(e) => handleSearchParamChange('tnved', e.target.value)}
                              placeholder="Напр. 0401 или 8471300000"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Производитель</span>
                            <input
                              type="text"
                              value={searchParams.fabricator || ''}
                              onChange={(e) => handleSearchParamChange('fabricator', e.target.value)}
                              placeholder="Наименование завода"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Описание / бренд</span>
                            <input
                              type="text"
                              value={searchParams.description || ''}
                              onChange={(e) => handleSearchParamChange('description', e.target.value)}
                              placeholder="Модель, марка, сорт"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Страна происхождения</span>
                            <input
                              type="text"
                              value={searchParams.country || ''}
                              onChange={(e) => handleSearchParamChange('country', e.target.value)}
                              placeholder="Беларусь, Китай..."
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Валюта</span>
                            <select
                              value={searchParams.currency || ''}
                              onChange={(e) => handleSearchParamChange('currency', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            >
                              <option value="">Любая</option>
                              <option value="BYN">BYN</option>
                              <option value="RUB">RUB</option>
                              <option value="USD">USD</option>
                              <option value="EUR">EUR</option>
                            </select>
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Статус производителя</span>
                            <select
                              value={searchParams.isProducer || ''}
                              onChange={(e) => handleSearchParamChange('isProducer', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            >
                              <option value="">Все продавцы</option>
                              <option value="true">Только производитель</option>
                              <option value="false">Поставщик / дилер</option>
                            </select>
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Статус заявки</span>
                            <select
                              value={searchParams.statusOffer || ''}
                              onChange={(e) => handleSearchParamChange('statusOffer', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            >
                              <option value="">Все</option>
                              <option value="open">Действует</option>
                              <option value="close">Завершена</option>
                            </select>
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Размещена с</span>
                            <input
                              type="date"
                              value={searchParams.created_from || ''}
                              onChange={(e) => handleSearchParamChange('created_from', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Размещена по</span>
                            <input
                              type="date"
                              value={searchParams.created_to || ''}
                              onChange={(e) => handleSearchParamChange('created_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Срок действия с</span>
                            <input
                              type="date"
                              value={searchParams.request_end_from || ''}
                              onChange={(e) => handleSearchParamChange('request_end_from', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Срок действия по</span>
                            <input
                              type="date"
                              value={searchParams.request_end_to || ''}
                              onChange={(e) => handleSearchParamChange('request_end_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                        </div>
                      ) : activeSinglePlatform === 'goszakupki' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Номер процедуры</span>
                            <input
                              type="text"
                              value={searchParams.num || ''}
                              onChange={(e) => handleSearchParamChange('num', e.target.value)}
                              placeholder="Напр. auc000..."
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Номер в ГИАС</span>
                            <input
                              type="text"
                              value={searchParams.iceGiasNum || ''}
                              onChange={(e) => handleSearchParamChange('iceGiasNum', e.target.value)}
                              placeholder="Номер ГИАС"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">УНП заказчика</span>
                            <input
                              type="text"
                              value={searchParams.unp || ''}
                              onChange={(e) => handleSearchParamChange('unp', e.target.value)}
                              placeholder="9 цифр УНП"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Наименование заказчика</span>
                            <input
                              type="text"
                              value={searchParams.customer_text || ''}
                              onChange={(e) => handleSearchParamChange('customer_text', e.target.value)}
                              placeholder="Организация"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Дата размещения с</span>
                            <input
                              type="date"
                              value={searchParams.created_from || ''}
                              onChange={(e) => handleSearchParamChange('created_from', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Подача предложений по</span>
                            <input
                              type="date"
                              value={searchParams.request_end_to || ''}
                              onChange={(e) => handleSearchParamChange('request_end_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                        </div>
                      ) : activeSinglePlatform === 'icetrade' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Номер процедуры</span>
                            <input
                              type="text"
                              value={searchParams.num || ''}
                              onChange={(e) => handleSearchParamChange('num', e.target.value)}
                              placeholder="auc..."
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Заказчик / компания</span>
                            <input
                              type="text"
                              value={searchParams.customer_text || ''}
                              onChange={(e) => handleSearchParamChange('customer_text', e.target.value)}
                              placeholder="Название компании"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Код ОКРБ</span>
                            <input
                              type="text"
                              value={searchParams.okrb || ''}
                              onChange={(e) => handleSearchParamChange('okrb', e.target.value)}
                              placeholder="Напр. 10.51.11"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Окончание подачи с</span>
                            <input
                              type="date"
                              value={searchParams.request_end_from || ''}
                              onChange={(e) => handleSearchParamChange('request_end_from', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Окончание подачи по</span>
                            <input
                              type="date"
                              value={searchParams.request_end_to || ''}
                              onChange={(e) => handleSearchParamChange('request_end_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Размещена с</span>
                            <input
                              type="date"
                              value={searchParams.created_from || ''}
                              onChange={(e) => handleSearchParamChange('created_from', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Размещена по</span>
                            <input
                              type="date"
                              value={searchParams.created_to || ''}
                              onChange={(e) => handleSearchParamChange('created_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                        </div>
                      ) : activeSinglePlatform === 'gias' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Номер закупки</span>
                            <input
                              type="text"
                              value={searchParams.num || ''}
                              onChange={(e) => handleSearchParamChange('num', e.target.value)}
                              placeholder="Номер ГИАС"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">УНП заказчика</span>
                            <input
                              type="text"
                              value={searchParams.unp || ''}
                              onChange={(e) => handleSearchParamChange('unp', e.target.value)}
                              placeholder="9 цифр УНП"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Заказчик</span>
                            <input
                              type="text"
                              value={searchParams.customer_text || ''}
                              onChange={(e) => handleSearchParamChange('customer_text', e.target.value)}
                              placeholder="Наименование"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Размещена с</span>
                            <input
                              type="date"
                              value={searchParams.created_from || ''}
                              onChange={(e) => handleSearchParamChange('created_from', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Размещена по</span>
                            <input
                              type="date"
                              value={searchParams.created_to || ''}
                              onChange={(e) => handleSearchParamChange('created_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Срок подачи по</span>
                            <input
                              type="date"
                              value={searchParams.request_end_to || ''}
                              onChange={(e) => handleSearchParamChange('request_end_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                        </div>
                      ) : activeSinglePlatform === 'ahstep' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Номер процедуры</span>
                            <input
                              type="text"
                              value={searchParams.num || ''}
                              onChange={(e) => handleSearchParamChange('num', e.target.value)}
                              placeholder="Номер тендера"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Организатор / предприятие</span>
                            <input
                              type="text"
                              value={searchParams.customer_text || ''}
                              onChange={(e) => handleSearchParamChange('customer_text', e.target.value)}
                              placeholder="Подразделение"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Период окончания с</span>
                            <input
                              type="date"
                              value={searchParams.request_end_from || ''}
                              onChange={(e) => handleSearchParamChange('request_end_from', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Период окончания по</span>
                            <input
                              type="date"
                              value={searchParams.request_end_to || ''}
                              onChange={(e) => handleSearchParamChange('request_end_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Номер процедуры</span>
                            <input
                              type="text"
                              value={searchParams.num || ''}
                              onChange={(e) => handleSearchParamChange('num', e.target.value)}
                              placeholder="Номер закупки / заявки"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Заказчик / продавец</span>
                            <input
                              type="text"
                              value={searchParams.customer_text || ''}
                              onChange={(e) => handleSearchParamChange('customer_text', e.target.value)}
                              placeholder="Название организации"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">УНП заказчика</span>
                            <input
                              type="text"
                              value={searchParams.unp || ''}
                              onChange={(e) => handleSearchParamChange('unp', e.target.value)}
                              placeholder="УНП / ИНН"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">ОКРБ / ТН ВЭД</span>
                            <input
                              type="text"
                              value={searchParams.okrb || ''}
                              onChange={(e) => handleSearchParamChange('okrb', e.target.value)}
                              placeholder="Код классификатора"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Размещена с</span>
                            <input
                              type="date"
                              value={searchParams.created_from || ''}
                              onChange={(e) => handleSearchParamChange('created_from', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-slate-600">Подача до</span>
                            <input
                              type="date"
                              value={searchParams.request_end_to || ''}
                              onChange={(e) => handleSearchParamChange('request_end_to', e.target.value, true)}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {activeSinglePlatform &&
                    activeSinglePlatform !== 'ppt_butb' &&
                    portalErrors[activeSinglePlatform] && (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-semibold text-amber-900">
                              {portalErrors[activeSinglePlatform]?.error}
                            </div>
                            {portalErrors[activeSinglePlatform]?.details && (
                              <div className="text-amber-800/90 leading-relaxed">
                                {portalErrors[activeSinglePlatform]?.details}
                              </div>
                            )}
                          </div>
                          {activeCookies[activeSinglePlatform] && (
                            <button
                              type="button"
                              onClick={() => handleClearPortalSessionCookie(activeSinglePlatform)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              Сбросить Cookie
                            </button>
                          )}
                        </div>

                        {PORTAL_RECOVERY_CODES.has(portalErrors[activeSinglePlatform]?.code || '') && (
                          <div className="space-y-2.5 pt-2 border-t border-amber-200/80">
                            <div className="flex flex-col sm:flex-row gap-2">
                              <div className="relative flex-1">
                                <Cookie className="w-3.5 h-3.5 text-amber-700 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <input
                                  type="text"
                                  value={cookieInput}
                                  onChange={(e) => setCookieInput(e.target.value)}
                                  placeholder="Вставьте Cookie из браузера (например, PHPSESSID=...)"
                                  className="w-full pl-8 pr-3 py-1.5 text-xs font-mono bg-white border border-amber-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                                />
                              </div>
                              <button
                                type="button"
                                disabled={savingCookie || !cookieInput.trim()}
                                onClick={() => handleSavePortalSessionCookie(activeSinglePlatform)}
                                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                              >
                                {savingCookie ? 'Сохранение...' : 'Сохранить Cookie и повторить'}
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-amber-200 rounded-lg hover:bg-amber-100/60 cursor-pointer">
                                <FileUp className="w-3.5 h-3.5 text-blue-600" />
                                {importingHtml ? 'Разбор HTML...' : 'Загрузить .html страницу'}
                                <input
                                  type="file"
                                  accept=".html,.htm"
                                  disabled={importingHtml}
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    const txt = await file.text();
                                    await handleImportPortalListHtml(activeSinglePlatform, txt);
                                  }}
                                  className="hidden"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => setShowHtmlPaste((v) => !v)}
                                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-amber-200 rounded-lg hover:bg-amber-100/60"
                              >
                                {showHtmlPaste ? 'Скрыть вставку HTML' : 'Вставить HTML-код вручную'}
                              </button>
                            </div>

                            {showHtmlPaste && (
                              <div className="space-y-2">
                                <textarea
                                  rows={4}
                                  value={htmlInput}
                                  onChange={(e) => setHtmlInput(e.target.value)}
                                  placeholder="Вставьте полный HTML-код открытой страницы со списком закупок..."
                                  className="w-full p-2.5 text-xs font-mono bg-white border border-amber-200 rounded-lg"
                                />
                                <button
                                  type="button"
                                  disabled={importingHtml || !htmlInput.trim()}
                                  onClick={() => handleImportPortalListHtml(activeSinglePlatform, htmlInput)}
                                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                                >
                                  {importingHtml ? 'Разбор...' : 'Разобрать HTML и сохранить в SQLite'}
                                </button>
                              </div>
                            )}

                            {cookieSavedNotice && (
                              <div className="text-xs font-medium text-emerald-700">{cookieSavedNotice}</div>
                            )}
                            {htmlImportError && (
                              <div className="text-xs font-medium text-rose-700">{htmlImportError}</div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                  {progress && (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800">
                          Очередь запросов: {progress.platformName} · «{progress.keyword}»
                        </span>
                        <span className="font-mono tabular-nums text-slate-600">
                          {progress.current} / {progress.total} ({progress.percent}%) · Найдено: {progress.foundSoFar}
                        </span>
                      </div>
                      <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-600 transition-all duration-200"
                          style={{ width: `${progress.percent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {(enabledKeywordsList.length > 0 || activeMapRegionMeta) && (
                    <div className="space-y-2.5 pt-2.5 border-t border-slate-100">
                      {enabledKeywordsList.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-medium text-slate-500 mr-1 whitespace-nowrap">
                            Слова-фильтры:
                          </span>
                          {enabledKeywordsList.map((kw) => {
                            const isSelected = selectedKeywordIds.includes(kw.id);
                            return (
                              <button
                                key={kw.id}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => {
                                  const nextKwIds = selectedKeywordIds.includes(kw.id)
                                    ? selectedKeywordIds.filter((id) => id !== kw.id)
                                    : [...selectedKeywordIds, kw.id];

                                  if (queryDebounceRef.current) {
                                    window.clearTimeout(queryDebounceRef.current);
                                    queryDebounceRef.current = null;
                                  }
                                  queryInputRef.current = '';
                                  setQueryInput('');
                                  selectedKeywordIdsRef.current = nextKwIds;
                                  setSelectedKeywordIds(nextKwIds);
                                  setCurrentPage(1);
                                  void fetchCatalogForSelection(1, {
                                    keywordIds: nextKwIds,
                                    customQuery: '',
                                  });
                                }}
                                className={`px-3 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                                  isSelected
                                    ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                {kw.word}
                                <span
                                  className={`ml-1.5 font-mono tabular-nums ${
                                    isSelected ? 'text-blue-100' : 'text-blue-700'
                                  }`}
                                >
                                  {(keywordCounts[kw.id] || 0).toLocaleString('ru-RU')}
                                </span>
                              </button>
                            );
                          })}
                          {selectedKeywordIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                selectedKeywordIdsRef.current = [];
                                setSelectedKeywordIds([]);
                                setCurrentPage(1);
                                void fetchCatalogForSelection(1, {
                                  keywordIds: [],
                                  customQuery: queryInputRef.current,
                                });
                              }}
                              className="ml-1 text-[11px] text-slate-500 hover:text-slate-800 underline whitespace-nowrap"
                            >
                              Снять выбор
                            </button>
                          )}
                        </div>
                      )}

                      {activeMapRegionMeta && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setActiveMapRegion(null)}
                            className={`px-3 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                              activeMapRegionMeta.market === 'BY'
                                ? 'bg-teal-50 border-teal-300 text-teal-900'
                                : 'bg-violet-50 border-violet-300 text-violet-900'
                            }`}
                          >
                            Регион: {activeMapRegionMeta.shortName} ×
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    {(() => {
                      const displayMin = budgetFilter.min ?? resolvedPriceBounds?.min ?? null;
                      const displayMax = budgetFilter.max ?? resolvedPriceBounds?.max ?? null;
                      const rangeBadgeText =
                        displayMin !== null && displayMax !== null
                          ? `${displayMin.toLocaleString('ru-RU')} — ${displayMax.toLocaleString('ru-RU')} BYN`
                          : displayMin !== null
                            ? `от ${displayMin.toLocaleString('ru-RU')} BYN`
                            : displayMax !== null
                              ? `до ${displayMax.toLocaleString('ru-RU')} BYN`
                              : loadingPriceBounds
                                ? 'определение границ...'
                                : 'все суммы';

                      const hasBudgetBounds =
                        budgetFilter.min !== null || budgetFilter.max !== null;

                      return (
                        <div className="bg-slate-50/75 border border-slate-200/80 rounded-xl px-3 py-2.5">
                          <div className="grid grid-cols-1 lg:grid-cols-[auto_minmax(150px,1fr)_auto] items-center gap-2.5 lg:gap-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap mr-0.5">
                                Бюджет (BYN):
                              </span>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                inputMode="decimal"
                                value={minBudgetText}
                                onChange={(e) => handleManualBudgetInput('min', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    scheduleServerBudgetSync(
                                      budgetFilter.min,
                                      budgetFilter.max,
                                      includeWithoutPrice,
                                      true
                                    );
                                  }
                                }}
                                placeholder="От"
                                aria-label="Нижняя граница бюджета вручную"
                                className="w-24 sm:w-28 px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                              />
                              <span className="text-slate-400 text-xs">—</span>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                inputMode="decimal"
                                value={maxBudgetText}
                                onChange={(e) => handleManualBudgetInput('max', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    scheduleServerBudgetSync(
                                      budgetFilter.min,
                                      budgetFilter.max,
                                      includeWithoutPrice,
                                      true
                                    );
                                  }
                                }}
                                placeholder="До"
                                aria-label="Верхняя граница бюджета вручную"
                                className="w-24 sm:w-28 px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                              />
                              {hasBudgetBounds && (
                                <button
                                  type="button"
                                  onClick={handleResetBudget}
                                  title="Сбросить границы бюджета"
                                  aria-label="Сбросить границы бюджета"
                                  className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg border border-transparent hover:border-blue-200 transition-colors shrink-0"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            <div className="min-w-0">
                              {resolvedPriceBounds && resolvedPriceBounds.max > resolvedPriceBounds.min ? (
                                (() => {
                                  const bMin = resolvedPriceBounds.min;
                                  const bMax = resolvedPriceBounds.max;
                                  const rawMin = budgetFilter.min !== null ? budgetFilter.min : bMin;
                                  const rawMax = budgetFilter.max !== null ? budgetFilter.max : bMax;
                                  const curMin = Math.max(bMin, Math.min(rawMin, bMax));
                                  const curMax = Math.min(bMax, Math.max(curMin, rawMax));
                                  const posMin = priceToSliderPos(curMin, bMin, bMax);
                                  const posMax = priceToSliderPos(curMax, bMin, bMax);
                                  const leftPct = (posMin / SLIDER_STEPS) * 100;
                                  const widthPct = Math.max(0, ((posMax - posMin) / SLIDER_STEPS) * 100);

                                  return (
                                    <div className="relative h-6 flex items-center select-none">
                                      <div className="w-full h-1.5 bg-slate-200 rounded-full relative">
                                        <div
                                          className="h-1.5 bg-blue-600 rounded-full absolute top-0"
                                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                        />
                                      </div>
                                      <input
                                        type="range"
                                        min={0}
                                        max={SLIDER_STEPS}
                                        step={1}
                                        value={posMin}
                                        aria-label="Нижняя граница бюджета"
                                        onChange={(e) => {
                                          const nextPos = Math.min(Number(e.target.value), posMax);
                                          const nextVal = sliderPosToPrice(nextPos, bMin, bMax);
                                          handleBudgetSliderChange(Math.min(nextVal, curMax), curMax);
                                        }}
                                        className="dual-range-input absolute inset-0 w-full h-full m-0"
                                        style={{ zIndex: posMin > SLIDER_STEPS - 20 ? 4 : 3 }}
                                      />
                                      <input
                                        type="range"
                                        min={0}
                                        max={SLIDER_STEPS}
                                        step={1}
                                        value={posMax}
                                        aria-label="Верхняя граница бюджета"
                                        onChange={(e) => {
                                          const nextPos = Math.max(Number(e.target.value), posMin);
                                          const nextVal = sliderPosToPrice(nextPos, bMin, bMax);
                                          handleBudgetSliderChange(curMin, Math.max(curMin, nextVal));
                                        }}
                                        className="dual-range-input absolute inset-0 w-full h-full m-0"
                                        style={{ zIndex: 3 }}
                                      />
                                    </div>
                                  );
                                })()
                              ) : (
                                <div className="hidden lg:block h-1.5 bg-slate-200/70 rounded-full" />
                              )}
                            </div>

                            <div className="flex items-center justify-start lg:justify-end">
                              <span
                                className={`text-[11px] font-mono tabular-nums rounded-lg px-2.5 py-1 border whitespace-nowrap ${
                                  hasBudgetBounds
                                    ? 'font-semibold text-blue-700 bg-blue-50/90 border-blue-200'
                                    : 'text-slate-600 bg-white border-slate-200/90'
                                }`}
                              >
                                {rangeBadgeText}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handleToggleIncludeWithoutPrice}
                        aria-pressed={includeWithoutPrice}
                        className={`inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                          includeWithoutPrice
                            ? 'bg-blue-50 border-blue-300 text-blue-800'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border transition-colors ${
                            includeWithoutPrice
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white border-slate-300 text-transparent'
                          }`}
                        >
                          <Check className="w-2.5 h-2.5" />
                        </span>
                        Включать товары без стоимости
                      </button>

                      <div className="flex flex-wrap items-center gap-2 ml-auto">
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 whitespace-nowrap">
                          <span className="text-slate-500">Обновление:</span>
                          <select
                            value={autoRefreshMin}
                            onChange={(e) => setAutoRefreshMin(Number(e.target.value))}
                            className="bg-transparent font-medium text-slate-800 focus:outline-none cursor-pointer"
                            aria-label="Интервал автообновления"
                          >
                            <option value={1}>1 мин</option>
                            <option value={5}>5 мин</option>
                            <option value={20}>20 мин</option>
                            <option value={0}>Выкл</option>
                          </select>
                        </label>

                        <select
                          value={sortMode}
                          onChange={(e) => {
                            const nextSort = e.target.value as SortMode;
                            sortModeRef.current = nextSort;
                            setSortMode(nextSort);
                            if (isServerCatalogActive) {
                              void fetchCatalogForSelection(1, {
                                customQuery: queryInputRef.current,
                                sortOverride: nextSort,
                              });
                            }
                          }}
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
                          aria-label="Сортировка"
                        >
                          <option value="date">Сначала новые</option>
                          <option value="budget_desc">Сначала дорогие</option>
                          <option value="budget_asc">Сначала недорогие</option>
                          <option value="deadline">По сроку</option>
                        </select>

                        <div className="flex items-center bg-slate-100 p-0.5 rounded-lg">
                          <button
                            type="button"
                            onClick={() => setViewMode('table')}
                            className={`p-1.5 rounded-md ${
                              viewMode === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                            }`}
                            title="Вид таблицей"
                            aria-label="Вид таблицей"
                          >
                            <TableIcon className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewMode('cards')}
                            className={`p-1.5 rounded-md ${
                              viewMode === 'cards' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                            }`}
                            title="Вид карточками"
                            aria-label="Вид карточками"
                          >
                            <LayoutGrid className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {failedPlatforms.length > 0 && !searching && activeTab === 'queue' && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                  <span>
                    Площадки временно не ответили вовремя:{' '}
                    <strong>
                      {failedPlatforms
                        .map((p) => (p.error ? `${p.name} (${p.error})` : p.name))
                        .join('; ')}
                    </strong>
                    . Повторите поиск позже или проверьте список активных источников.
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('connectors')}
                    className="font-semibold underline whitespace-nowrap"
                  >
                    Открыть площадки
                  </button>
                </div>
              )}

              {checkedIds.size > 0 && (
                <div className="bg-slate-900 text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="font-medium">Отмечено закупок: {checkedIds.size}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeTab !== 'hidden' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            handleUpdateWorkflow(Array.from(checkedIds), { saved: true, hidden: false });
                            setCheckedIds(new Set());
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 rounded-lg font-medium"
                        >
                          <Bookmark className="w-3.5 h-3.5" />
                          Сохранить
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleUpdateWorkflow(Array.from(checkedIds), { hidden: true });
                            setCheckedIds(new Set());
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg font-medium"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          Скрыть
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          handleUpdateWorkflow(Array.from(checkedIds), { hidden: false });
                          setCheckedIds(new Set());
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 rounded-lg font-medium"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Вернуть в очередь
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCheckedIds(new Set())}
                      className="px-2.5 py-1.5 text-slate-300 hover:text-white"
                    >
                      Снять выбор
                    </button>
                  </div>
                </div>
              )}

              {(() => {
                const effectiveQueueError =
                  searchError ||
                  (activeTab === 'queue' &&
                  !loadingPage &&
                  !searching &&
                  visibleQueueItems.length === 0 &&
                  failedPlatforms.length > 0
                    ? failedPlatforms
                        .map((p) => (p.error ? `${p.name}: ${p.error}` : p.name))
                        .join('; ')
                    : null);

                return viewMode === 'table' ? (
                  <TenderTable
                    items={visibleQueueItems}
                    loading={searching || loadingPage || !workspaceLoaded}
                    error={effectiveQueueError}
                    activeKeywords={activeHighlightKeywords}
                    workflow={workflow}
                    comments={comments}
                    checkedIds={checkedIds}
                    selectedId={selectedTender?.id ?? null}
                    mode={activeTab}
                    onToggleCheck={(id) =>
                      setCheckedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(id)) next.delete(id);
                        else next.add(id);
                        return next;
                      })
                    }
                    onToggleCheckAll={() => {
                      const allChecked =
                        visibleQueueItems.length > 0 && visibleQueueItems.every((i) => checkedIds.has(i.id));
                      setCheckedIds(allChecked ? new Set() : new Set(visibleQueueItems.map((i) => i.id)));
                    }}
                    onSelectTender={setSelectedTender}
                    onSaveTender={(id) =>
                      handleUpdateWorkflow([id], { saved: !workflow[id]?.saved, hidden: false })
                    }
                    onHideTender={(id) => handleUpdateWorkflow([id], { hidden: true })}
                    onRestoreTender={(id) => handleUpdateWorkflow([id], { hidden: false })}
                    onChangeStage={(id, stage) =>
                      handleUpdateWorkflow([id], { stage, saved: stage !== 'none' ? true : workflow[id]?.saved })
                    }
                    onLookupUnp={(unpOrName) => {
                      setCounterpartyPreset(unpOrName);
                      setActiveTab('counterparty');
                    }}
                    onRetry={() => runStreamSearch(queryInput.trim() ? 'custom' : 'dictionary', queryInput)}
                    onResetFilters={() => {
                      setQueryInput('');
                      setSelectedKeywordIds([]);
                      searchParamsRef.current = {};
                      setSearchParams({});
                      budgetFilterRef.current = { min: null, max: null };
                      setBudgetFilter({ min: null, max: null });
                      setMinBudgetText('');
                      setMaxBudgetText('');
                      pinnedWithoutPriceRef.current = false;
                      includeWithoutPriceRef.current = true;
                      setIncludeWithoutPrice(true);
                      setActiveMapRegion(null);
                      const resetPlatforms =
                        activeSinglePlatform && enabledPlatforms.includes(activeSinglePlatform)
                          ? [activeSinglePlatform]
                          : enabledPlatforms.slice(0, 1);
                      selectedPlatformsRef.current = resetPlatforms;
                      setSelectedPlatforms(resetPlatforms);
                      setCurrentPage(1);
                      runStreamSearch('dictionary', '', undefined, resetPlatforms, undefined, false, {
                        searchParamsOverride: {},
                        resetBudget: true,
                        page: 1,
                      });
                    }}
                  />
                ) : (
                  <TenderCards
                    items={visibleQueueItems}
                    loading={searching || loadingPage || !workspaceLoaded}
                    error={effectiveQueueError}
                    activeKeywords={activeHighlightKeywords}
                    workflow={workflow}
                    comments={comments}
                    checkedIds={checkedIds}
                    mode={activeTab}
                    onRetry={() => runStreamSearch(queryInput.trim() ? 'custom' : 'dictionary', queryInput)}
                    onToggleCheck={(id) =>
                      setCheckedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(id)) next.delete(id);
                        else next.add(id);
                        return next;
                      })
                    }
                    onSelectTender={setSelectedTender}
                    onSaveTender={(id) =>
                      handleUpdateWorkflow([id], { saved: !workflow[id]?.saved, hidden: false })
                    }
                    onHideTender={(id) => handleUpdateWorkflow([id], { hidden: true })}
                    onRestoreTender={(id) => handleUpdateWorkflow([id], { hidden: false })}
                    onChangeStage={(id, stage) =>
                      handleUpdateWorkflow([id], { stage, saved: stage !== 'none' ? true : workflow[id]?.saved })
                    }
                    onLookupUnp={(unpOrName) => {
                      setCounterpartyPreset(unpOrName);
                      setActiveTab('counterparty');
                    }}
                  />
                );
              })()}

              {pagedTotalCount > 0 && (
                <div className="bg-white border border-slate-200/90 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="text-slate-600 font-mono tabular-nums">
                    Показано{' '}
                    <span className="font-semibold text-slate-900">
                      {((safeCurrentPage - 1) * PAGE_SIZE + 1).toLocaleString('ru-RU')}–
                      {Math.min(safeCurrentPage * PAGE_SIZE, pagedTotalCount).toLocaleString('ru-RU')}
                    </span>{' '}
                    из <span className="font-semibold text-slate-900">{pagedTotalCount.toLocaleString('ru-RU')}</span> ·
                    Стр. {safeCurrentPage.toLocaleString('ru-RU')} из {totalPages.toLocaleString('ru-RU')} (по {PAGE_SIZE} на стр.)
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeCurrentPage <= 1 || loadingPage || searching}
                      onClick={() => handlePageChange(safeCurrentPage - 1)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Назад
                    </button>

                    {(() => {
                      const pages: Array<number | 'ellipsis'> = [];
                      const addPage = (p: number) => {
                        if (p >= 1 && p <= totalPages && !pages.includes(p)) pages.push(p);
                      };
                      addPage(1);
                      if (safeCurrentPage > 3) pages.push('ellipsis');
                      for (let p = Math.max(2, safeCurrentPage - 1); p <= Math.min(totalPages - 1, safeCurrentPage + 1); p++) {
                        addPage(p);
                      }
                      if (safeCurrentPage < totalPages - 2) pages.push('ellipsis');
                      if (totalPages > 1) addPage(totalPages);

                      return pages.map((entry, idx) =>
                        entry === 'ellipsis' ? (
                          <span key={`el-${idx}`} className="px-1.5 text-slate-400">
                            ...
                          </span>
                        ) : (
                          <button
                            key={entry}
                            type="button"
                            disabled={loadingPage || searching}
                            onClick={() => handlePageChange(entry)}
                            className={`min-w-8 h-8 px-2 rounded-lg font-mono tabular-nums border transition-colors ${
                              entry === safeCurrentPage
                                ? 'bg-blue-600 border-blue-600 text-white font-semibold'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {entry.toLocaleString('ru-RU')}
                          </button>
                        )
                      );
                    })()}

                    <button
                      type="button"
                      disabled={safeCurrentPage >= totalPages || loadingPage || searching}
                      onClick={() => handlePageChange(safeCurrentPage + 1)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                    >
                      Вперёд
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'filters' && (
            <FiltersAndKeywordsView
              keywords={keywords}
              allTenders={tenders}
              serverKeywordTotals={serverKeywordTotals}
              onChangeKeywords={(next) => {
                setKeywords(next);
                setSelectedKeywordIds((prev) => prev.filter((id) => next.some((k) => k.id === id && k.enabled)));
                persistWorkspacePatch({ keywords: next });
              }}
            />
          )}

          {activeTab === 'counterparty' && (
            <CounterpartyView initialQuery={counterpartyPreset} authToken={authToken} />
          )}

          {activeTab === 'map' && (
            <ProcurementMap
              mode="workspace"
              tenders={mapTenders}
              workflow={workflow}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView
              tenders={tenders}
              workflow={workflow}
              onSelectTender={(t) => setSelectedTender(t)}
              onChangeStage={(id, stage) =>
                handleUpdateWorkflow([id], {
                  stage,
                  saved: stage !== 'none' ? true : workflow[id]?.saved,
                })
              }
              onGoToQueue={() => setActiveTab('queue')}
            />
          )}

          {activeTab === 'team' && authToken && (
            <TeamView
              authToken={authToken}
              team={team}
              activeUser={activeUser}
              workflow={workflow}
              tenders={tenders}
              onChangeTeam={(next) => {
                setTeam(next);
              }}
              onSelectTender={(t) => setSelectedTender(t)}
            />
          )}

          {activeTab === 'connectors' && (
            <ConnectorsView
              authToken={authToken}
              isAdmin={Boolean(ownerToken)}
              platformStats={platformStats}
              disabledPlatforms={disabledPlatforms}
              onTogglePlatform={handleToggleDisabledPlatform}
              onEnableAllPlatforms={handleEnableAllPlatforms}
              onRefreshSearch={() => runStreamSearch('dictionary', undefined, undefined, undefined, undefined, true)}
              refreshing={searching}
              onSessionUpdated={() =>
                runStreamSearch(
                  queryInput.trim() ? 'custom' : 'dictionary',
                  queryInput || undefined,
                  undefined,
                  undefined,
                  undefined,
                  true
                )
              }
            />
          )}

          {activeTab === 'billing' && authToken && canViewBilling && (
            <BillingView
              authToken={authToken}
              client={client}
              onClientUpdated={setClient}
              onOpenReportIssue={() => setIssueModalOpen(true)}
            />
          )}
        </main>
      </div>

      <TenderDrawer
        tender={selectedTender}
        authToken={authToken}
        activeKeywords={activeHighlightKeywords}
        workflow={selectedTender ? workflow[selectedTender.id] : undefined}
        comments={selectedTender ? comments[selectedTender.id] || [] : []}
        activeUser={activeUser}
        onClose={() => setSelectedTender(null)}
        onSaveTender={(id) => handleUpdateWorkflow([id], { saved: !workflow[id]?.saved, hidden: false })}
        onHideTender={(id) => handleUpdateWorkflow([id], { hidden: true })}
        onChangeStage={(id, stage) => handleUpdateWorkflow([id], { stage, saved: stage !== 'none' ? true : workflow[id]?.saved })}
        onAddComment={handleAddComment}
        onLookupUnp={(unpOrName) => {
          setCounterpartyPreset(unpOrName);
          setSelectedTender(null);
          setActiveTab('counterparty');
        }}
        onEnrichTender={handleEnrichTender}
      />

      <ReportIssueModal
        open={issueModalOpen}
        onClose={() => setIssueModalOpen(false)}
        defaultSection={pageTitleMap[activeTab]}
        client={client}
        authToken={authToken}
      />
    </div>
  );
}
