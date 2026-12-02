import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SUBSCRIPTION_PLANS } from '../data/platforms';
import type {
  IssueReport,
  IssueStatus,
  OwnerAnalyticsResponse,
  OwnerClientRow,
  SubscriptionPlanId,
} from '../types/tender';

interface OwnerDashboardProps {
  ownerToken: string | null;
  onSetOwnerToken: (token: string | null) => void;
  onOpenWorkspace: () => Promise<void> | void;
  onBackLanding: () => void;
}

type OwnerTab = 'overview' | 'clients' | 'issues';
type PeriodPreset = '7d' | '30d' | '90d' | 'all' | 'custom';

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatByn(val: number): string {
  return `${val.toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} BYN`;
}

export function OwnerDashboard({ ownerToken, onSetOwnerToken, onOpenWorkspace, onBackLanding }: OwnerDashboardProps) {
  // Admin login state
  const [ownerStatus, setOwnerStatus] = useState<{ configured: boolean; envManaged?: boolean; mode: string } | null>(null);
  const [loginInput, setLoginInput] = useState('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  // Admin password rotation state
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmNewPw, setConfirmNewPw] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMessage, setPwMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Dashboard tabs & filters
  const [activeTab, setActiveTab] = useState<OwnerTab>('overview');
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('30d');
  const [customFrom, setCustomFrom] = useState(() =>
    new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  );
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));

  const [analytics, setAnalytics] = useState<OwnerAnalyticsResponse | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Clients filtering & payment modal
  const [clientQuery, setClientQuery] = useState('');
  const [clientStatusFilter, setClientStatusFilter] = useState<'all' | 'trial' | 'active' | 'expired'>('all');
  const [activatingClient, setActivatingClient] = useState<OwnerClientRow | null>(null);
  const [activatePlanId, setActivatePlanId] = useState<SubscriptionPlanId>('year_1');
  const [activateAmount, setActivateAmount] = useState<string>('600');
  const [activateNote, setActivateNote] = useState('');
  const [activateSaving, setActivateSaving] = useState(false);
  const [receiptsClientId, setReceiptsClientId] = useState<string | null>(null);
  const [cancellingKey, setCancellingKey] = useState<string | null>(null);
  const [confirmCancelKey, setConfirmCancelKey] = useState<string | null>(null);

  // Company & staff credentials editor modal state
  const [editingCredentialsClientId, setEditingCredentialsClientId] = useState<string | null>(null);
  const [credCompanyName, setCredCompanyName] = useState('');
  const [credUnp, setCredUnp] = useState('');
  const [credEmail, setCredEmail] = useState('');
  const [credPhone, setCredPhone] = useState('');
  const [credNewPassword, setCredNewPassword] = useState('');
  const [credShowPassword, setCredShowPassword] = useState(false);
  const [credPwUnlocked, setCredPwUnlocked] = useState(false);
  const [credSaving, setCredSaving] = useState(false);
  const [credMsg, setCredMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inline staff credentials editor state (inside credentials modal)
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [staffLoginInput, setStaffLoginInput] = useState('');
  const [staffNameInput, setStaffNameInput] = useState('');
  const [staffPositionInput, setStaffPositionInput] = useState('');
  const [staffNewPasswordInput, setStaffNewPasswordInput] = useState('');
  const [staffShowPassword, setStaffShowPassword] = useState(false);
  const [staffPwUnlocked, setStaffPwUnlocked] = useState(false);
  const [staffSaving, setStaffSaving] = useState(false);
  const [staffMsg, setStaffMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Issues queue state
  const [issueFilter, setIssueFilter] = useState<'all' | IssueStatus>('all');
  const [issueNotes, setIssueNotes] = useState<Record<string, string>>({});
  const [updatingIssueId, setUpdatingIssueId] = useState<string | null>(null);
  const [deletingIssueId, setDeletingIssueId] = useState<string | null>(null);
  const [confirmClearResolved, setConfirmClearResolved] = useState(false);

  useEffect(() => {
    fetch('/api/owner/status')
      .then((r) => r.json())
      .then((data) => {
        if (data?.ok) {
          setOwnerStatus({
            configured: Boolean(data.configured),
            envManaged: Boolean(data.envManaged),
            mode: String(data.mode),
          });
        }
      })
      .catch(() => {
        setOwnerStatus({ configured: true, envManaged: false, mode: 'unknown' });
      });
  }, [ownerToken]);

  const computePeriodBounds = useCallback((): { from?: string; to?: string } => {
    const now = new Date();
    if (periodPreset === 'all') return {};
    if (periodPreset === '7d') {
      return { from: new Date(now.getTime() - 7 * 86400000).toISOString(), to: now.toISOString() };
    }
    if (periodPreset === '30d') {
      return { from: new Date(now.getTime() - 30 * 86400000).toISOString(), to: now.toISOString() };
    }
    if (periodPreset === '90d') {
      return { from: new Date(now.getTime() - 90 * 86400000).toISOString(), to: now.toISOString() };
    }
    return {
      from: customFrom ? `${customFrom}T00:00:00.000Z` : undefined,
      to: customTo ? `${customTo}T23:59:59.999Z` : undefined,
    };
  }, [periodPreset, customFrom, customTo]);

  const fetchAnalytics = useCallback(async () => {
    if (!ownerToken) return;
    setLoadingAnalytics(true);
    setLoadError(null);
    try {
      const { from, to } = computePeriodBounds();
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const res = await fetch(`/api/owner/analytics?${params.toString()}`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      if (res.status === 401) {
        onSetOwnerToken(null);
        throw new Error('Сессия владельца истекла. Войдите снова.');
      }
      const data = (await res.json()) as OwnerAnalyticsResponse & { error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Не удалось загрузить аналитику');
      setAnalytics(data);
      const notesMap: Record<string, string> = {};
      for (const i of data.issues) notesMap[i.id] = i.ownerNote || '';
      setIssueNotes(notesMap);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Ошибка загрузки');
    } finally {
      setLoadingAnalytics(false);
    }
  }, [ownerToken, computePeriodBounds, onSetOwnerToken]);

  useEffect(() => {
    if (ownerToken) fetchAnalytics();
  }, [ownerToken, fetchAnalytics]);

  const handleLoginOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch('/api/owner/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: loginInput.trim(),
          password: passcodeInput,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.token) {
        throw new Error(data.error || 'Неверный логин или пароль администратора');
      }
      onSetOwnerToken(data.token);
      setPasscodeInput('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Ошибка входа');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleChangeAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerToken) return;
    setPwMessage(null);
    if (newPw.trim().length < 8) {
      setPwMessage({ type: 'err', text: 'Новый пароль должен содержать минимум 8 символов.' });
      return;
    }
    if (newPw.trim() !== confirmNewPw.trim()) {
      setPwMessage({ type: 'err', text: 'Новые пароли не совпадают.' });
      return;
    }
    setPwSaving(true);
    try {
      const res = await fetch('/api/owner/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          currentPassword: currentPw,
          newPassword: newPw.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Не удалось обновить пароль');
      }
      setCurrentPw('');
      setNewPw('');
      setConfirmNewPw('');
      setPwMessage({ type: 'ok', text: 'Пароль администратора успешно обновлён.' });
    } catch (err) {
      setPwMessage({ type: 'err', text: err instanceof Error ? err.message : 'Ошибка обновления пароля' });
    } finally {
      setPwSaving(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activatingClient || !ownerToken) return;
    setActivateSaving(true);
    try {
      const res = await fetch(`/api/owner/clients/${activatingClient.id}/activate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          planId: activatePlanId,
          amountByn: Number(activateAmount),
          note: activateNote.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Не удалось подтвердить оплату');
      }
      setActivatingClient(null);
      setActivateNote('');
      await fetchAnalytics();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Ошибка сохранения оплаты');
    } finally {
      setActivateSaving(false);
    }
  };

  const handleCancelClientSubscription = async (clientId: string) => {
    if (!ownerToken) return;
    const key = `client-${clientId}`;
    setCancellingKey(key);
    setLoadError(null);
    try {
      const res = await fetch(`/api/owner/clients/${clientId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Не удалось отменить подписку');
      }
      setConfirmCancelKey(null);
      await fetchAnalytics();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Ошибка отмены подписки');
    } finally {
      setCancellingKey(null);
    }
  };

  const handleCancelReceipt = async (receiptId: number) => {
    if (!ownerToken) return;
    const key = `receipt-${receiptId}`;
    setCancellingKey(key);
    setLoadError(null);
    try {
      const res = await fetch(`/api/owner/receipts/${receiptId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Не удалось отменить чек');
      }
      setConfirmCancelKey(null);
      await fetchAnalytics();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Ошибка отмены чека');
    } finally {
      setCancellingKey(null);
    }
  };

  const handleUpdateIssue = async (issue: IssueReport, nextStatus: IssueStatus) => {
    if (!ownerToken) return;
    setUpdatingIssueId(issue.id);
    try {
      const res = await fetch(`/api/owner/issues/${issue.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          status: nextStatus,
          ownerNote: issueNotes[issue.id] ?? issue.ownerNote,
        }),
      });
      if (!res.ok) throw new Error('Не удалось обновить статус');
      await fetchAnalytics();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Ошибка обновления обращения');
    } finally {
      setUpdatingIssueId(null);
    }
  };

  const handleDeleteResolvedIssue = async (issueId: string) => {
    if (!ownerToken) return;
    setDeletingIssueId(issueId);
    setLoadError(null);
    try {
      const res = await fetch(`/api/owner/issues/${encodeURIComponent(issueId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Не удалось удалить обращение');
      }
      await fetchAnalytics();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Ошибка удаления обращения');
    } finally {
      setDeletingIssueId(null);
    }
  };

  const handleDeleteAllResolvedIssues = async () => {
    if (!ownerToken) return;
    setDeletingIssueId('__all_resolved__');
    setLoadError(null);
    try {
      const res = await fetch('/api/owner/issues/resolved', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Не удалось удалить решённые обращения');
      }
      setConfirmClearResolved(false);
      await fetchAnalytics();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Ошибка удаления решённых обращений');
    } finally {
      setDeletingIssueId(null);
    }
  };

  const openCredentialsModal = (client: OwnerClientRow) => {
    setEditingCredentialsClientId(client.id);
    setCredCompanyName(client.companyName);
    setCredUnp(client.unp);
    setCredEmail(client.email);
    setCredPhone(client.phone);
    setCredNewPassword('');
    setCredShowPassword(false);
    setCredPwUnlocked(false);
    setCredMsg(null);
    setEditingStaffId(null);
    setStaffPwUnlocked(false);
    setStaffMsg(null);
  };

  const handleSaveClientCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerToken || !editingCredentialsClientId) return;
    setCredMsg(null);
    setCredSaving(true);
    try {
      const res = await fetch(`/api/owner/clients/${editingCredentialsClientId}/credentials`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          companyName: credCompanyName.trim(),
          unp: credUnp.trim(),
          email: credEmail.trim(),
          phone: credPhone.trim(),
          newPassword: credNewPassword.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Не удалось обновить учётные данные компании');
      }
      setCredNewPassword('');
      setCredMsg({
        type: 'ok',
        text: credNewPassword.trim()
          ? 'Логин, реквизиты и новый пароль компании сохранены.'
          : 'Реквизиты и логины компании обновлены.',
      });
      await fetchAnalytics();
    } catch (err) {
      setCredMsg({ type: 'err', text: err instanceof Error ? err.message : 'Ошибка сохранения' });
    } finally {
      setCredSaving(false);
    }
  };

  const handleSaveStaffCredentials = async (clientId: string, memberId: string) => {
    if (!ownerToken) return;
    setStaffMsg(null);
    setStaffSaving(true);
    try {
      const res = await fetch(`/api/owner/clients/${clientId}/staff/${memberId}/credentials`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          login: staffLoginInput.trim(),
          name: staffNameInput.trim(),
          position: staffPositionInput.trim(),
          newPassword: staffNewPasswordInput.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Не удалось обновить данные сотрудника');
      }
      setEditingStaffId(null);
      setStaffNewPasswordInput('');
      setStaffMsg({ type: 'ok', text: 'Данные входа сотрудника обновлены.' });
      await fetchAnalytics();
    } catch (err) {
      setStaffMsg({ type: 'err', text: err instanceof Error ? err.message : 'Ошибка обновления сотрудника' });
    } finally {
      setStaffSaving(false);
    }
  };

  const filteredClients = useMemo(() => {
    if (!analytics) return [];
    const q = clientQuery.trim().toLowerCase();
    return analytics.clients.filter((c) => {
      if (clientStatusFilter !== 'all' && c.effectiveStatus !== clientStatusFilter) return false;
      if (!q) return true;
      return (
        c.companyName.toLowerCase().includes(q) ||
        c.unp.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
      );
    });
  }, [analytics, clientQuery, clientStatusFilter]);

  const filteredIssues = useMemo(() => {
    if (!analytics) return [];
    if (issueFilter === 'all') return analytics.issues;
    return analytics.issues.filter((i) => i.status === issueFilter);
  }, [analytics, issueFilter]);

  // --- Owner Auth Gate ---
  if (!ownerToken) {
    return (
      <div className="min-h-screen gemini-surface flex flex-col">
        <header className="bg-white/90 backdrop-blur-md border-b border-slate-200/80">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
            <button
              type="button"
              onClick={onBackLanding}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              На главную
            </button>
            <span className="text-base font-bold gemini-gradient-text whitespace-nowrap">Tender One · Владелец</span>
            <div className="w-24" />
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-slate-900">Аналитика владельца Tender One</h1>
                <p className="text-xs text-slate-500">Введите логин и пароль администратора сервиса</p>
              </div>
            </div>

            <form onSubmit={handleLoginOwner} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Логин администратора</label>
                <input
                  type="text"
                  required
                  value={loginInput}
                  onChange={(e) => setLoginInput(e.target.value)}
                  placeholder="Логин"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Пароль</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPasscode ? 'text' : 'password'}
                    required
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                    placeholder="Введите пароль"
                    className="w-full pl-9 pr-10 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasscode((v) => !v)}
                    className="p-1 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2"
                    aria-label="Показать пароль"
                  >
                    {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {authError && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full disabled:opacity-50 transition-colors"
              >
                {authLoading ? 'Проверка...' : 'Войти в аналитику'}
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  const summary = analytics?.summary;

  return (
    <div className="min-h-screen bg-[#F8FAFD] text-slate-900 flex flex-col">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackLanding}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              На главную
            </button>
            <span className="text-slate-300">|</span>
            <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate whitespace-nowrap">
              <span className="gemini-gradient-text">Tender One</span> · Аналитика владельца
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void onOpenWorkspace()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-full transition-colors whitespace-nowrap"
            >
              Рабочий кабинет
            </button>
            {!ownerStatus?.envManaged && (
              <button
                type="button"
                onClick={() => {
                  setPwMessage(null);
                  setChangePwOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                Пароль
              </button>
            )}
            <button
              type="button"
              onClick={fetchAnalytics}
              disabled={loadingAnalytics}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingAnalytics ? 'animate-spin' : ''}`} />
              Обновить
            </button>
            <button
              type="button"
              onClick={() => onSetOwnerToken(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-full whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Выйти
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1360px] w-full mx-auto p-4 sm:p-6 space-y-5">
        {/* Period Filter Bar + Section Navigation */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'overview', label: 'Обзор и выручка', icon: Wallet },
                { id: 'clients', label: `Клиенты и подписки (${analytics?.clients.length ?? 0})`, icon: Users },
                {
                  id: 'issues',
                  label: `Проблемы и заявки (${summary ? summary.openIssuesCount : 0})`,
                  icon: AlertTriangle,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                    active ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 font-medium">Период:</span>
            {(
              [
                { id: '7d', label: '7 дней' },
                { id: '30d', label: '30 дней' },
                { id: '90d', label: '90 дней' },
                { id: 'all', label: 'Всё время' },
                { id: 'custom', label: 'Свой период' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriodPreset(p.id)}
                className={`px-2.5 py-1 rounded-lg border font-medium whitespace-nowrap ${
                  periodPreset === p.id
                    ? 'bg-blue-50 border-blue-600 text-blue-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}

            {periodPreset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="px-2 py-1 border border-slate-200 rounded-lg text-xs"
                />
                <span className="text-slate-400">—</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="px-2 py-1 border border-slate-200 rounded-lg text-xs"
                />
              </div>
            )}
          </div>
        </div>

        {loadError && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">{loadError}</div>
        )}

        {/* Top 3 Simplified KPI Cards */}
        {summary && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-1">
              <div className="text-xs font-medium text-slate-500">Заработано за период</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {formatByn(summary.earnedInPeriodByn)}
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums">
                За всё время: {formatByn(summary.earnedAllTimeByn)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-1">
              <div className="text-xs font-medium text-slate-500">Компании и подписки</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                {summary.totalClients}
              </div>
              <div className="text-xs text-slate-600 font-mono tabular-nums">
                Оплачено: {summary.activePaidClients} · Триал: {summary.trialClients} · Истекло: {summary.expiredClients}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-1">
              <div className="text-xs font-medium text-slate-500">Контроль подписок и проблем</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                {summary.openIssuesCount}
                <span className="text-sm font-normal text-slate-500 ml-2">открытых проблем</span>
              </div>
              <div className="text-xs text-amber-700 font-medium font-mono tabular-nums">
                Истекает в ближайшие 3 дня: {summary.expiringSoonCount}
              </div>
            </div>
          </div>
        )}

        {/* TAB 1: Overview & Revenue + Registered Companies Table */}
        {activeTab === 'overview' && analytics && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">Выручка и клиенты по тарифам</h2>
                  <span className="text-xs text-slate-500">Фактическая выручка, BYN</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                        <th className="py-3 px-4">Тариф</th>
                        <th className="py-3 px-4 text-right">Цена</th>
                        <th className="py-3 px-4 text-right">Всего</th>
                        <th className="py-3 px-4 text-right">Триал</th>
                        <th className="py-3 px-4 text-right">Оплачено</th>
                        <th className="py-3 px-4 text-right">Заработано</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {analytics.planBreakdown.map((row) => (
                        <tr key={row.planId} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-semibold text-slate-900">{row.durationLabel}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                            {row.priceByn} BYN
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                            {row.totalClients}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700">
                            {row.trialClients}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                            {row.activePaidClients}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {formatByn(row.earnedByn)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Статистика кэшированных закупок</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Сколько закупок сохранено по источникам</p>
                </div>
                {analytics.platformCoverage.length === 0 ? (
                  <div className="text-xs text-slate-500 py-6 text-center">
                    Подключённые площадки и сохранённая выдача пока отсутствуют.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {analytics.platformCoverage.map((pc) => {
                      const max = analytics.platformCoverage[0]?.count || 1;
                      const pct = Math.max(8, Math.round((pc.count / max) * 100));
                      return (
                        <div key={pc.platformId} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-800">{pc.platformId}</span>
                            <span className="font-mono tabular-nums text-slate-600">{pc.count}</span>
                          </div>
                          <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Зарегистрированные компании и данные для входа ({analytics.clients.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Логины (Email и УНП), контакты, сотрудники и быстрая смена пароля при обращении клиента
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('clients')}
                  className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                >
                  Фильтр и управление подписками →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                      <th className="py-3 px-4">Компания / УНП (логин)</th>
                      <th className="py-3 px-4">Email (логин) / Телефон</th>
                      <th className="py-3 px-4">Сотрудники (логины)</th>
                      <th className="py-3 px-4">Статус и подписка</th>
                      <th className="py-3 px-4">Регистрация</th>
                      <th className="py-3 px-4 text-right">Доступ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {analytics.clients.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                          Зарегистрированных компаний пока нет.
                        </td>
                      </tr>
                    ) : (
                      analytics.clients.map((c) => {
                        const statusStyle =
                          c.effectiveStatus === 'active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : c.effectiveStatus === 'trial'
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200';
                        const statusLabel =
                          c.effectiveStatus === 'active'
                            ? 'Активна'
                            : c.effectiveStatus === 'trial'
                              ? 'Пробная'
                              : 'Истекла';
                        const isSystemAdminRow = c.email.toLowerCase() === 'admin@tenderone.by';

                        return (
                          <tr key={c.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900">{c.companyName}</div>
                              <div className="text-xs font-mono text-slate-600">УНП {c.unp}</div>
                              {isSystemAdminRow && (
                                <div className="text-[11px] text-blue-700 font-medium mt-0.5">
                                  Системный кабинет администратора
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-mono text-xs text-slate-900">{c.email}</div>
                              <div className="text-xs font-mono text-slate-500 mt-0.5">{c.phone}</div>
                            </td>
                            <td className="py-3 px-4">
                              {c.staffAccounts.length === 0 ? (
                                <span className="text-xs text-slate-400">Нет доп. сотрудников</span>
                              ) : (
                                <div className="space-y-0.5">
                                  {c.staffAccounts.slice(0, 3).map((s) => (
                                    <div key={s.id} className="text-xs font-mono text-slate-700">
                                      {s.login}{' '}
                                      <span className="font-sans text-slate-500">({s.name})</span>
                                    </div>
                                  ))}
                                  {c.staffAccounts.length > 3 && (
                                    <div className="text-[11px] text-slate-500">
                                      + ещё {c.staffAccounts.length - 3}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span className={`inline-block px-2 py-0.5 text-xs font-medium rounded-full border ${statusStyle}`}>
                                {statusLabel}
                              </span>
                              <div className="text-[11px] font-mono text-slate-500 mt-1">
                                до {formatDate(c.effectiveEndsAt)} ({c.daysLeft} дн.)
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                              {formatDate(c.createdAt)}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openCredentialsModal(c)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-full"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                Логин / Пароль
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Clients & Subscriptions */}
        {activeTab === 'clients' && analytics && (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[240px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={clientQuery}
                  onChange={(e) => setClientQuery(e.target.value)}
                  placeholder="Поиск по УНП, компании, почте или телефону..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    { id: 'all', label: 'Все' },
                    { id: 'trial', label: 'Триал' },
                    { id: 'active', label: 'Оплачена' },
                    { id: 'expired', label: 'Истекла' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setClientStatusFilter(s.id)}
                    className={`px-3 py-1.5 rounded-lg border font-medium ${
                      clientStatusFilter === s.id
                        ? 'bg-blue-50 border-blue-600 text-blue-800'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Компания / УНП (логин)</th>
                    <th className="py-3 px-4">Email (логин) / Телефон</th>
                    <th className="py-3 px-4">Сотрудники (логины)</th>
                    <th className="py-3 px-4">Тариф</th>
                    <th className="py-3 px-4">Статус</th>
                    <th className="py-3 px-4">Регистрация</th>
                    <th className="py-3 px-4">Подписка до</th>
                    <th className="py-3 px-4 text-right">Оплачено / План</th>
                    <th className="py-3 px-4 text-right">Действие</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredClients.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-sm text-slate-500">
                        Зарегистрированных клиентов по этому фильтру пока нет.
                      </td>
                    </tr>
                  ) : (
                    filteredClients.map((c) => {
                      const statusStyle =
                        c.effectiveStatus === 'active'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : c.effectiveStatus === 'trial'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200';
                      const statusLabel =
                        c.effectiveStatus === 'active'
                          ? 'Активна'
                          : c.effectiveStatus === 'trial'
                            ? 'Пробная (7 дн.)'
                            : 'Истекла';
                      const latestPaidReceipt = c.receipts.find((r) => r.paymentStatus === 'paid');
                      const latestReceipt = latestPaidReceipt || c.receipts[0];
                      const isSystemAdminRow = c.email.toLowerCase() === 'admin@tenderone.by';

                      return (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{c.companyName}</div>
                            <div className="text-xs font-mono text-slate-500">УНП {c.unp}</div>
                            {isSystemAdminRow && (
                              <div className="text-[11px] text-blue-700 font-medium mt-0.5">
                                Системный кабинет администратора
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono text-xs text-slate-900">{c.email}</div>
                            <div className="text-xs font-mono text-slate-500 mt-0.5">{c.phone}</div>
                          </td>
                          <td className="py-3 px-4">
                            {c.staffAccounts.length === 0 ? (
                              <span className="text-xs text-slate-400">—</span>
                            ) : (
                              <div className="space-y-0.5">
                                {c.staffAccounts.slice(0, 3).map((s) => (
                                  <div key={s.id} className="text-xs font-mono text-slate-700">
                                    {s.login}
                                    <span className="font-sans text-slate-500"> · {s.name}</span>
                                  </div>
                                ))}
                                {c.staffAccounts.length > 3 && (
                                  <div className="text-[11px] text-slate-500">
                                    + ещё {c.staffAccounts.length - 3}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-medium text-slate-900">{c.planLabel}</div>
                            <div className="text-xs font-mono text-slate-500">{c.planPriceByn} BYN</div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className={`inline-block px-2.5 py-0.5 text-xs font-medium rounded-full border ${statusStyle}`}>
                              {statusLabel}
                            </span>
                            {latestReceipt && (
                              <div className="text-[11px] font-mono text-slate-500 mt-1">
                                {latestReceipt.receiptNumber} от {formatDate(latestReceipt.createdAt)} · {latestReceipt.durationDays} дн.
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                            {formatDate(c.createdAt)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-mono tabular-nums text-xs font-semibold text-slate-900">
                              {formatDate(c.effectiveEndsAt)}
                            </div>
                            <div
                              className={`text-[11px] font-mono ${
                                c.daysLeft <= 3 ? 'text-amber-700 font-semibold' : 'text-slate-500'
                              }`}
                            >
                              Осталось: {c.daysLeft} дн.
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="font-mono tabular-nums font-semibold text-emerald-700">
                              {formatByn(c.paidTotalByn)}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500">
                              тариф {c.planPriceByn} BYN
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openCredentialsModal(c)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-full"
                                title="Изменить логин, контакты или пароль компании и сотрудников"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                Логин / Пароль
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const info = SUBSCRIPTION_PLANS.find((p) => p.id === c.planId) || SUBSCRIPTION_PLANS[0];
                                  setActivatingClient(c);
                                  setActivatePlanId(c.planId);
                                  setActivateAmount(String(info.totalPriceByn));
                                  setActivateNote('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-full"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                Оплата
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmCancelKey(null);
                                  setReceiptsClientId(c.id);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full"
                                title="Открыть чеки и управление подпиской"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                                Чеки ({c.receipts.length})
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: Operational Issue Reports & Contact Requests */}
        {activeTab === 'issues' && analytics && (
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Сообщения о проблемах от пользователей</h2>
                  <p className="text-xs text-slate-500">Оперативное отслеживание и отметка о решении</p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(
                    [
                      { id: 'all', label: `Все (${analytics.issues.length})` },
                      {
                        id: 'open',
                        label: `Новые (${analytics.issues.filter((i) => i.status === 'open').length})`,
                      },
                      {
                        id: 'in_progress',
                        label: `В работе (${analytics.issues.filter((i) => i.status === 'in_progress').length})`,
                      },
                      {
                        id: 'resolved',
                        label: `Решены (${analytics.issues.filter((i) => i.status === 'resolved').length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setIssueFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg border font-medium ${
                        issueFilter === f.id
                          ? 'bg-blue-50 border-blue-600 text-blue-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}

                  {analytics.issues.some((i) => i.status === 'resolved') && (
                    confirmClearResolved ? (
                      <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1 ml-1">
                        <span className="text-rose-800 font-medium">Удалить все решённые?</span>
                        <button
                          type="button"
                          disabled={deletingIssueId === '__all_resolved__'}
                          onClick={() => void handleDeleteAllResolvedIssues()}
                          className="px-2 py-0.5 font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded disabled:opacity-50"
                        >
                          {deletingIssueId === '__all_resolved__' ? '...' : 'Да'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearResolved(false)}
                          className="px-1.5 py-0.5 text-slate-600 hover:text-slate-900"
                        >
                          Нет
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearResolved(true)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-medium ml-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Очистить решённые
                      </button>
                    )
                  )}
                </div>
              </div>

              {filteredIssues.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">Обращений по выбранному статусу нет.</div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {filteredIssues.map((issue) => (
                    <div key={issue.id} className="p-4 sm:p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-700">{issue.id}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full font-medium border ${
                              issue.priority === 'high'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {issue.priority === 'high' ? 'Срочно' : 'Обычная'}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 font-medium">
                            {issue.section}
                          </span>
                          <span className="text-slate-500">{issue.category}</span>
                        </div>
                        <span className="text-xs font-mono text-slate-500">{formatDateTime(issue.createdAt)}</span>
                      </div>

                      <p className="text-sm text-slate-900 whitespace-pre-wrap">{issue.description}</p>

                      <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                        <span>
                          Контакт: <strong className="text-slate-900">{issue.contact}</strong>
                        </span>
                        {issue.unp && (
                          <span className="font-mono">
                            Клиент: {issue.companyName} (УНП {issue.unp})
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={issueNotes[issue.id] ?? ''}
                          onChange={(e) => setIssueNotes((prev) => ({ ...prev, [issue.id]: e.target.value }))}
                          placeholder="Комментарий владельца / решение..."
                          className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={updatingIssueId === issue.id}
                            onClick={() => handleUpdateIssue(issue, 'in_progress')}
                            className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                              issue.status === 'in_progress'
                                ? 'bg-amber-100 border-amber-400 text-amber-900'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            В работу
                          </button>
                          <button
                            type="button"
                            disabled={updatingIssueId === issue.id}
                            onClick={() => handleUpdateIssue(issue, 'resolved')}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border ${
                              issue.status === 'resolved'
                                ? 'bg-emerald-100 border-emerald-500 text-emerald-900'
                                : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Решена
                          </button>
                          {issue.status === 'resolved' && (
                            <button
                              type="button"
                              disabled={deletingIssueId === issue.id}
                              onClick={() => void handleDeleteResolvedIssue(issue.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                              title="Удалить решённую проблему"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {deletingIssueId === issue.id ? '...' : 'Удалить'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {analytics.contactRequests.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900">
                    Заявки с главной страницы ({analytics.contactRequests.length})
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                        <th className="py-2.5 px-4">Имя</th>
                        <th className="py-2.5 px-4">Контакт</th>
                        <th className="py-2.5 px-4">Сообщение</th>
                        <th className="py-2.5 px-4 text-right">Дата</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {analytics.contactRequests.map((cr) => (
                        <tr key={cr.id}>
                          <td className="py-2.5 px-4 font-medium text-slate-900">{cr.name}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-700">{cr.contact}</td>
                          <td className="py-2.5 px-4 text-slate-600">{cr.message || '—'}</td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-500">
                            {formatDateTime(cr.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Activate / Record Payment Modal */}
      {activatingClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl">
            <div>
              <h3 className="text-base font-bold text-slate-900">Подтверждение оплаты подписки</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {activatingClient.companyName} · УНП {activatingClient.unp}
              </p>
            </div>

            <form onSubmit={handleConfirmPayment} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Тариф продления</label>
                <div className="grid grid-cols-3 gap-2">
                  {SUBSCRIPTION_PLANS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setActivatePlanId(p.id);
                        setActivateAmount(String(p.totalPriceByn));
                      }}
                      className={`p-2 rounded-xl border text-left ${
                        activatePlanId === p.id
                          ? 'bg-blue-50 border-blue-600 text-blue-900'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <div className="text-[11px] font-semibold">{p.durationLabel}</div>
                      <div className="text-xs font-mono font-bold">{p.totalPriceByn} BYN</div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Сумма оплаты (BYN)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={activateAmount}
                  onChange={(e) => setActivateAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Примечание (счёт / ЕРИП / акт)</label>
                <input
                  type="text"
                  value={activateNote}
                  onChange={(e) => setActivateNote(e.target.value)}
                  placeholder="Например: Оплата по счёту №14"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActivatingClient(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={activateSaving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-full disabled:opacity-50"
                >
                  {activateSaving ? 'Сохранение...' : 'Зачесть оплату и продлить'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Client Receipts & Subscription Cancellation Modal */}
      {receiptsClientId && analytics && (() => {
        const selectedClient = analytics.clients.find((c) => c.id === receiptsClientId);
        if (!selectedClient) return null;
        const clientCancelKey = `client-${selectedClient.id}`;
        const isConfirmingClientCancel = confirmCancelKey === clientCancelKey;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45">
            <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xl max-h-[90vh] flex flex-col">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Чеки и подписка · {selectedClient.companyName}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                    УНП {selectedClient.unp} · {selectedClient.email} · {selectedClient.phone}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReceiptsClientId(null);
                    setConfirmCancelKey(null);
                  }}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
                  aria-label="Закрыть окно чеков"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 py-4 bg-[#F8FAFD] border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 shrink-0">
                <div className="flex flex-wrap items-center gap-6 text-xs">
                  <div>
                    <div className="text-slate-500">Статус</div>
                    <div
                      className={`font-semibold mt-0.5 ${
                        selectedClient.effectiveStatus === 'active'
                          ? 'text-emerald-700'
                          : selectedClient.effectiveStatus === 'trial'
                            ? 'text-blue-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {selectedClient.effectiveStatus === 'active'
                        ? 'Оплаченная подписка активна'
                        : selectedClient.effectiveStatus === 'trial'
                          ? 'Пробный период'
                          : 'Истекла / отменена'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Действует до</div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      {formatDate(selectedClient.effectiveEndsAt)} (осталось {selectedClient.daysLeft} дн.)
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Всего оплачено</div>
                    <div className="font-mono tabular-nums font-semibold text-emerald-700 mt-0.5">
                      {formatByn(selectedClient.paidTotalByn)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {selectedClient.effectiveStatus !== 'expired' && (
                    isConfirmingClientCancel ? (
                      <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-full px-3 py-1">
                        <span className="text-xs font-medium text-rose-800">Отменить подписку?</span>
                        <button
                          type="button"
                          disabled={cancellingKey === clientCancelKey}
                          onClick={() => void handleCancelClientSubscription(selectedClient.id)}
                          className="px-2.5 py-0.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-full disabled:opacity-50"
                        >
                          {cancellingKey === clientCancelKey ? 'Отмена...' : 'Да'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCancelKey(null)}
                          className="px-2 py-0.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                        >
                          Нет
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmCancelKey(clientCancelKey)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-full transition-colors whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Отменить подписку
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="overflow-y-auto flex-1">
                {selectedClient.receipts.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    По этому клиенту пока нет записей о подписках и чеках.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                        <th className="py-3 px-4">№ чека</th>
                        <th className="py-3 px-4">Когда оформлена</th>
                        <th className="py-3 px-4">На сколько</th>
                        <th className="py-3 px-4">Период действия</th>
                        <th className="py-3 px-4 text-right">Сумма</th>
                        <th className="py-3 px-4">Статус</th>
                        <th className="py-3 px-4 text-right">Действие</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {selectedClient.receipts.map((r) => {
                        const rKey = `receipt-${r.id}`;
                        const confirmingThis = confirmCancelKey === rKey;
                        return (
                          <tr key={r.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {r.receiptNumber}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                              {formatDateTime(r.createdAt)}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-medium text-slate-900">{r.planLabel}</div>
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                на {r.durationDays} дн.
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                              {formatDate(r.startsAt)} — {formatDate(r.endsAt)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatByn(r.amountByn)}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={`text-xs font-semibold ${
                                  r.paymentStatus === 'cancelled'
                                    ? 'text-rose-700'
                                    : r.paymentStatus === 'paid'
                                      ? 'text-emerald-700'
                                      : 'text-blue-700'
                                }`}
                              >
                                {r.paymentStatus === 'cancelled'
                                  ? 'Отменён'
                                  : r.paymentStatus === 'paid'
                                    ? 'Оплачен'
                                    : 'Пробный'}
                              </span>
                              {r.note && (
                                <div className="text-[11px] text-slate-500 truncate max-w-[180px]" title={r.note}>
                                  {r.note}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {r.paymentStatus === 'paid' ? (
                                confirmingThis ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={cancellingKey === rKey}
                                      onClick={() => void handleCancelReceipt(r.id)}
                                      className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-full disabled:opacity-50"
                                    >
                                      {cancellingKey === rKey ? '...' : 'Отменить чек'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmCancelKey(null)}
                                      className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                                    >
                                      Нет
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelKey(rKey)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-full"
                                  >
                                    Отменить чек
                                  </button>
                                )
                              ) : (
                                <span className="text-xs text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Edit Company & Staff Credentials Modal */}
      {editingCredentialsClientId && analytics && (() => {
        const selectedClient = analytics.clients.find((c) => c.id === editingCredentialsClientId);
        if (!selectedClient) return null;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45">
            <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xl max-h-[90vh] flex flex-col">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Учётные данные компании · {selectedClient.companyName}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Зарегистрирована {formatDateTime(selectedClient.createdAt)} · Вход в кабинет по Email или УНП
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCredentialsClientId(null);
                    setEditingStaffId(null);
                  }}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
                  aria-label="Закрыть окно учётных данных"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="overflow-y-auto flex-1 p-6 space-y-6">
                <form onSubmit={handleSaveClientCredentials} autoComplete="off" className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Название компании</label>
                      <input
                        type="text"
                        name="owner_edit_company_name"
                        autoComplete="off"
                        required
                        value={credCompanyName}
                        onChange={(e) => setCredCompanyName(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        УНП / ИНН (логин компании)
                      </label>
                      <input
                        type="text"
                        name="owner_edit_company_unp"
                        autoComplete="off"
                        required
                        value={credUnp}
                        onChange={(e) => setCredUnp(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Email (логин компании)
                      </label>
                      <input
                        type="email"
                        name="owner_edit_company_email"
                        autoComplete="off"
                        required
                        value={credEmail}
                        onChange={(e) => setCredEmail(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Телефон</label>
                      <input
                        type="text"
                        name="owner_edit_company_phone"
                        autoComplete="off"
                        required
                        value={credPhone}
                        onChange={(e) => setCredPhone(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Новый пароль компании (оставьте пустым, чтобы не менять)
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type={credShowPassword ? 'text' : 'password'}
                        name="owner_edit_company_new_pw"
                        autoComplete="new-password"
                        readOnly={!credPwUnlocked}
                        onFocus={(e) => {
                          e.currentTarget.readOnly = false;
                          setCredPwUnlocked(true);
                        }}
                        onPointerDown={() => setCredPwUnlocked(true)}
                        minLength={6}
                        value={credNewPassword}
                        onChange={(e) => setCredNewPassword(e.target.value)}
                        placeholder="Минимум 6 символов (если нужно сбросить пароль)"
                        className="w-full pl-9 pr-10 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setCredShowPassword((v) => !v)}
                        className="p-1 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2"
                        aria-label="Показать новый пароль"
                      >
                        {credShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {credMsg && (
                    <div
                      className={`text-xs rounded-xl px-3 py-2 border ${
                        credMsg.type === 'ok'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-700'
                      }`}
                    >
                      {credMsg.text}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="submit"
                      disabled={credSaving}
                      className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full disabled:opacity-50"
                    >
                      {credSaving ? 'Сохранение...' : 'Сохранить данные компании'}
                    </button>
                  </div>
                </form>

                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Учётные записи сотрудников ({selectedClient.staffAccounts.length})
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Если сотрудник забыл логин или пароль, вы можете обновить их прямо здесь
                    </p>
                  </div>

                  {staffMsg && (
                    <div
                      className={`text-xs rounded-xl px-3 py-2 border ${
                        staffMsg.type === 'ok'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-700'
                      }`}
                    >
                      {staffMsg.text}
                    </div>
                  )}

                  {selectedClient.staffAccounts.length === 0 ? (
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 text-center">
                      У этой компании пока нет дополнительных учётных записей сотрудников.
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                            <th className="py-2.5 px-3">Сотрудник / Должность</th>
                            <th className="py-2.5 px-3">Роль</th>
                            <th className="py-2.5 px-3">Логин для входа</th>
                            <th className="py-2.5 px-3 text-right">Действие</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {selectedClient.staffAccounts.map((st) => {
                            const isEditingThis = editingStaffId === st.id;
                            return (
                              <tr key={st.id} className="hover:bg-slate-50/70 align-top">
                                <td className="py-2.5 px-3">
                                  {isEditingThis ? (
                                    <div className="space-y-1.5">
                                      <input
                                        type="text"
                                        value={staffNameInput}
                                        onChange={(e) => setStaffNameInput(e.target.value)}
                                        placeholder="Имя"
                                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                                      />
                                      <input
                                        type="text"
                                        value={staffPositionInput}
                                        onChange={(e) => setStaffPositionInput(e.target.value)}
                                        placeholder="Должность"
                                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                                      />
                                    </div>
                                  ) : (
                                    <>
                                      <div className="font-semibold text-slate-900">{st.name}</div>
                                      <div className="text-slate-500">{st.position}</div>
                                    </>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">
                                  {st.role === 'admin' ? 'Админ фирмы' : 'Сотрудник'}
                                </td>
                                <td className="py-2.5 px-3">
                                  {isEditingThis ? (
                                    <div className="space-y-1.5">
                                      <input
                                        type="text"
                                        name="owner_edit_staff_login"
                                        autoComplete="off"
                                        value={staffLoginInput}
                                        onChange={(e) => setStaffLoginInput(e.target.value)}
                                        placeholder="Новый логин"
                                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                                      />
                                      <div className="relative">
                                        <input
                                          type={staffShowPassword ? 'text' : 'password'}
                                          name="owner_edit_staff_new_pw"
                                          autoComplete="new-password"
                                          readOnly={!staffPwUnlocked}
                                          onFocus={(e) => {
                                            e.currentTarget.readOnly = false;
                                            setStaffPwUnlocked(true);
                                          }}
                                          onPointerDown={() => setStaffPwUnlocked(true)}
                                          value={staffNewPasswordInput}
                                          onChange={(e) => setStaffNewPasswordInput(e.target.value)}
                                          placeholder="Новый пароль (необязательно)"
                                          className="w-full pl-2.5 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => setStaffShowPassword((v) => !v)}
                                          className="p-1 text-slate-400 hover:text-slate-700 absolute right-1.5 top-1/2 -translate-y-1/2"
                                        >
                                          {staffShowPassword ? (
                                            <EyeOff className="w-3.5 h-3.5" />
                                          ) : (
                                            <Eye className="w-3.5 h-3.5" />
                                          )}
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="font-mono font-semibold text-slate-900">{st.login}</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  {isEditingThis ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={staffSaving}
                                        onClick={() => void handleSaveStaffCredentials(selectedClient.id, st.id)}
                                        className="px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full disabled:opacity-50"
                                      >
                                        {staffSaving ? '...' : 'Сохранить'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingStaffId(null)}
                                        className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                                      >
                                        Отмена
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setStaffMsg(null);
                                        setEditingStaffId(st.id);
                                        setStaffLoginInput(st.login);
                                        setStaffNameInput(st.name);
                                        setStaffPositionInput(st.position);
                                        setStaffNewPasswordInput('');
                                        setStaffShowPassword(false);
                                        setStaffPwUnlocked(false);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full"
                                    >
                                      Изменить
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {changePwOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Смена пароля администратора</h3>
              <button
                type="button"
                onClick={() => setChangePwOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleChangeAdminPassword} autoComplete="off" className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Текущий пароль</label>
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Новый пароль (от 8 символов)</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Повторите новый пароль</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={confirmNewPw}
                  onChange={(e) => setConfirmNewPw(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              {pwMessage && (
                <div
                  className={`text-xs rounded-xl px-3 py-2 border ${
                    pwMessage.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {pwMessage.text}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setChangePwOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Закрыть
                </button>
                <button
                  type="submit"
                  disabled={pwSaving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full disabled:opacity-50"
                >
                  {pwSaving ? 'Сохранение...' : 'Сохранить пароль'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
