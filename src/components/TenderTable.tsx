import {
  Bookmark,
  Building2,
  Check,
  Copy,
  ExternalLink,
  EyeOff,
  MoreHorizontal,
  PanelRightOpen,
  RotateCcw,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getTenderMarket } from '../data/platforms';
import type { TenderComment, TenderItem, TenderStage, TenderWorkflowMeta } from '../types/tender';
import { findMatchedKeywords } from '../utils/keywordMatcher';
import { HighlightedText } from './HighlightedText';
import { StageDropdown } from './StageDropdown';

interface TenderTableProps {
  items: TenderItem[];
  loading: boolean;
  error: string | null;
  activeKeywords: string[];
  workflow: Record<string, TenderWorkflowMeta>;
  comments: Record<string, TenderComment[]>;
  checkedIds: Set<string>;
  selectedId: string | null;
  mode: 'queue' | 'saved' | 'hidden';
  onToggleCheck: (id: string) => void;
  onToggleCheckAll: () => void;
  onSelectTender: (item: TenderItem) => void;
  onSaveTender: (id: string) => void;
  onHideTender: (id: string) => void;
  onRestoreTender: (id: string) => void;
  onChangeStage: (id: string, stage: TenderStage) => void;
  onLookupUnp: (unpOrName: string) => void;
  onRetry: () => void;
  onResetFilters: () => void;
}

export const STAGE_META: Record<TenderStage, { label: string; colorClass: string }> = {
  none: { label: 'Без этапа', colorClass: 'text-slate-500' },
  studying: { label: 'Изучаем', colorClass: 'text-blue-700' },
  preparing: { label: 'Готовим документы', colorClass: 'text-amber-700' },
  submitted: { label: 'Документы поданы', colorClass: 'text-indigo-700' },
  won: { label: 'Выигран', colorClass: 'text-emerald-700' },
};

export function formatDaysLeft(deadlineAt: string | null): { text: string; urgent: boolean } {
  if (!deadlineAt) return { text: 'Срок не указан', urgent: false };
  const ms = new Date(deadlineAt).getTime() - Date.now();
  if (Number.isNaN(ms)) return { text: '—', urgent: false };
  const days = Math.ceil(ms / 86400000);
  if (days < 0) return { text: 'Срок истёк', urgent: false };
  if (days === 0) return { text: 'Сегодня', urgent: true };
  if (days <= 3) return { text: `Осталось ${days} дн.`, urgent: true };
  return { text: `Осталось ${days} дн.`, urgent: false };
}

export function formatBudget(amount: number | null, currency: string | null): string {
  if (amount === null || Number.isNaN(amount)) return 'Не указана';
  return `${amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${currency || 'BYN'}`;
}

interface RowActionsDockProps {
  item: TenderItem;
  isSaved: boolean;
  mode: 'queue' | 'saved' | 'hidden';
  onSelect: () => void;
  onSave: () => void;
  onHide: () => void;
  onRestore: () => void;
  onLookupUnp: () => void;
}

function RowActionsDock({
  item,
  isSaved,
  mode,
  onSelect,
  onSave,
  onHide,
  onRestore,
  onLookupUnp,
}: RowActionsDockProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const handleCopyUrl = () => {
    navigator.clipboard?.writeText(item.url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => {
      setCopied(false);
      setMenuOpen(false);
    }, 900);
  };

  if (mode === 'hidden') {
    return (
      <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] divide-x divide-slate-200 overflow-hidden">
        <button
          type="button"
          onClick={onSelect}
          className="inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-600 transition-colors whitespace-nowrap"
          title="Открыть карточку закупки"
        >
          <PanelRightOpen className="w-3.5 h-3.5" />
          Детали
        </button>
        <button
          type="button"
          onClick={onRestore}
          className="inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium text-blue-700 bg-blue-50/70 hover:bg-blue-100 transition-colors whitespace-nowrap"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Вернуть
        </button>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <div className="inline-flex items-center rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] divide-x divide-slate-200/80 overflow-hidden">
        <button
          type="button"
          onClick={onSave}
          className={`inline-flex items-center justify-center w-8 h-8 transition-colors ${
            isSaved
              ? 'bg-blue-50 text-blue-600 hover:bg-blue-100'
              : 'text-slate-400 hover:text-blue-600 hover:bg-slate-50'
          }`}
          title={isSaved ? 'Убрать из сохранённых' : 'Сохранить в избранное'}
          aria-label={isSaved ? 'Убрать из сохранённых' : 'Сохранить в избранное'}
        >
          <Bookmark className="w-3.5 h-3.5" fill={isSaved ? 'currentColor' : 'none'} />
        </button>

        <button
          type="button"
          onClick={onSelect}
          className="inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-600 transition-colors whitespace-nowrap"
          title="Открыть полную карточку лотов и файлов"
        >
          <PanelRightOpen className="w-3.5 h-3.5 text-slate-400" />
          Открыть
        </button>

        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          className={`inline-flex items-center justify-center w-7 h-8 transition-colors ${
            menuOpen ? 'bg-slate-100 text-slate-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
          }`}
          title="Дополнительные действия"
          aria-label="Дополнительные действия"
          aria-expanded={menuOpen}
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>
      </div>

      {menuOpen && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1.5 w-56 rounded-xl bg-white border border-slate-200 shadow-lg py-1.5 z-40 text-left"
        >
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setMenuOpen(false)}
            className="w-full px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-600 flex items-center gap-2.5 transition-colors"
            role="menuitem"
          >
            <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            Перейти на площадку
          </a>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onLookupUnp();
            }}
            className="w-full px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-600 flex items-center gap-2.5 transition-colors text-left"
            role="menuitem"
          >
            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            Проверить заказчика (УНП)
          </button>
          <button
            type="button"
            onClick={handleCopyUrl}
            className="w-full px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-600 flex items-center gap-2.5 transition-colors text-left"
            role="menuitem"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="text-emerald-700">Ссылка скопирована</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                Копировать ссылку на лот
              </>
            )}
          </button>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onHide();
            }}
            className="w-full px-3.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 flex items-center gap-2.5 transition-colors text-left"
            role="menuitem"
          >
            <EyeOff className="w-3.5 h-3.5 shrink-0" />
            Скрыть из списка
          </button>
        </div>
      )}
    </div>
  );
}

