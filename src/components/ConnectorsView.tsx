import { Cookie, Database, ExternalLink, Globe, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { PLATFORMS_REGISTRY } from '../data/platforms';
import type {
  PlatformId,
  PlatformStat,
  PlatformSyncStatus,
  PortalPlatformId,
} from '../types/tender';

interface ConnectorsViewProps {
  authToken?: string | null;
  isAdmin: boolean;
  platformStats: PlatformStat[];
  disabledPlatforms: PlatformId[];
  onTogglePlatform: (id: PlatformId) => void;
  onEnableAllPlatforms: () => void;
  onRefreshSearch: () => void;
  refreshing: boolean;
  onSessionUpdated?: () => void;
}

const PORTAL_IDS: PortalPlatformId[] = ['goszakupki', 'icetrade', 'gias', 'ahstep'];

export function ConnectorsView({
  authToken,
  isAdmin,
  platformStats,
  disabledPlatforms,
  onTogglePlatform,
  onEnableAllPlatforms,
  onRefreshSearch,
  refreshing,
  onSessionUpdated,
}: ConnectorsViewProps) {
  const [lastGuardNotice, setLastGuardNotice] = useState(false);
  const [syncStates, setSyncStates] = useState<Record<string, PlatformSyncStatus>>({});
  const [browserAvailable, setBrowserAvailable] = useState(false);
  const [cookiesStatus, setCookiesStatus] = useState<Partial<Record<PortalPlatformId, boolean>>>({});
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [cookiePlatform, setCookiePlatform] = useState<PortalPlatformId>('goszakupki');
  const [cookieValue, setCookieValue] = useState('');
  const [savingCookie, setSavingCookie] = useState(false);
  const [cookieNotice, setCookieNotice] = useState<string | null>(null);
  const [cookieError, setCookieError] = useState<string | null>(null);

  const activeCount = Math.max(0, PLATFORMS_REGISTRY.length - disabledPlatforms.length);

  const loadPlatformStatuses = useCallback(async () => {
    if (!authToken || !isAdmin) return;
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/platforms/status', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        browserAvailable?: boolean;
        cookies?: Partial<Record<PortalPlatformId, boolean>>;
        platforms?: PlatformSyncStatus[];
      };
      if (res.ok && data.ok) {
        setBrowserAvailable(Boolean(data.browserAvailable));
        if (data.cookies) setCookiesStatus(data.cookies);
        if (Array.isArray(data.platforms)) {
          const map: Record<string, PlatformSyncStatus> = {};
          for (const row of data.platforms) {
            map[row.platformId] = row;
          }
          setSyncStates(map);
        }
      }
    } catch {
      // ignore status load errors
    } finally {
      setLoadingStatus(false);
    }
  }, [authToken, isAdmin]);

  useEffect(() => {
    void loadPlatformStatuses();
  }, [loadPlatformStatuses]);

  const handleToggle = (id: PlatformId) => {
    const currentlyDisabled = disabledPlatforms.includes(id);
    if (!currentlyDisabled && activeCount <= 1) {
      setLastGuardNotice(true);
      return;
    }
    setLastGuardNotice(false);
    onTogglePlatform(id);
  };

  const handleSavePortalCookie = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !cookieValue.trim()) return;
    setSavingCookie(true);
    setCookieError(null);
    setCookieNotice(null);
    try {
      const res = await fetch('/api/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          platform: cookiePlatform,
          cookie: cookieValue.trim(),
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
      if (data.cookies) setCookiesStatus(data.cookies);
      setCookieValue('');
      setCookieNotice(`Cookie для ${cookiePlatform} сохранены`);
      onSessionUpdated?.();
      void loadPlatformStatuses();
    } catch (err) {
      setCookieError(err instanceof Error ? err.message : 'Не удалось сохранить Cookie');
    } finally {
      setSavingCookie(false);
    }
  };

  const handleClearPortalCookie = async (pid: PortalPlatformId) => {
    if (!authToken) return;
    setCookieError(null);
    setCookieNotice(null);
    try {
      const res = await fetch(`/api/session?platform=${encodeURIComponent(pid)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        cookies?: Partial<Record<PortalPlatformId, boolean>>;
      };
      if (res.ok && data.ok) {
        if (data.cookies) setCookiesStatus(data.cookies);
        setCookieNotice(`Cookie для ${pid} очищены`);
        onSessionUpdated?.();
        void loadPlatformStatuses();
      }
    } catch {
      // ignore
    }
  };

  const formatPollTime = (iso: string | null | undefined) => {
    if (!iso) return 'Ожидает опроса';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '—';
    return dt.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        {isAdmin && (
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <Globe className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-slate-900">
                  Площадки для поиска и фильтрации ({activeCount} из {PLATFORMS_REGISTRY.length})
                </h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  {PLATFORMS_REGISTRY.length === 0
                    ? 'Все площадки временно отключены.'
                    : 'Каждая из 5 площадок хранится в отдельной таблице SQLite и опрашивается раз в 20 минут с автоматической отметкой наличия цены.'}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium">
                    <Database className="w-3.5 h-3.5 text-blue-600" />
                    SQLite · интервал 20 мин
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-medium ${
                      browserAvailable ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {browserAvailable ? 'CDP Chromium доступен' : 'HTTP / Curl режим'}
                  </span>
                </div>
              </div>
            </div>

            {PLATFORMS_REGISTRY.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {disabledPlatforms.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setLastGuardNotice(false);
                      onEnableAllPlatforms();
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-full transition-colors whitespace-nowrap"
                  >
                    Включить все {PLATFORMS_REGISTRY.length}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void loadPlatformStatuses();
                    onRefreshSearch();
                  }}
                  disabled={refreshing || loadingStatus}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-full hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loadingStatus ? 'animate-spin' : ''}`} />
                  Проверить адаптеры
                </button>
              </div>
            )}
          </div>
        )}

        {lastGuardNotice && (
          <div className="px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
            В работе должна оставаться минимум одна активная площадка для поиска и фильтрации.
          </div>
        )}

        {isAdmin ? (
          <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#F8FAFD] text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                    <th className="py-3 pl-4 pr-3 w-24">В фильтре</th>
                    <th className="py-3 px-4">Площадка</th>
                    <th className="py-3 px-4">Таблица SQLite</th>
                    <th className="py-3 px-4 text-right">В базе / С ценой</th>
                    <th className="py-3 px-4">Последний опрос</th>
                    <th className="py-3 px-4">Состояние</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {PLATFORMS_REGISTRY.map((plat) => {
                    const stat = platformStats.find((s) => s.id === plat.id);
                    const sync = syncStates[plat.id];
                    const isDisabled = disabledPlatforms.includes(plat.id);
                    return (
                      <tr
                        key={plat.id}
                        className={`transition-colors ${
                          isDisabled ? 'bg-slate-50/70 opacity-75' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-3 pl-4 pr-3 whitespace-nowrap">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={!isDisabled}
                            aria-label={`Использовать площадку ${plat.shortName}`}
                            onClick={() => handleToggle(plat.id)}
                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                              !isDisabled ? 'bg-blue-600' : 'bg-slate-200'
                            }`}
                          >
                            <span
                              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                                !isDisabled ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                          <a
                            href={plat.siteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 hover:text-blue-600 hover:underline"
                          >
                            {plat.name}
                            <ExternalLink className="w-3 h-3 text-slate-400" />
                          </a>
                          <div className="text-[11px] font-normal text-slate-500">{plat.format}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {sync?.tableName || plat.tableName}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {sync ? (
                            <span>
                              {sync.storedCount.toLocaleString('ru-RU')} /{' '}
                              <span className="text-emerald-700 font-semibold">
                                {sync.pricedCount.toLocaleString('ru-RU')}
                              </span>
                            </span>
                          ) : stat ? (
                            stat.count
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {formatPollTime(sync?.lastPolledAt)}
                        </td>
                        <td className="py-3 px-4">
                          {isDisabled ? (
                            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
                              Отключена в фильтре
                            </span>
                          ) : stat?.status === 'error' ? (
                            <span className="text-xs font-medium text-rose-700" title={stat.error}>
                              {stat.error}
                            </span>
                          ) : sync?.lastStatus === 'error' ? (
                            <span
                              className="text-xs font-medium text-amber-700"
                              title={sync.lastError || ''}
                            >
                              {sync.lastError || 'Ограничение источника'}
                            </span>
                          ) : sync?.lastStatus === 'ok' || stat?.status === 'ok' ? (
                            <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">
                              Подключено
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500 whitespace-nowrap">Ожидает опроса</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {PLATFORMS_REGISTRY.map((plat) => {
              const isDisabled = disabledPlatforms.includes(plat.id);
              return (
                <div
                  key={plat.id}
                  className={`border rounded-2xl p-4 flex items-center gap-4 transition-all ${
                    isDisabled
                      ? 'bg-slate-50/70 border-slate-200/80 opacity-80'
                      : 'bg-white border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!isDisabled}
                    aria-label={`${isDisabled ? 'Включить' : 'Отключить'} площадку ${plat.shortName}`}
                    onClick={() => handleToggle(plat.id)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                      !isDisabled ? 'bg-blue-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                        !isDisabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>

                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <a
                        href={plat.siteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-semibold text-slate-900 hover:text-blue-600 hover:underline truncate inline-flex items-center gap-1.5"
                      >
                        <span className="truncate">{plat.name}</span>
                        <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </a>
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {plat.country} · {plat.category}
                    </div>
                    <div className="text-xs">
                      <span className={`font-medium ${isDisabled ? 'text-slate-500' : 'text-emerald-700'}`}>
                        {isDisabled ? 'Исключена из поиска и фильтра' : 'Активна в фильтре закупок'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {isAdmin && authToken && (
        <section className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Cookie className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Сессионные Cookie для защищённых площадок
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Если goszakupki.by, icetrade.by, gias.by или ahstep.ru запрашивают проверку браузера, передайте
                актуальную строку Cookie (например, <code className="font-mono">PHPSESSID=...</code>) из
                авторизованной вкладки.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {PORTAL_IDS.map((pid) => {
              const meta = PLATFORMS_REGISTRY.find((p) => p.id === pid);
              const active = Boolean(cookiesStatus[pid]);
              return (
                <div
                  key={pid}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs ${
                    active
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-slate-50 border-slate-200 text-slate-600'
                  }`}
                >
                  <span className="font-medium">{meta?.shortName || pid}</span>
                  <span>{active ? 'Cookie заданы' : 'Без Cookie'}</span>
                  {active && (
                    <button
                      type="button"
                      onClick={() => handleClearPortalCookie(pid)}
                      title="Удалить Cookie"
                      className="text-rose-700 hover:text-rose-900"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <form onSubmit={handleSavePortalCookie} className="flex flex-col sm:flex-row gap-2.5">
            <select
              value={cookiePlatform}
              onChange={(e) => setCookiePlatform(e.target.value as PortalPlatformId)}
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 sm:w-52"
            >
              {PORTAL_IDS.map((pid) => {
                const meta = PLATFORMS_REGISTRY.find((p) => p.id === pid);
                return (
                  <option key={pid} value={pid}>
                    {meta?.name || pid}
                  </option>
                );
              })}
            </select>
            <input
              type="text"
              value={cookieValue}
              onChange={(e) => setCookieValue(e.target.value)}
              placeholder="Вставьте заголовок Cookie (например, PHPSESSID=...; _csrf=...)"
              className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
            <button
              type="submit"
              disabled={savingCookie || !cookieValue.trim()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              {savingCookie ? 'Сохранение...' : 'Сохранить Cookie'}
            </button>
          </form>

          {cookieNotice && <div className="text-xs font-medium text-emerald-700">{cookieNotice}</div>}
          {cookieError && <div className="text-xs font-medium text-rose-700">{cookieError}</div>}
        </section>
      )}
    </div>
  );
}

