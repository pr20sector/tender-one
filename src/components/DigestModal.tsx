import { Bookmark, ExternalLink, Mail, RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import type { SavedFilter, TenderItem, TenderWorkflowMeta } from '../types/tender';
import { matchesSavedFilter } from '../utils/keywordMatcher';
import { HighlightedText } from './HighlightedText';
import { formatBudget, formatDaysLeft } from './TenderTable';

interface DigestModalProps {
  open: boolean;
  lastVisitedAt: string;
  filters: SavedFilter[];
  newTenders: TenderItem[];
  activeKeywords: string[];
  workflow: Record<string, TenderWorkflowMeta>;
  searching: boolean;
  onClose: () => void;
  onRefreshNow: () => void;
  onOpenTender: (t: TenderItem) => void;
  onSaveTender: (id: string) => void;
  onMarkSeen: (ids: string[]) => void;
}

export function DigestModal({
  open,
  lastVisitedAt,
  filters,
  newTenders,
  activeKeywords,
  workflow,
  searching,
  onClose,
  onRefreshNow,
  onOpenTender,
  onSaveTender,
  onMarkSeen,
}: DigestModalProps) {
  const [selectedFilterId, setSelectedFilterId] = useState<string>('all');

  if (!open) return null;

  const visibleTenders =
    selectedFilterId === 'all'
      ? newTenders
      : newTenders.filter((t) => {
          const f = filters.find((flt) => flt.id === selectedFilterId);
          return f ? matchesSavedFilter(t, f) : true;
        });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative z-10 w-full max-w-5xl bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 h-14 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 min-w-0">
            <Mail className="w-4 h-4 text-blue-700 shrink-0" />
            <span className="truncate">Письмо-подборка за время отсутствия</span>
            <span className="text-xs font-mono text-blue-700">({newTenders.length} новых)</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefreshNow}
              disabled={searching}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${searching ? 'animate-spin' : ''}`} />
              Проверить обновления
            </button>
            <button type="button" onClick={onClose} className="p-1.5 text-slate-500 hover:text-slate-900 rounded">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedFilterId('all')}
              className={`px-3 py-1 text-xs font-medium rounded-md border whitespace-nowrap ${
                selectedFilterId === 'all'
                  ? 'bg-blue-50 border-blue-200 text-blue-800'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              Все новые ({newTenders.length})
            </button>
            {filters.map((f) => {
              const cnt = newTenders.filter((t) => matchesSavedFilter(t, f)).length;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSelectedFilterId(f.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md border whitespace-nowrap ${
                    selectedFilterId === f.id
                      ? 'bg-blue-50 border-blue-200 text-blue-800'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  {f.name} <span className="font-mono ml-1 text-blue-700">{cnt}</span>
                </button>
              );
            })}
          </div>
          <div className="text-xs text-slate-500">
            С момента: <span className="font-mono">{new Date(lastVisitedAt).toLocaleString('ru-RU')}</span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {visibleTenders.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900">Новых объявлений пока не поступило</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Когда при автоматическом или ручном обновлении на площадках появятся объявления, которых ещё не было в
                основной таблице, они автоматически появятся здесь в виде таблицы.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Площадка и номер</th>
                    <th className="py-2.5 px-3">Новое объявление</th>
                    <th className="py-2.5 px-3 hidden md:table-cell">Заказчик</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Сумма</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap hidden sm:table-cell">Срок</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visibleTenders.map((t) => {
                    const isSaved = Boolean(workflow[t.id]?.saved);
                    const daysInfo = formatDaysLeft(t.deadlineAt);
                    const matchedFilters = filters.filter((f) => matchesSavedFilter(t, f)).map((f) => f.name);

                    return (
                      <tr
                        key={t.id}
                        onClick={() => {
                          onOpenTender(t);
                          onClose();
                        }}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="py-2.5 px-4 align-top whitespace-nowrap">
                          <div className="text-xs font-semibold text-slate-800">{t.platformName}</div>
                          <a
                            href={t.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-xs font-mono text-blue-700 hover:underline mt-0.5"
                          >
                            {t.externalId}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </td>
                        <td className="py-2.5 px-3 align-top max-w-md">
                          <div className="font-medium text-slate-900 leading-snug">
                            <HighlightedText text={t.title} keywords={activeKeywords} />
                          </div>
                          {matchedFilters.length > 0 && (
                            <div className="text-xs text-slate-500 mt-1">
                              Фильтр: <span className="text-slate-700">{matchedFilters.join(', ')}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-top hidden md:table-cell text-xs text-slate-700 max-w-[200px]">
                          <div className="line-clamp-2">{t.buyer}</div>
                        </td>
                        <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {formatBudget(t.budgetAmount, t.budgetCurrency)}
                        </td>
                        <td className="py-2.5 px-3 align-top text-right whitespace-nowrap hidden sm:table-cell">
                          <div className="text-xs font-mono tabular-nums text-slate-700">
                            {t.deadlineAt ? new Date(t.deadlineAt).toLocaleDateString('ru-RU') : '—'}
                          </div>
                          <div className={`text-xs ${daysInfo.urgent ? 'text-amber-700 font-semibold' : 'text-slate-500'}`}>
                            {daysInfo.text}
                          </div>
                        </td>
                        <td
                          className="py-2.5 px-4 align-top text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSaveTender(t.id)}
                              className={`p-1.5 rounded hover:bg-slate-100 ${
                                isSaved ? 'text-blue-700' : 'text-slate-400 hover:text-slate-700'
                              }`}
                              title="Сохранить"
                              aria-label="Сохранить"
                            >
                              <Bookmark className="w-4 h-4" fill={isSaved ? 'currentColor' : 'none'} />
                            </button>
                            <a
                              href={t.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 text-slate-500 hover:text-blue-700 rounded hover:bg-slate-100"
                              title="Открыть объявление на сайте"
                              aria-label="Открыть объявление на сайте"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-slate-500">
            Автообновление в фоне добавляет сюда новые объявления, которых ещё не было в основной таблице.
          </span>
          <button
            type="button"
            onClick={() => {
              onMarkSeen(newTenders.map((t) => t.id));
              onClose();
            }}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
          >
            Отметить всё как просмотренное
          </button>
        </div>
      </div>
    </div>
  );
}