export function TenderTable({
  items,
  loading,
  error,
  activeKeywords,
  workflow,
  comments,
  checkedIds,
  selectedId,
  mode,
  onToggleCheck,
  onToggleCheckAll,
  onSelectTender,
  onSaveTender,
  onHideTender,
  onRestoreTender,
  onChangeStage,
  onLookupUnp,
  onRetry,
  onResetFilters,
}: TenderTableProps) {
  if (error) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-6 text-center space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="text-sm font-semibold text-rose-700">Ошибка получения тендеров</div>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 transition-colors whitespace-nowrap"
        >
          <RotateCcw className="w-4 h-4" />
          Повторить опрос
        </button>
      </div>
    );
  }

  if (loading && items.length === 0) {
    return (
      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden divide-y divide-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="px-4 py-3.5 flex items-center gap-4 animate-pulse">
            <div className="h-4 w-4 bg-slate-200 rounded" />
            <div className="h-4 flex-1 bg-slate-200 rounded" />
            <div className="h-4 w-32 bg-slate-200 rounded hidden md:block" />
            <div className="h-4 w-24 bg-slate-200 rounded" />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="bg-white border border-slate-200/90 rounded-2xl p-10 text-center space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="text-base font-semibold text-slate-900">
          {mode === 'saved'
            ? 'Список сохранённых закупок пуст'
            : mode === 'hidden'
              ? 'Скрытых закупок нет'
              : 'Подходящих закупок не найдено'}
        </div>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          {mode === 'queue'
            ? 'Измените активный фильтр, добавьте слова в словарь или запустите поиск по площадкам.'
            : 'Отмечайте нужные или лишние закупки в общей очереди, чтобы работать с ними здесь.'}
        </p>
        {mode === 'queue' && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full transition-colors whitespace-nowrap"
          >
            Сбросить фильтры
          </button>
        )}
      </div>
    );
  }

  const allChecked = items.length > 0 && items.every((item) => checkedIds.has(item.id));

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl overflow-visible shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-[#F8FAFD] text-[11px] uppercase tracking-wider font-semibold text-slate-500">
              <th className="py-3 pl-4 pr-2 w-9 first:rounded-tl-2xl">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={onToggleCheckAll}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  aria-label="Выбрать все закупки"
                />
              </th>
              <th className="py-3 px-3">Источник и номер</th>
              <th className="py-3 px-3">Наименование и характеристики</th>
              <th className="py-3 px-3 hidden lg:table-cell">Происхождение / Поставщик</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">Сумма (с НДС)</th>
              <th className="py-3 px-3 text-right whitespace-nowrap hidden sm:table-cell">Действует до</th>
              <th className="py-3 px-3 whitespace-nowrap">Этап</th>
              <th className="py-3 pl-2 pr-4 text-right whitespace-nowrap last:rounded-tr-2xl">Управление</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-sm">
            {items.map((item) => {
              const wf = workflow[item.id];
              const stage = wf?.stage || 'none';
              const isSaved = Boolean(wf?.saved);
              const isSelected = selectedId === item.id;
              const isChecked = checkedIds.has(item.id);
              const matched = findMatchedKeywords(`${item.title} ${item.description}`, activeKeywords);
              const daysInfo = formatDaysLeft(item.deadlineAt);
              const commentCount = (comments[item.id] || []).length;
              const market = getTenderMarket(item.platformId, item.budgetCurrency, item.region);
              const isBy = market === 'BY';
              const marketShort = isBy ? 'РБ' : 'РФ';

              return (
                <tr
                  key={item.id}
                  onClick={() => onSelectTender(item)}
                  className={`cursor-pointer transition-colors ${
                    isSelected
                      ? isBy
                        ? 'bg-teal-50/85'
                        : 'bg-purple-50/80'
                      : isBy
                        ? 'bg-[linear-gradient(90deg,rgba(204,251,241,0.45)_0%,rgba(255,255,255,0)_44%)] hover:bg-teal-50/60'
                        : 'bg-[linear-gradient(90deg,rgba(243,232,255,0.48)_0%,rgba(255,255,255,0)_44%)] hover:bg-purple-50/55'
                  }`}
                >
                  <td
                    className="py-3 pl-4 pr-2 align-top"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleCheck(item.id);
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {}}
                      className="mt-1 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      aria-label={`Выбрать ${item.externalId}`}
                    />
                  </td>
                  <td className="py-3 px-3 align-top whitespace-nowrap">
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className={isBy ? 'font-bold text-teal-700' : 'font-bold text-purple-700'}>
                        {marketShort}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-semibold text-slate-800">{item.platformName}</span>
                    </div>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className={`inline-flex items-center gap-1 text-xs font-mono tabular-nums hover:underline mt-0.5 ${
                        isBy ? 'text-teal-700' : 'text-purple-700'
                      }`}
                      title="Открыть объявление на сайте"
                    >
                      {item.externalId}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {item.butbMeta?.tnvedCode
                        ? `ТН ВЭД: ${item.butbMeta.tnvedCode}`
                        : `Лотов: ${item.lots.length} · Файлов: ${item.files.length}`}
                    </div>
                  </td>
                  <td className="py-3 px-3 align-top max-w-md">
                    <div className="font-medium text-slate-900 leading-snug">
                      <HighlightedText text={item.title} keywords={activeKeywords} />
                    </div>
                    {item.butbMeta?.unitPrice != null && (
                      <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
                        {item.butbMeta.unitPrice.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}{' '}
                        {item.budgetCurrency || 'BYN'}
                        {item.butbMeta.qntUnits ? `/${item.butbMeta.qntUnits}` : ''}
                        {item.butbMeta.quantity != null ? ` × ${item.butbMeta.quantity} ${item.butbMeta.qntUnits || ''}` : ''}
                      </div>
                    )}
                    {matched.length > 0 && (
                      <div className="mt-1 text-xs text-slate-600">
                        Совпадения: <span className="font-medium text-slate-800">{matched.slice(0, 4).join(', ')}</span>
                        {matched.length > 4 && ` (+${matched.length - 4})`}
                      </div>
                    )}
                    {commentCount > 0 && (
                      <div className="mt-1 text-xs text-blue-600 font-medium">Комментариев: {commentCount}</div>
                    )}
                  </td>
                  <td className="py-3 px-3 align-top hidden lg:table-cell max-w-[220px]">
                    <div className="text-slate-800 line-clamp-2 leading-snug">{item.buyer}</div>
                    <div className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                      {item.buyerUnp
                        ? `${isBy ? 'УНП' : 'ИНН'} ${item.buyerUnp}`
                        : item.butbMeta?.originCountry
                          ? `Происх.: ${item.butbMeta.originCountry}`
                          : item.region}
                    </div>
                  </td>
                  <td className="py-3 px-3 align-top text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                    {formatBudget(item.budgetAmount, item.budgetCurrency)}
                  </td>
                  <td className="py-3 px-3 align-top text-right whitespace-nowrap hidden sm:table-cell">
                    <div className="font-mono tabular-nums text-slate-800 text-xs">
                      {item.deadlineAt ? new Date(item.deadlineAt).toLocaleDateString('ru-RU') : '—'}
                    </div>
                    <div className={`text-xs mt-0.5 ${daysInfo.urgent ? 'text-amber-700 font-semibold' : 'text-slate-500'}`}>
                      {daysInfo.text}
                    </div>
                  </td>
                  <td
                    className="py-3 px-3 align-top whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <StageDropdown
                      value={stage}
                      onChange={(nextStage) => onChangeStage(item.id, nextStage)}
                    />
                  </td>
                  <td
                    className="py-3 pl-2 pr-4 align-top text-right whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <RowActionsDock
                      item={item}
                      isSaved={isSaved}
                      mode={mode}
                      onSelect={() => onSelectTender(item)}
                      onSave={() => onSaveTender(item.id)}
                      onHide={() => onHideTender(item.id)}
                      onRestore={() => onRestoreTender(item.id)}
                      onLookupUnp={() => onLookupUnp(item.buyerUnp || item.buyer)}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
