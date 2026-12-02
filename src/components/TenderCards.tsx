import { Bookmark, Building2, ExternalLink, EyeOff, PanelRightOpen, RotateCcw } from 'lucide-react';
import { getTenderMarket } from '../data/platforms';
import type { TenderComment, TenderItem, TenderStage, TenderWorkflowMeta } from '../types/tender';
import { findMatchedKeywords } from '../utils/keywordMatcher';
import { HighlightedText } from './HighlightedText';
import { StageDropdown } from './StageDropdown';
import { formatBudget, formatDaysLeft } from './TenderTable';

interface TenderCardsProps {
  items: TenderItem[];
  loading?: boolean;
  error?: string | null;
  activeKeywords: string[];
  workflow: Record<string, TenderWorkflowMeta>;
  comments: Record<string, TenderComment[]>;
  checkedIds: Set<string>;
  mode: 'queue' | 'saved' | 'hidden';
  onToggleCheck: (id: string) => void;
  onSelectTender: (item: TenderItem) => void;
  onSaveTender: (id: string) => void;
  onHideTender: (id: string) => void;
  onRestoreTender: (id: string) => void;
  onChangeStage: (id: string, stage: TenderStage) => void;
  onLookupUnp: (unpOrName: string) => void;
  onRetry?: () => void;
}

