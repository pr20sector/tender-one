import { Building2, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CounterpartyDossier } from '../types/tender';

interface CounterpartyViewProps {
  initialQuery?: string;
  authToken?: string | null;
}

export function CounterpartyView({ initialQuery = '', authToken }: CounterpartyViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dossier, setDossier] = useState<CounterpartyDossier | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const runLookup = async (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/counterparty/lookup?q=${encodeURIComponent(clean)}`, { headers });
      const data = await res.json();
      if (!data.ok) {
        throw new Error(data.error || 'Такой контрагент не найден в ЕГР РБ. Пожалуйста, введите его 9-значный УНП.');
      }
      setDossier(data.dossier);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Такой контрагент не найден в ЕГР РБ. Пожалуйста, введите его 9-значный УНП.'
      );
      setDossier(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuery.trim()) {
      setQuery(initialQuery);
      runLookup(initialQuery);
    }
  }, [initialQuery]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runLookup(query);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900">Досье контрагента Беларуси (ЕГР и МНС)</h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Проверьте статус компании, историю названий и адресов, сведения о банкротстве и учёте в МНС перед заключением договора.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              ref={inputRef}
              type="text"
              required
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Введите УНП (9 цифр, например 100062666) или название организации..."
              className="w-full pl-10 pr-9 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setError(null);
                  inputRef.current?.focus();
                }}
                aria-label="Очистить поле"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Building2 className="w-4 h-4" />
            {loading ? 'Проверка в ЕГР...' : 'Проверить компанию'}
          </button>
        </form>

        {error && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-950 space-y-1">
            <div className="font-medium">{error}</div>
            <div className="text-xs text-amber-800">
              Поиск по названию в ЕГР работает только по точному наименованию белорусских юрлиц. Для гарантированного результата введите 9 цифр УНП в строку поиска выше.
            </div>
          </div>
        )}
      </div>

      {dossier && (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-6 space-y-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <div className="text-xs font-mono text-slate-500">УНП {dossier.unp}</div>
              <h3 className="text-lg font-semibold text-slate-900 mt-0.5">{dossier.fullName}</h3>
              {dossier.shortName !== dossier.fullName && (
                <div className="text-sm text-slate-600 mt-0.5">{dossier.shortName}</div>
              )}
            </div>
            <div
              className={`text-sm font-semibold ${
                dossier.statusCode === 'active'
                  ? 'text-emerald-700'
                  : dossier.statusCode === 'bankrupt'
                    ? 'text-rose-700'
                    : 'text-amber-700'
              }`}
            >
              {dossier.status}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-500">Дата регистрации</div>
              <div className="mt-1 font-mono text-slate-900">{dossier.regDate}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Регистрирующий орган</div>
              <div className="mt-1 text-slate-900">{dossier.regAuthority}</div>
            </div>
            <div className="sm:col-span-2">
              <div className="text-xs text-slate-500">Юридический адрес</div>
              <div className="mt-1 text-slate-900">{dossier.address}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-200 text-sm">
            <div>
              <div className="text-xs font-medium text-slate-500">Налоговый учёт и задолженность</div>
              <div className="mt-1 text-slate-800">{dossier.taxDebtStatus}</div>
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">Банкротство и ликвидация</div>
              <div className="mt-1 text-slate-800">{dossier.bankruptcyStatus}</div>
            </div>
          </div>

          {(dossier.nameHistory.length > 0 || dossier.addressHistory.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">История наименований</div>
                <div className="space-y-1.5 text-xs text-slate-600">
                  {dossier.nameHistory.map((h, i) => (
                    <div key={i}>
                      <span className="font-mono text-slate-500">{h.date}</span> — {h.value}
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">История адресов</div>
                <div className="space-y-1.5 text-xs text-slate-600">
                  {dossier.addressHistory.map((h, i) => (
                    <div key={i}>
                      <span className="font-mono text-slate-500">{h.date}</span> — {h.value}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="text-xs text-slate-500 pt-2 border-t border-slate-100">{dossier.sourceNote}</div>
        </div>
      )}
    </div>
  );
}
