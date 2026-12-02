import { AlertTriangle, CheckCircle2, Send, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ClientAccount, IssuePriority, IssueReport } from '../types/tender';

interface ReportIssueModalProps {
  open: boolean;
  onClose: () => void;
  defaultSection?: string;
  client?: ClientAccount | null;
  authToken?: string | null;
}

const CATEGORIES = [
  'Проблема с площадкой / парсером',
  'Ошибка в интерфейсе',
  'Некорректные данные закупки',
  'Подписка и оплата',
  'Вход или регистрация',
  'Предложение по улучшению',
];

export function ReportIssueModal({
  open,
  onClose,
  defaultSection = 'Общий раздел',
  client,
  authToken,
}: ReportIssueModalProps) {
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [priority, setPriority] = useState<IssuePriority>('normal');
  const [contact, setContact] = useState('');
  const [section, setSection] = useState(defaultSection);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdIssue, setCreatedIssue] = useState<IssueReport | null>(null);

  useEffect(() => {
    if (!open) return;
    setSection(defaultSection);
    if (client && !contact) {
      setContact(`${client.phone} (${client.email})`);
    }
    setError(null);
  }, [open, defaultSection, client]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/issues', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contact: contact.trim(),
          section: section.trim(),
          category,
          priority,
          description: description.trim(),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; issue?: IssueReport; error?: string };
      if (!res.ok || !data.ok || !data.issue) {
        throw new Error(data.error || 'Не удалось отправить сообщение');
      }
      setCreatedIssue(data.issue);
      setDescription('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка отправки обращения');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    setCreatedIssue(null);
    setError(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <h2 className="text-base font-bold text-slate-900">Сообщить о проблеме</h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            aria-label="Закрыть окно"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {createdIssue ? (
          <div className="p-6 space-y-4">
            <div className="flex items-start gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-sm text-emerald-900">
                <div className="font-semibold">Обращение принято в работу</div>
                <div className="text-xs font-mono text-emerald-800">Номер заявки: {createdIssue.id}</div>
                <p className="text-xs text-emerald-800">
                  Служба поддержки Tender One рассмотрит обращение и свяжется по указанному контакту. Для срочных вопросов: ssrtopix@gmail.com · +375 20 605 7335.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreatedIssue(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full"
              >
                Отправить ещё
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full"
              >
                Закрыть
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {client && (
              <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-800">{client.companyName}</span>
                <span className="font-mono">УНП {client.unp}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Категория</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Срочность</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPriority('normal')}
                    className={`py-2 px-2.5 text-xs font-medium rounded-xl border transition-colors ${
                      priority === 'normal'
                        ? 'bg-blue-50 border-blue-600 text-blue-800'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    Обычная
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriority('high')}
                    className={`py-2 px-2.5 text-xs font-medium rounded-xl border transition-colors ${
                      priority === 'high'
                        ? 'bg-rose-50 border-rose-600 text-rose-800'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    Срочная
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Раздел сайта</label>
                <input
                  type="text"
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="Например: Список закупок"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Контакт для ответа *</label>
                <input
                  type="text"
                  required
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder="+375 (29) ..., email или Telegram"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Что пошло не так? *</label>
              <textarea
                rows={4}
                required
                minLength={5}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Опишите шаги, площадку или ошибку — это поможет быстро её исправить..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {error && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {submitting ? 'Отправка...' : 'Отправить проблему'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
