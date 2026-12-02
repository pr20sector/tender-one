import { CalendarClock, CheckCircle2, CreditCard, Receipt, RefreshCw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { SUBSCRIPTION_PLANS } from '../data/platforms';
import type { ClientAccount, ClientBillingResponse, SubscriptionPlanId, SubscriptionReceipt } from '../types/tender';

interface BillingViewProps {
  authToken: string;
  client: ClientAccount;
  onClientUpdated: (client: ClientAccount) => void;
  onOpenReportIssue: () => void;
}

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

function getReceiptStatusMeta(receipt: SubscriptionReceipt): { label: string; textClass: string } {
  if (receipt.paymentStatus === 'cancelled') {
    return { label: 'Отменён', textClass: 'text-rose-700 font-semibold' };
  }
  if (receipt.paymentStatus === 'paid') {
    return { label: 'Оплачен', textClass: 'text-emerald-700 font-semibold' };
  }
  return { label: 'Пробный период', textClass: 'text-blue-700 font-semibold' };
}

export function BillingView({ authToken, client, onClientUpdated, onOpenReportIssue }: BillingViewProps) {
  const [billing, setBilling] = useState<ClientBillingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingPlan, setSavingPlan] = useState<SubscriptionPlanId | null>(null);
  const [planMessage, setPlanMessage] = useState<string | null>(null);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/billing', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = (await res.json()) as ClientBillingResponse & { error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Не удалось загрузить данные подписки и чеков');
      }
      setBilling(data);
      onClientUpdated(data.client);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, [authToken, onClientUpdated]);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const handleSelectPlan = async (planId: SubscriptionPlanId) => {
    setSavingPlan(planId);
    setPlanMessage(null);
    try {
      const res = await fetch('/api/auth/plan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ planId }),
      });
      const data = (await res.json()) as { ok?: boolean; client?: ClientAccount; error?: string };
      if (!res.ok || !data.ok || !data.client) {
        throw new Error(data.error || 'Не удалось изменить тариф');
      }
      onClientUpdated(data.client);
      const selected = SUBSCRIPTION_PLANS.find((p) => p.id === planId);
      setPlanMessage(`Выбран тариф «${selected?.durationLabel || planId}». Счёт и чек отразятся в списке после зачисления оплаты.`);
      await loadBilling();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка смены тарифа');
    } finally {
      setSavingPlan(null);
    }
  };

  const activeClient = billing?.client || client;
  const planInfo = SUBSCRIPTION_PLANS.find((p) => p.id === activeClient.planId) || SUBSCRIPTION_PLANS[0];
  const effectiveEndsAt =
    billing?.effectiveEndsAt ||
    (activeClient.subscriptionStatus === 'active' && activeClient.subscriptionEndsAt
      ? activeClient.subscriptionEndsAt
      : activeClient.trialEndsAt);
  const nowMs = Date.now();
  const diffMs = new Date(effectiveEndsAt).getTime() - nowMs;
  const daysLeft = billing?.daysLeft ?? Math.max(0, Math.ceil(diffMs / 86400000));
  const hoursLeft = billing?.hoursLeft ?? Math.max(0, Math.ceil(diffMs / 3600000));
  const effectiveStatus =
    billing?.effectiveStatus ||
    (diffMs <= 0 ? 'expired' : activeClient.subscriptionStatus === 'active' ? 'active' : 'trial');

  const receipts = billing?.receipts || [];
  const totalPaid = receipts
    .filter((r) => r.paymentStatus === 'paid')
    .reduce((sum, r) => sum + Number(r.amountByn || 0), 0);

  const statusMeta =
    effectiveStatus === 'active'
      ? {
          title: 'Подписка активна',
          textClass: 'text-emerald-700',
          barClass: 'bg-emerald-600',
          icon: CheckCircle2,
        }
      : effectiveStatus === 'trial'
        ? {
            title: 'Пробный период (7 дней бесплатно)',
            textClass: 'text-blue-700',
            barClass: 'bg-blue-600',
            icon: CalendarClock,
          }
        : {
            title: 'Подписка неактивна / отменена',
            textClass: 'text-rose-700',
            barClass: 'bg-rose-500',
            icon: XCircle,
          };

  const StatusIcon = statusMeta.icon;
  const maxSpanDays = effectiveStatus === 'trial' ? 7 : planInfo.id === 'year_1' ? 365 : planInfo.id === 'month_3' ? 90 : 30;
  const progressPct = effectiveStatus === 'expired' ? 0 : Math.min(100, Math.max(6, Math.round((daysLeft / maxSpanDays) * 100)));

  return (
    <div className="space-y-5">
      {/* Subscription Status & Remaining Time */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className={`inline-flex items-center gap-2 text-sm font-semibold ${statusMeta.textClass}`}>
              <StatusIcon className="w-4 h-4 shrink-0" />
              {statusMeta.title}
            </div>
            <h2 className="text-xl font-bold text-slate-900">
              {activeClient.companyName} · УНП {activeClient.unp}
            </h2>
            <p className="text-xs text-slate-500">
              Текущий тариф: <strong className="text-slate-800">{planInfo.durationLabel}</strong> ({planInfo.totalPriceByn} BYN) · Дата регистрации:{' '}
              <span className="font-mono tabular-nums">{formatDate(activeClient.createdAt)}</span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadBilling()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Обновить
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100">
          <div>
            <div className="text-xs text-slate-500">Осталось до окончания</div>
            <div className={`mt-1 text-2xl font-bold font-mono tabular-nums ${daysLeft <= 3 ? 'text-amber-700' : 'text-slate-900'}`}>
              {effectiveStatus === 'expired'
                ? '0 дн.'
                : daysLeft <= 1
                  ? `${hoursLeft} ч.`
                  : `${daysLeft} дн.`}
            </div>
            <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
              <div className={`h-full rounded-full ${statusMeta.barClass}`} style={{ width: `${progressPct}%` }} />
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">Действует до</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
              {formatDateTime(effectiveEndsAt)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              {effectiveStatus === 'expired'
                ? 'Доступ к поиску требует продления'
                : 'Автоматический контроль срока действия'}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">Всего оплачено по чекам</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-emerald-700">
              {formatByn(Math.max(totalPaid, activeClient.paidTotalByn || 0))}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Операций в истории: {receipts.length}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">{error}</div>
      )}
      {planMessage && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-800">{planMessage}</div>
      )}

      {/* Tariff Switcher */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Выбор тарифа продления</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Выберите период продления — после оплаты подписка автоматически продлится на выбранный срок.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenReportIssue}
            className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap"
          >
            Нужен счёт на оплату или акт?
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {SUBSCRIPTION_PLANS.map((plan) => {
            const isSelected = activeClient.planId === plan.id;
            return (
              <div
                key={plan.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/40'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">{plan.durationLabel}</span>
                    {plan.badgeText && (
                      <span className="text-[11px] font-semibold text-blue-700">{plan.badgeText}</span>
                    )}
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                    {plan.totalPriceByn} BYN
                    <span className="text-xs font-normal text-slate-500 ml-1.5">
                      ({plan.monthlyEquivalentByn} BYN/мес)
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{plan.savingsNote}</p>
                </div>

                <button
                  type="button"
                  disabled={isSelected || savingPlan === plan.id}
                  onClick={() => void handleSelectPlan(plan.id)}
                  className={`w-full py-2 px-3 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-slate-100 text-slate-600 cursor-default'
                      : 'bg-blue-600 hover:bg-blue-700 text-white'
                  }`}
                >
                  {savingPlan === plan.id
                    ? 'Сохраняем...'
                    : isSelected
                      ? 'Выбран по умолчанию'
                      : 'Выбрать тариф'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Payment Receipts History */}
      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-bold text-slate-900">История оплат и чеки</h3>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            Всего записей: {receipts.length}
          </span>
        </div>

        {loading && receipts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Загружаем историю оплат...</div>
        ) : receipts.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <CreditCard className="w-7 h-7 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">Записей об оплате пока нет</div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              После оформления и подтверждения оплаты подписки здесь появятся чеки с датой, сроком действия и суммой.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-[#F8FAFD] text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                  <th className="py-3 px-4">№ чека</th>
                  <th className="py-3 px-4">Дата оформления</th>
                  <th className="py-3 px-4">Тариф и срок</th>
                  <th className="py-3 px-4">Период действия</th>
                  <th className="py-3 px-4 text-right">Сумма</th>
                  <th className="py-3 px-4">Примечание</th>
                  <th className="py-3 px-4 text-right">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {receipts.map((r) => {
                  const st = getReceiptStatusMeta(r);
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
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                        {r.note || '—'}
                        {r.cancelledAt && (
                          <div className="text-[11px] text-rose-600 font-mono mt-0.5">
                            Отменён: {formatDateTime(r.cancelledAt)}
                          </div>
                        )}
                      </td>
                      <td className={`py-3 px-4 text-right text-xs whitespace-nowrap ${st.textClass}`}>
                        {st.label}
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
  );
}
