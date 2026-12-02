import { Download, Plus, Trash2, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { KeywordEntry, TenderItem } from '../types/tender';
import { matchesPhrase, splitKeywordCascadeStages } from '../utils/keywordMatcher';

interface FiltersAndKeywordsViewProps {
  keywords: KeywordEntry[];
  allTenders: TenderItem[];
  serverKeywordTotals?: Record<string, number>;
  onChangeKeywords: (next: KeywordEntry[]) => void;
}

export function FiltersAndKeywordsView({
  keywords,
  allTenders,
  serverKeywordTotals = {},
  onChangeKeywords,
}: FiltersAndKeywordsViewProps) {
  const [newWordsInput, setNewWordsInput] = useState('');
  const [keywordFilterText, setKeywordFilterText] = useState('');

  const keywordMatchCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const kw of keywords) {
      let count = 0;
      for (const t of allTenders) {
        if (
          matchesPhrase(
            `${t.title} ${t.description} ${t.buyer} ${t.region} ${t.country || ''}`,
            kw.word
          )
        ) {
          count++;
        }
      }
      const serverCount = serverKeywordTotals[kw.word.trim().toLowerCase()];
      counts[kw.id] = serverCount !== undefined ? Math.max(count, serverCount) : count;
    }
    return counts;
  }, [keywords, allTenders, serverKeywordTotals]);

  const handleAddKeywords = (e: React.FormEvent) => {
    e.preventDefault();
    // Split only by newline or semicolon so commas stay intact for cascaded filters (e.g. "ноутбук asus, G815")
    const parts = newWordsInput
      .split(/[\n;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (parts.length === 0) return;

    const existing = new Set(keywords.map((k) => k.word.toLowerCase()));
    const fresh: KeywordEntry[] = [];
    for (const p of parts) {
      if (!existing.has(p.toLowerCase())) {
        existing.add(p.toLowerCase());
        fresh.push({
          id: `kw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          word: p,
          enabled: true,
        });
      }
    }
    if (fresh.length > 0) {
      onChangeKeywords([...fresh, ...keywords]);
    }
    setNewWordsInput('');
  };

  const handleToggleKeyword = (id: string) => {
    onChangeKeywords(keywords.map((k) => (k.id === id ? { ...k, enabled: !k.enabled } : k)));
  };

  const handleDeleteKeyword = (id: string) => {
    onChangeKeywords(keywords.filter((k) => k.id !== id));
  };

  const handleExportKeywordsJson = () => {
    const blob = new Blob([JSON.stringify(keywords, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `keywords-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportKeywordsJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (Array.isArray(parsed)) {
          const normalized: KeywordEntry[] = parsed
            .map((entry, idx) => {
              if (typeof entry === 'string') {
                return { id: `kw-imp-${idx}`, word: entry.trim(), enabled: true };
              }
              if (entry && typeof entry.word === 'string') {
                return {
                  id: String(entry.id || `kw-imp-${idx}`),
                  word: entry.word.trim(),
                  enabled: entry.enabled !== false,
                };
              }
              return null;
            })
            .filter((x): x is KeywordEntry => x !== null && x.word.length > 0);
          if (normalized.length > 0) {
            onChangeKeywords(normalized);
          }
        }
      } catch {
        // invalid json
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filteredKeywords = keywords.filter((k) =>
    !keywordFilterText.trim()
      ? true
      : k.word.toLowerCase().includes(keywordFilterText.trim().toLowerCase())
  );

  const enabledCount = keywords.filter((k) => k.enabled).length;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Словарь ключевых слов ({enabledCount}/{keywords.length})
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Поддерживаются отдельные слова, словосочетания и каскадное уточнение через запятую: например,{' '}
              <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded text-slate-800">
                ноутбук asus, G815
              </span>{' '}
              сначала отберёт все объявления по «ноутбук asus», а затем оставит среди них только «G815».
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportKeywordsJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Экспорт JSON
            </button>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              Импорт JSON
              <input type="file" accept=".json" onChange={handleImportKeywordsJson} className="hidden" />
            </label>
          </div>
        </div>

        <form onSubmit={handleAddKeywords} className="space-y-2.5 pt-2 border-t border-slate-100">
          <label className="block text-xs font-medium text-slate-600">
            Добавить фильтры слов (каждый фильтр с новой строки или через точку с запятой «;»; запятая внутри строки задаёт уточнение)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows={3}
              value={newWordsInput}
              onChange={(e) => setNewWordsInput(e.target.value)}
              placeholder={'ноутбук asus, G815\nноутбук\nмонитор, 27'}
              className="flex-1 px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 self-start"
            >
              <Plus className="w-4 h-4" />
              Добавить слова
            </button>
          </div>
        </form>
      </div>

      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFD]">
          <input
            type="text"
            value={keywordFilterText}
            onChange={(e) => setKeywordFilterText(e.target.value)}
            placeholder="Быстрый фильтр по словарю..."
            className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl w-64 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
          />
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onChangeKeywords(keywords.map((k) => ({ ...k, enabled: true })))}
              className="text-blue-700 hover:underline"
            >
              Включить все
            </button>
            <button
              type="button"
              onClick={() => onChangeKeywords(keywords.map((k) => ({ ...k, enabled: false })))}
              className="text-slate-600 hover:underline"
            >
              Отключить все
            </button>
          </div>
        </div>

        {filteredKeywords.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {keywords.length === 0
              ? 'Словарь ключевых слов пуст. Добавьте нужные слова или уточнения через запятую в форме выше.'
              : 'По вашему запросу слова не найдены.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-slate-200">
            {filteredKeywords.map((kw) => {
              const stages = splitKeywordCascadeStages(kw.word);
              return (
                <div
                  key={kw.id}
                  className="bg-white px-4 py-2.5 flex items-center justify-between gap-2 text-sm"
                >
                  <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                    <input
                      type="checkbox"
                      checked={kw.enabled}
                      onChange={() => handleToggleKeyword(kw.id)}
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate ${
                          kw.enabled ? 'text-slate-900 font-medium' : 'text-slate-400 line-through'
                        }`}
                        title={kw.word}
                      >
                        {kw.word}
                      </span>
                      {stages.length > 1 && (
                        <span className="block text-[11px] text-blue-600 truncate">
                          {stages.join(' → ')}
                        </span>
                      )}
                    </span>
                  </label>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className="text-xs font-mono tabular-nums text-slate-500"
                      title="Найдено закупок в текущей базе"
                    >
                      {(keywordMatchCounts[kw.id] || 0).toLocaleString('ru-RU')}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteKeyword(kw.id)}
                      className="p-1 text-slate-400 hover:text-rose-700 rounded"
                      aria-label={`Удалить ${kw.word}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
