import { Check, Copy, Eye, EyeOff, KeyRound, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { TeamMember, TenderItem, TenderWorkflowMeta } from '../types/tender';
import { STAGE_META } from './TenderTable';

interface TeamViewProps {
  authToken: string;
  team: TeamMember[];
  activeUser: TeamMember;
  workflow: Record<string, TenderWorkflowMeta>;
  tenders: TenderItem[];
  onChangeTeam: (next: TeamMember[]) => void;
  onSelectTender: (t: TenderItem) => void;
}

export function TeamView({
  authToken,
  team,
  activeUser,
  workflow,
  tenders,
  onChangeTeam,
  onSelectTender,
}: TeamViewProps) {
  const [name, setName] = useState('');
  const [position, setPosition] = useState('');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<'admin' | 'manager'>('manager');
  const [fieldsUnlocked, setFieldsUnlocked] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createdCredentials, setCreatedCredentials] = useState<{
    name: string;
    login: string;
    password: string;
    role: 'admin' | 'manager';
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreatedCredentials(null);

    if (!name.trim()) {
      setError('Укажите ФИО или имя сотрудника.');
      return;
    }
    if (login.trim().length < 3 || /\s/.test(login.trim())) {
      setError('Логин должен содержать минимум 3 символа без пробелов.');
      return;
    }
    if (password.length < 6) {
      setError('Пароль сотрудника должен быть не короче 6 символов.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/team/members', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          position: position.trim() || 'Специалист по закупкам',
          login: login.trim(),
          password,
          role,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        team?: TeamMember[];
        error?: string;
      };
      if (!res.ok || !data.ok || !Array.isArray(data.team)) {
        throw new Error(data.error || 'Не удалось добавить сотрудника');
      }

      onChangeTeam(data.team);
      setCreatedCredentials({
        name: name.trim(),
        login: login.trim().toLowerCase(),
        password,
        role,
      });
      setName('');
      setPosition('');
      setLogin('');
      setPassword('');
      setRole('manager');
      setFieldsUnlocked(false);
      setCopied(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка добавления сотрудника');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteMember = async (memberId: string) => {
    setError(null);
    setDeletingId(memberId);
    try {
      const res = await fetch(`/api/team/members/${encodeURIComponent(memberId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
      });
      const data = (await res.json()) as { ok?: boolean; team?: TeamMember[]; error?: string };
      if (!res.ok || !data.ok || !Array.isArray(data.team)) {
        throw new Error(data.error || 'Не удалось удалить сотрудника');
      }
      onChangeTeam(data.team);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка удаления сотрудника');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyCredentials = () => {
    if (!createdCredentials) return;
    const text = `Доступ в Tender One\nЛогин: ${createdCredentials.login}\nПароль: ${createdCredentials.password}`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
  };

  const activeWorkTenders = tenders.filter((t) => {
    const wf = workflow[t.id];
    return wf && (wf.saved || wf.stage !== 'none');
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-slate-900">Сотрудники компании</h2>
              <p className="text-sm text-slate-600 mt-0.5">
                Добавьте сотрудника и задайте ему личный логин и пароль для входа. Все сотрудники и администратор работают с едиными фильтрами и закупками на равных правах — раздел «Подписка и чеки» виден только администратору.
              </p>
            </div>

            {activeUser.role === 'admin' && (
              <form onSubmit={handleAddMember} autoComplete="off" className="space-y-3 pt-3 border-t border-slate-100">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">ФИО сотрудника *</label>
                    <input
                      type="text"
                      name="staff_member_fullname_new"
                      autoComplete="off"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Иванов Сергей"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Должность</label>
                    <input
                      type="text"
                      name="staff_member_position_new"
                      autoComplete="off"
                      value={position}
                      onChange={(e) => setPosition(e.target.value)}
                      placeholder="Менеджер по тендерам"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Логин для входа *</label>
                    <input
                      type="text"
                      name="staff_member_login_new"
                      autoComplete="off"
                      readOnly={!fieldsUnlocked}
                      onFocus={(e) => {
                        e.currentTarget.readOnly = false;
                        setFieldsUnlocked(true);
                      }}
                      onPointerDown={() => setFieldsUnlocked(true)}
                      required
                      value={login}
                      onChange={(e) => setLogin(e.target.value)}
                      placeholder="ivanov@company.by"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Пароль (от 6 симв.) *</label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        name="staff_member_secret_new"
                        autoComplete="new-password"
                        readOnly={!fieldsUnlocked}
                        onFocus={(e) => {
                          e.currentTarget.readOnly = false;
                          setFieldsUnlocked(true);
                        }}
                        onPointerDown={() => setFieldsUnlocked(true)}
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Минимум 6 символов"
                        className="w-full pl-3 pr-9 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="p-1 text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2"
                        aria-label="Показать или скрыть пароль"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Роль</label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as 'admin' | 'manager')}
                      className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    >
                      <option value="manager">Сотрудник</option>
                      <option value="admin">Администратор</option>
                    </select>
                  </div>
                </div>

                {error && (
                  <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                    {error}
                  </div>
                )}

                {createdCredentials && (
                  <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5" />
                        Сотрудник «{createdCredentials.name}» добавлен — передайте ему данные для входа:
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyCredentials}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg transition-colors"
                      >
                        {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copied ? 'Скопировано' : 'Скопировать'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono text-emerald-950 bg-white/80 rounded-lg p-2.5 border border-emerald-200/80">
                      <div>
                        <span className="text-emerald-700 font-sans">Логин: </span>
                        {createdCredentials.login}
                      </div>
                      <div>
                        <span className="text-emerald-700 font-sans">Пароль: </span>
                        {createdCredentials.password}
                      </div>
                    </div>
                    <div className="text-[11px] text-emerald-800">
                      {createdCredentials.role === 'manager'
                        ? 'Роль «Сотрудник»: полный доступ к закупкам, фильтрам и карте; раздел подписок и чеков скрыт.'
                        : 'Роль «Администратор»: полный доступ ко всем разделам компании, включая подписки и чеки.'}
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center justify-center gap-1.5 px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-full hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    {submitting ? 'Создание...' : 'Создать сотрудника'}
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
              {team.map((m) => (
                <div key={m.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm bg-white">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900">
                      {m.name}{' '}
                      <span
                        className={`text-xs font-normal ${
                          m.role === 'admin' ? 'text-blue-700' : 'text-slate-500'
                        }`}
                      >
                        · {m.role === 'admin' ? 'Администратор (с доступом к оплате)' : 'Сотрудник (без подписок и чеков)'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {m.position}
                      {(activeUser.role === 'admin' || m.id === activeUser.id) && (m.login || m.email) && (
                        <>
                          {' · Логин: '}
                          <span className="font-mono text-slate-700">{m.login || m.email}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {activeUser.role === 'admin' && team.length > 1 && m.id !== activeUser.id && m.id !== 'usr-admin' && (
                    <button
                      type="button"
                      disabled={deletingId === m.id}
                      onClick={() => void handleDeleteMember(m.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-700 rounded-lg hover:bg-rose-50 disabled:opacity-40 transition-colors shrink-0"
                      aria-label="Удалить сотрудника"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <h3 className="text-base font-semibold text-slate-900">Закупки в работе у команды</h3>
            {activeWorkTenders.length === 0 ? (
              <p className="text-sm text-slate-500">
                Отметьте этап работы или сохраните закупку в очереди, чтобы коллеги видели прогресс.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                {activeWorkTenders.slice(0, 10).map((t) => {
                  const wf = workflow[t.id];
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelectTender(t)}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 transition-colors bg-white"
                    >
                      <div className="text-sm font-medium text-slate-900 line-clamp-1">{t.title}</div>
                      <div className="mt-0.5 flex items-center justify-between text-xs">
                        <span className={STAGE_META[wf.stage].colorClass}>{STAGE_META[wf.stage].label}</span>
                        <span className="text-slate-500">{wf.updatedBy}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <h3 className="text-sm font-semibold text-slate-900">Равные права в рабочем кабинете</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Сотрудники компании входят через стандартное окно «Вход» по выданному логину и паролю. Они видят все общие фильтры, словарь ключевых слов, карту закупок и отметку этапов наравне с администратором, но не имеют доступа к финансовым чекам и управлению подпиской.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
