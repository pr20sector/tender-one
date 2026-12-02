import { ArrowRight, Columns3, ExternalLink, List, Search, Trophy, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { TenderItem, TenderStage, TenderWorkflowMeta } from '../types/tender';
import { StageDropdown } from './StageDropdown';
import { STAGE_META } from './TenderTable';

interface AnalyticsViewProps {
  tenders: TenderItem[];
  workflow: Record<string, TenderWorkflowMeta>;
  onSelectTender?: (tender: TenderItem) => void;
  onChangeStage?: (tenderId: string, stage: TenderStage) => void;
  onGoToQueue?: () => void;
}

const ACTIVE_STAGES = ['studying', 'preparing', 'submitted', 'won'] as const;
type ActiveStage = (typeof ACTIVE_STAGES)[number];

const STAGE_STYLE: Record<
  ActiveStage,
  {
    barBg: string;
    cardActive: string;
    badgeBg: string;
    columnBg: string;
    dotBg: string;
  }
> = {
  studying: {
    barBg: 'bg-blue-600',
    cardActive: 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/40',
    badgeBg: 'bg-blue-50 text-blue-700 border-blue-200',
    columnBg: 'bg-blue-50/40 border-blue-200/70',
    dotBg: 'bg-blue-600',
  },
  preparing: {
    barBg: 'bg-amber-500',
    cardActive: 'border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/40',
    badgeBg: 'bg-amber-50 text-amber-800 border-amber-200',
    columnBg: 'bg-amber-50/40 border-amber-200/70',
    dotBg: 'bg-amber-500',
  },
  submitted: {
    barBg: 'bg-violet-600',
    cardActive: 'border-violet-500 ring-2 ring-violet-500/20 bg-violet-50/40',
    badgeBg: 'bg-violet-50 text-violet-700 border-violet-200',
    columnBg: 'bg-violet-50/40 border-violet-200/70',
    dotBg: 'bg-violet-600',
  },
  won: {
    barBg: 'bg-emerald-600',
    cardActive: 'border-emerald-500 ring-2 ring-emerald-500/20 bg-emerald-50/40',
    badgeBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    columnBg: 'bg-emerald-50/40 border-emerald-200/70',
    dotBg: 'bg-emerald-600',
  },
};

interface StageEntry {
  tender: TenderItem;
  wf: TenderWorkflowMeta;
  stage: ActiveStage;
}

export function AnalyticsView({
  tenders,
  workflow,
  onSelectTender,
  onChangeStage,
  onGoToQueue,
}: AnalyticsViewProps) {
  const [selectedStage, setSelectedStage] = useState<ActiveStage | 'all'>('all');
  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [searchText, setSearchText] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');

  const stageData = useMemo(() => {
    const tenderById = new Map<string, TenderItem>();
    for (const t of tenders) {
      tenderById.set(t.id, t);
    }

    const entries: StageEntry[] = [];
    const byStage: Record<ActiveStage, { count: number; sum: number; entries: StageEntry[] }> = {
      studying: { count: 0, sum: 0, entries: [] },
      preparing: { count: 0, sum: 0, entries: [] },
      submitted: { count: 0, sum: 0, entries: [] },
      won: { count: 0, sum: 0, entries: [] },
    };

    const assigneesSet = new Set<string>();

    for (const [tenderId, wf] of Object.entries(workflow)) {
      if (!wf || wf.hidden) continue;
      if (
        wf.stage !== 'studying' &&
        wf.stage !== 'preparing' &&
        wf.stage !== 'submitted' &&
        wf.stage !== 'won'
      ) {
        continue;
      }
      const tender = tenderById.get(tenderId);
      if (!tender) continue;

      const stage = wf.stage;
      const entry: StageEntry = { tender, wf, stage };
      entries.push(entry);
      byStage[stage].count += 1;
      byStage[stage].sum += tender.budgetAmount || 0;
      byStage[stage].entries.push(entry);

      if (wf.updatedBy?.trim()) {
        assigneesSet.add(wf.updatedBy.trim());
      }
    }

    // Sort newest updated first within each bucket
    const sortEntries = (a: StageEntry, b: StageEntry) =>
      new Date(b.wf.updatedAt || 0).getTime() - new Date(a.wf.updatedAt || 0).getTime();

    entries.sort(sortEntries);
    for (const st of ACTIVE_STAGES) {
      byStage[st].entries.sort(sortEntries);
    }

    const totalCount = entries.length;
    const totalSum = entries.reduce((acc, e) => acc + (e.tender.budgetAmount || 0), 0);
    const wonCount = byStage.won.count;
    const wonSum = byStage.won.sum;
    const winRate = totalCount > 0 ? Math.round((wonCount / totalCount) * 100) : 0;

    return {
      entries,
      byStage,
      totalCount,
      totalSum,
      wonCount,
      wonSum,
      winRate,
      assignees: Array.from(assigneesSet).sort(),
    };
  }, [tenders, workflow]);

  const filteredEntries = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return stageData.entries.filter((e) => {
      if (selectedStage !== 'all' && e.stage !== selectedStage) return false;
      if (assigneeFilter !== 'all' && (e.wf.updatedBy || '') !== assigneeFilter) return false;
      if (q) {
        const hay = `${e.tender.title} ${e.tender.externalId} ${e.tender.buyer} ${e.wf.updatedBy || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [stageData.entries, selectedStage, assigneeFilter, searchText]);

  const moveNextStage = (entry: StageEntry) => {
    if (!onChangeStage) return;
    const idx = ACTIVE_STAGES.indexOf(entry.stage);
    if (idx >= 0 && idx < ACTIVE_STAGES.length - 1) {
      onChangeStage(entry.tender.id, ACTIVE_STAGES[idx + 1]);
    }
  };

  return (
    <div className="space-y-5">
      {/* Interactive Team Stages Summary */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Этапы работы команды</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Нажмите на этап или сегмент воронки, чтобы отфильтровать закупки, и меняйте статус прямо на доске или в таблице.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200/80 font-mono tabular-nums">
              <span className="text-slate-500 mr-1.5">В работе:</span>
              <strong className="text-slate-900">{stageData.totalCount}</strong>
              <span className="text-slate-300 mx-1.5">·</span>
              <strong className="text-slate-900">
                {stageData.totalSum.toLocaleString('ru-RU', { maximumFractionDigits: 0 })} BYN
              </strong>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/80 font-mono tabular-nums text-emerald-800 inline-flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5 text-emerald-600" />
              <span>Выиграно: {stageData.winRate}%</span>
              {stageData.wonSum > 0 && (
                <>
                  <span className="text-emerald-300">·</span>
                  <strong>{stageData.wonSum.toLocaleString('ru-RU', { maximumFractionDigits: 0 })} BYN</strong>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Clickable Funnel Segment Bar */}
        <div className="space-y-1.5">
          <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden flex">
            {stageData.totalCount === 0 ? (
              <div className="w-full h-full bg-slate-200/60" />
            ) : (
              ACTIVE_STAGES.map((st) => {
                const count = stageData.byStage[st].count;
                if (count === 0) return null;
                const pct = (count / stageData.totalCount) * 100;
                const isDimmed = selectedStage !== 'all' && selectedStage !== st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSelectedStage((prev) => (prev === st ? 'all' : st))}
                    title={`${STAGE_META[st].label}: ${count} (${Math.round(pct)}%)`}
                    className={`h-full transition-all duration-300 cursor-pointer ${STAGE_STYLE[st].barBg} ${
                      isDimmed ? 'opacity-30' : 'hover:brightness-110'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                );
              })
            )}
          </div>
        </div>

        {/* 4 Interactive Stage Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {ACTIVE_STAGES.map((st) => {
            const info = stageData.byStage[st];
            const pct = stageData.totalCount > 0 ? Math.round((info.count / stageData.totalCount) * 100) : 0;
            const isSelected = selectedStage === st;
            const style = STAGE_STYLE[st];

            return (
              <button
                key={st}
                type="button"
                onClick={() => setSelectedStage((prev) => (prev === st ? 'all' : st))}
                className={`text-left rounded-2xl border p-4 transition-all cursor-pointer ${
                  isSelected
                    ? style.cardActive
                    : 'bg-white border-slate-200/90 hover:border-slate-300 hover:bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <span className={`w-2 h-2 rounded-full ${style.dotBg}`} />
                    {STAGE_META[st].label}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">{pct}%</span>
                </div>
                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {info.count}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-slate-600 truncate">
                    {info.sum > 0
                      ? `${info.sum.toLocaleString('ru-RU', { maximumFractionDigits: 0 })} BYN`
                      : '0 BYN'}
                  </span>
                </div>
                <div className="mt-2.5 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${style.barBg}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive Filter & View Toolbar */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Поиск по закупке, номеру или сотруднику..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </div>

          {stageData.assignees.length > 0 && (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-700">
              <Users className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                className="bg-transparent text-xs font-medium text-slate-800 focus:outline-none cursor-pointer"
                aria-label="Фильтр по сотруднику"
              >
                <option value="all">Все сотрудники</option>
                {stageData.assignees.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {selectedStage !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedStage('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-lg border ${STAGE_STYLE[selectedStage].badgeBg}`}
            >
              Этап: {STAGE_META[selectedStage].label} ×
            </button>
          )}
        </div>

        <div className="flex items-center bg-slate-100 p-0.5 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('kanban')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
              viewMode === 'kanban' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Columns3 className="w-3.5 h-3.5" />
            Канбан
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
              viewMode === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            Таблица
          </button>
        </div>
      </div>

      {/* Empty State */}
      {stageData.totalCount === 0 ? (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-10 text-center space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-sm font-medium text-slate-800">
            На командных этапах пока нет распределённых закупок
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Откройте «Список закупок» и выберите этап («Изучаем», «Готовим документы», «Документы поданы» или «Выигран») для нужных позиций — они появятся здесь для совместной работы.
          </p>
          {onGoToQueue && (
            <button
              type="button"
              onClick={onGoToQueue}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 transition-colors"
            >
              Перейти к списку закупок
            </button>
          )}
        </div>
      ) : viewMode === 'kanban' ? (
        /* Interactive Stage Columns */
        <div
          className={`grid grid-cols-1 gap-4 ${
            selectedStage === 'all' ? 'md:grid-cols-2 xl:grid-cols-4' : 'max-w-3xl'
          }`}
        >
          {(selectedStage === 'all' ? ACTIVE_STAGES : [selectedStage]).map((st) => {
            const colEntries = filteredEntries.filter((e) => e.stage === st);
            const colSum = colEntries.reduce((acc, e) => acc + (e.tender.budgetAmount || 0), 0);
            const style = STAGE_STYLE[st];

            return (
              <div
                key={st}
                className={`rounded-2xl border p-3.5 space-y-3 min-h-[260px] ${style.columnBg}`}
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${style.dotBg}`} />
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {STAGE_META[st].label}
                    </span>
                    <span className="text-[11px] font-mono font-semibold text-slate-500">
                      {colEntries.length}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {colSum > 0 ? `${colSum.toLocaleString('ru-RU', { maximumFractionDigits: 0 })} BYN` : '—'}
                  </span>
                </div>

                {colEntries.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">Пусто</div>
                ) : (
                  <div className="space-y-2.5">
                    {colEntries.map((entry) => {
                      const nextIdx = ACTIVE_STAGES.indexOf(entry.stage) + 1;
                      const nextStage = nextIdx < ACTIVE_STAGES.length ? ACTIVE_STAGES[nextIdx] : null;
                      return (
                        <div
                          key={entry.tender.id}
                          className="bg-white border border-slate-200/90 rounded-xl p-3 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-blue-300 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectTender?.(entry.tender)}
                              className="text-left text-xs font-semibold text-slate-900 hover:text-blue-700 line-clamp-2 leading-snug flex-1"
                            >
                              {entry.tender.title}
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectTender?.(entry.tender)}
                              className="p-1 text-slate-400 hover:text-blue-600 shrink-0"
                              title="Открыть карточку закупки"
                              aria-label="Открыть карточку"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="font-mono font-semibold text-slate-900 tabular-nums">
                              {entry.tender.budgetAmount !== null
                                ? `${entry.tender.budgetAmount.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${
                                    entry.tender.budgetCurrency || 'BYN'
                                  }`
                                : 'Цена не указана'}
                            </span>
                            <span className="font-mono text-slate-400">{entry.tender.externalId}</span>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span className="truncate">{entry.wf.updatedBy || 'Команда'}</span>
                            <span className="font-mono shrink-0">
                              {entry.wf.updatedAt
                                ? new Date(entry.wf.updatedAt).toLocaleDateString('ru-RU')
                                : ''}
                            </span>
                          </div>

                          {onChangeStage && (
                            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-1.5">
                              <StageDropdown
                                value={entry.stage}
                                onChange={(newStage) => onChangeStage(entry.tender.id, newStage)}
                              />
                              {nextStage && (
                                <button
                                  type="button"
                                  onClick={() => moveNextStage(entry)}
                                  title={`Перевести в «${STAGE_META[nextStage].label}»`}
                                  aria-label={`Перевести в «${STAGE_META[nextStage].label}»`}
                                  className="inline-flex items-center justify-center p-1.5 text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors shrink-0"
                                >
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* Interactive Table View */
        <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-[#F8FAFD] text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                  <th className="py-3 px-4">Закупка</th>
                  <th className="py-3 px-4">Ответственный</th>
                  <th className="py-3 px-4 text-right">Сумма</th>
                  <th className="py-3 px-4">Этап команды</th>
                  <th className="py-3 px-4 text-right">Обновлено</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-xs text-slate-500">
                      По выбранным фильтрам закупки на этапах не найдены.
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((entry) => (
                    <tr key={entry.tender.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 max-w-md">
                        <button
                          type="button"
                          onClick={() => onSelectTender?.(entry.tender)}
                          className="text-left font-medium text-slate-900 hover:text-blue-700 line-clamp-2"
                        >
                          {entry.tender.title}
                        </button>
                        <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                          {entry.tender.externalId} · {entry.tender.platformName}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {entry.wf.updatedBy || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {entry.tender.budgetAmount !== null
                          ? `${entry.tender.budgetAmount.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${
                              entry.tender.budgetCurrency || 'BYN'
                            }`
                          : '—'}
                      </td>
                      <td className="py-3 px-4">
                        {onChangeStage ? (
                          <StageDropdown
                            value={entry.stage}
                            onChange={(newStage) => onChangeStage(entry.tender.id, newStage)}
                          />
                        ) : (
                          <span className={`text-xs font-medium ${STAGE_META[entry.stage].colorClass}`}>
                            {STAGE_META[entry.stage].label}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-500 whitespace-nowrap">
                        {entry.wf.updatedAt
                          ? new Date(entry.wf.updatedAt).toLocaleDateString('ru-RU')
                          : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
