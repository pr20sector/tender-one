import {
  AlertTriangle,
  BarChart3,
  Bookmark,
  Building2,
  CreditCard,
  EyeOff,
  Filter,
  Globe,
  Home,
  ListFilter,
  LogOut,
  MapPin,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { SUBSCRIPTION_PLANS } from '../data/platforms';
import type { ClientAccount, TeamMember } from '../types/tender';

export type ActiveTab =
  | 'queue'
  | 'saved'
  | 'hidden'
  | 'map'
  | 'filters'
  | 'counterparty'
  | 'analytics'
  | 'team'
  | 'connectors'
  | 'billing';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  counts: {
    queue: number;
    saved: number;
    hidden: number;
    digestNew: number;
  };
  team: TeamMember[];
  activeUser: TeamMember;
  lockedStaffSession?: boolean;
  client: ClientAccount;
  onSwitchUser: (userId: string) => void;
  onGoLanding: () => void;
  onOpenReportIssue: () => void;
  isServiceAdmin?: boolean;
  onOpenOwnerAnalytics?: () => void;
  onLogout: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  counts,
  team,
  activeUser,
  lockedStaffSession = false,
  client,
  onSwitchUser,
  onGoLanding,
  onOpenReportIssue,
  isServiceAdmin = false,
  onOpenOwnerAnalytics,
  onLogout,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const canViewBilling = activeUser.role === 'admin';

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    count?: number;
    icon: typeof ListFilter;
  }> = [
    { id: 'queue', label: 'Список закупок', icon: ListFilter },
    { id: 'saved', label: 'Сохранённые', count: counts.saved, icon: Bookmark },
    { id: 'hidden', label: 'Скрытые', count: counts.hidden, icon: EyeOff },
    { id: 'map', label: 'Карта закупок', icon: MapPin },
    { id: 'filters', label: 'Словарь ключевых слов', icon: Filter },
    { id: 'counterparty', label: 'Проверка по УНП', icon: Building2 },
    { id: 'analytics', label: 'Аналитика', icon: BarChart3 },
    { id: 'team', label: 'Команда', icon: Users },
    { id: 'connectors', label: 'Площадки', icon: Globe },
    ...(canViewBilling ? [{ id: 'billing' as ActiveTab, label: 'Подписка и чеки', icon: CreditCard }] : []),
  ];

  const planInfo = SUBSCRIPTION_PLANS.find((p) => p.id === client.planId) || SUBSCRIPTION_PLANS[0];
  const endDateIso =
    client.subscriptionStatus === 'active' && client.subscriptionEndsAt
      ? client.subscriptionEndsAt
      : client.trialEndsAt;
  const daysLeft = Math.max(0, Math.ceil((new Date(endDateIso).getTime() - Date.now()) / 86400000));

  const content = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200/90 w-64">
      <div className="flex items-center justify-between px-4 h-16 border-b border-slate-200/90 shrink-0">
        <button
          type="button"
          onClick={onGoLanding}
          className="inline-flex items-center gap-2.5 text-left group"
          title="Перейти на главную страницу Tender One"
        >
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 via-indigo-600 to-sky-500 text-white text-xs font-bold flex items-center justify-center shadow-sm shrink-0">
            T1
          </span>
          <span className="min-w-0">
            <span className="block text-base font-bold tracking-tight gemini-gradient-text whitespace-nowrap">
              Tender One
            </span>
            <span className="block text-[10px] text-slate-400 font-medium -mt-0.5 whitespace-nowrap">
              Мониторинг закупок
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          aria-label="Закрыть меню"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3.5 space-y-1" aria-label="Основная навигация">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left transition-all ${
                isActive
                  ? 'bg-blue-50/90 text-blue-700 font-semibold ring-1 ring-blue-200/80 shadow-[0_1px_2px_rgba(37,99,235,0.06)]'
                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 font-medium'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} />
                <span className="text-sm truncate">{item.label}</span>
              </span>
              {typeof item.count === 'number' && (
                <span
                  className={`text-xs font-mono tabular-nums ml-2 shrink-0 ${
                    isActive ? 'text-blue-700 font-semibold' : 'text-slate-400'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3.5 border-t border-slate-200/90 space-y-2.5 shrink-0 bg-[#F8FAFD]">
        {canViewBilling ? (
          <button
            type="button"
            onClick={() => {
              onSelectTab('billing');
              onCloseMobile();
            }}
            className="w-full text-left bg-white border border-slate-200/80 hover:border-blue-300 rounded-xl p-2.5 space-y-0.5 transition-colors"
            title="Открыть чеки и статус подписки"
          >
            <div className="text-xs font-semibold text-slate-900 truncate">{client.companyName}</div>
            <div className="text-[11px] font-mono text-slate-500 truncate">
              УНП {client.unp} · {planInfo.durationLabel}
            </div>
            <div
              className={`text-[11px] font-medium ${
                daysLeft <= 0 || client.subscriptionStatus === 'expired'
                  ? 'text-rose-700'
                  : client.subscriptionStatus === 'active'
                    ? 'text-emerald-700'
                    : 'text-blue-600'
              }`}
            >
              {daysLeft <= 0 || client.subscriptionStatus === 'expired'
                ? 'Подписка истекла / отменена'
                : client.subscriptionStatus === 'active'
                  ? `Подписка активна: ${daysLeft} дн.`
                  : `Пробный период: ${daysLeft} дн.`}
            </div>
          </button>
        ) : (
          <div className="w-full text-left bg-white border border-slate-200/80 rounded-xl p-2.5 space-y-0.5">
            <div className="text-xs font-semibold text-slate-900 truncate">{client.companyName}</div>
            <div className="text-[11px] font-mono text-slate-500 truncate">УНП {client.unp}</div>
            <div className="text-[11px] font-medium text-slate-600">Рабочий кабинет сотрудника</div>
          </div>
        )}

        {lockedStaffSession || team.length <= 1 ? (
          <div className="px-2.5 py-2 bg-white border border-slate-200 rounded-xl space-y-0.5">
            <div className="text-[10px] font-medium text-slate-400">
              {lockedStaffSession ? 'Авторизованный сотрудник' : 'Профиль работы'}
            </div>
            <div className="text-xs font-semibold text-slate-900 truncate">{activeUser.name}</div>
            <div className="text-[11px] text-slate-500 truncate">{activeUser.position}</div>
          </div>
        ) : (
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-500">Текущий сотрудник</label>
            <select
              value={activeUser.id}
              onChange={(e) => onSwitchUser(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            >
              {team.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name} ({member.role === 'admin' ? 'Админ' : 'Сотрудник'})
                </option>
              ))}
            </select>
          </div>
        )}

        {isServiceAdmin && onOpenOwnerAnalytics && (
          <button
            type="button"
            onClick={() => {
              onOpenOwnerAnalytics();
              onCloseMobile();
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-xl transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            Аналитика владельца
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onOpenReportIssue();
            onCloseMobile();
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-xl transition-colors"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Сообщить о проблеме
        </button>

        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80">
          <button
            type="button"
            onClick={onGoLanding}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
          >
            <Home className="w-3.5 h-3.5" />
            На главную
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 hover:text-rose-800 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Выйти
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">{content}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