export function TenderCards({
  items,
  loading,
  error,
  activeKeywords,
  workflow,
  comments,
  checkedIds,
  mode,
  onToggleCheck,
  onSelectTender,
  onSaveTender,
  onHideTender,
  onRestoreTender,
  onChangeStage,
  onLookupUnp,
  onRetry,
}: TenderCardsProps) {
  if (error) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-6 text-center space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="text-sm font-semibold text-rose-700">Ошибка получения тендеров</div>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">{error}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4" />
            Повторить опрос
          </button>
        )}
      </div>
    );
  }

  if (loading && items.length === 0) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3 animate-pulse">
            <div className="h-4 w-1/3 bg-slate-200 rounded" />
            <div className="h-5 w-4/5 bg-slate-200 rounded" />
            <div className="h-4 w-1/2 bg-slate-200 rounded" />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="bg-white border border-slate-200/90 rounded-2xl p-10 text-center text-sm text-slate-600">
        Закупок для отображения в виде карточек пока нет.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {items.map((item) => {
        const wf = workflow[item.id];
        const stage = wf?.stage || 'none';
        const isSaved = Boolean(wf?.saved);
        const isChecked = checkedIds.has(item.id);
        const matched = findMatchedKeywords(`${item.title} ${item.description}`, activeKeywords);
        const daysInfo = formatDaysLeft(item.deadlineAt);
        const itemComments = comments[item.id] || [];
        const market = getTenderMarket(item.platformId, item.budgetCurrency, item.region);
        const isBy = market === 'BY';
        const marketShort = isBy ? 'РБ' : 'РФ';

        return (
          <article
            key={item.id}
            onClick={() => onSelectTender(item)}
            className={`border rounded-2xl p-5 hover:shadow-[0_6px_20px_rgba(15,23,42,0.05)] transition-all cursor-pointer flex flex-col justify-between gap-4 ${
              isBy
                ? 'border-teal-200/85 bg-[radial-gradient(380px_130px_at_100%_0%,rgba(20,184,166,0.09),transparent_70%),#ffffff] hover:border-teal-400/90'
                : 'border-purple-200/85 bg-[radial-gradient(380px_130px_at_100%_0%,rgba(168,85,247,0.085),transparent_70%),#ffffff] hover:border-purple-400/90'
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => onToggleCheck(item.id)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 shrink-0"
                    aria-label={`Выбрать ${item.externalId}`}
                  />
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 min-w-0">
                    <span className={isBy ? 'font-bold text-teal-700' : 'font-bold text-purple-700'}>
                      {marketShort}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-800">{item.platformName}</span>
                    <span aria-hidden="true">·</span>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className={`font-mono tabular-nums hover:underline ${isBy ? 'text-teal-700' : 'text-purple-700'}`}
                      title="Открыть объявление на сайте"
                    >
                      {item.externalId}
                    </a>
                    <span aria-hidden="true">·</span>
                    <span className={daysInfo.urgent ? 'text-amber-700 font-semibold' : ''}>{daysInfo.text}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectTender(item);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 rounded-lg transition-colors shrink-0"
                  title="Открыть карточку закупки"
                >
                  <PanelRightOpen className="w-3.5 h-3.5" />
                  Открыть
                </button>
              </div>

              <h3 className="text-base font-semibold text-slate-900 leading-snug">
                <HighlightedText text={item.title} keywords={activeKeywords} />
              </h3>

              <p className="text-sm text-slate-600 line-clamp-2 leading-relaxed">
                <HighlightedText text={item.description} keywords={activeKeywords} />
              </p>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
                <div>
                  <div className="text-slate-500">
                    {item.platformId === 'ppt_butb' ? 'Поставщик' : 'Заказчик'}{' '}
                    {item.buyerUnp ? `· ${isBy ? 'УНП' : 'ИНН'} ${item.buyerUnp}` : ''}
                  </div>
                  <div className="font-medium text-slate-800 truncate mt-0.5">{item.buyer}</div>
                </div>
                <div className="text-right">
                  <div className="text-slate-500">
                    {item.platformId === 'ppt_butb' ? 'Сумма · Действует до' : 'Бюджет · Срок подачи'}
                  </div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {formatBudget(item.budgetAmount, item.budgetCurrency)}
                    {item.deadlineAt ? ` · ${new Date(item.deadlineAt).toLocaleDateString('ru-RU')}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                <span>{item.procedureType}</span>
                <span aria-hidden="true">·</span>
                <span>{item.butbMeta?.tnvedCode ? `ТН ВЭД ${item.butbMeta.tnvedCode}` : item.industry}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {item.butbMeta?.originCountry
                    ? `Происх.: ${item.butbMeta.originCountry}`
                    : `Лотов: ${item.lots.length} · Файлов: ${item.files.length}`}
                </span>
              </div>

              {matched.length > 0 && (
                <div className="text-xs text-slate-600">
                  Ключевые слова: <span className="font-medium text-slate-900">{matched.join(', ')}</span>
                </div>
              )}

              {itemComments.length > 0 && (
                <div className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-700 truncate">
                  <span className="font-semibold">{itemComments[0].authorName}:</span> {itemComments[0].text}
                </div>
              )}
            </div>

            <div
              className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100"
              onClick={(e) => e.stopPropagation()}
            >
              <StageDropdown
                value={stage}
                onChange={(nextStage) => onChangeStage(item.id, nextStage)}
              />

              <div className="inline-flex items-center rounded-xl border border-slate-200/90 bg-white divide-x divide-slate-200/80 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                {mode !== 'hidden' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onSaveTender(item.id)}
                      className={`inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium transition-colors whitespace-nowrap ${
                        isSaved ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Bookmark className="w-3.5 h-3.5" fill={isSaved ? 'currentColor' : 'none'} />
                      {isSaved ? 'В избранном' : 'Сохранить'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onLookupUnp(item.buyerUnp || item.buyer)}
                      className="inline-flex items-center justify-center w-8 h-8 text-slate-500 hover:bg-slate-50 hover:text-blue-600 transition-colors"
                      title="Проверить заказчика по УНП"
                      aria-label="Проверить заказчика по УНП"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                    </button>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center w-8 h-8 text-slate-500 hover:bg-slate-50 hover:text-blue-600 transition-colors"
                      title="Открыть на площадке"
                      aria-label="Открыть первоисточник"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => onHideTender(item.id)}
                      className="inline-flex items-center justify-center w-8 h-8 text-slate-400 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                      title="Скрыть из очереди"
                      aria-label="Скрыть"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => onRestoreTender(item.id)}
                    className="inline-flex items-center gap-1 px-3 h-8 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Вернуть в очередь
                  </button>
                )}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
