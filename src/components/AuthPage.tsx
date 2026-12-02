import { ArrowLeft, Building2, Eye, EyeOff, Lock, Mail, Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SUBSCRIPTION_PLANS } from '../data/platforms';
import type { AuthSessionResponse, ClientAccount, SubscriptionPlanId } from '../types/tender';

interface AuthPageProps {
  initialMode: 'login' | 'register';
  initialPlanId?: SubscriptionPlanId;
  onBackLanding: () => void;
  onOpenReportIssue: () => void;
  onAuthenticated: (
    token: string,
    client: ClientAccount,
    ownerToken?: string,
    staffMember?: { id: string; name: string; role: 'admin' | 'manager' }
  ) => void;
}

export function AuthPage({
  initialMode,
  initialPlanId = 'year_1',
  onBackLanding,
  onOpenReportIssue,
  onAuthenticated,
}: AuthPageProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [planId, setPlanId] = useState<SubscriptionPlanId>(initialPlanId);

  const [unp, setUnp] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regFieldsUnlocked, setRegFieldsUnlocked] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const handleSubmitRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unp: unp.trim(),
          email: email.trim(),
          phone: phone.trim(),
          companyName: companyName.trim(),
          password,
          planId,
        }),
      });
      const data = (await res.json()) as Partial<AuthSessionResponse> & { error?: string };
      if (!res.ok || !data.ok || !data.token || !data.client) {
        throw new Error(data.error || 'Не удалось завершить регистрацию');
      }
      onAuthenticated(data.token, data.client);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка регистрации');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: loginIdentifier.trim(),
          password: loginPassword,
        }),
      });
      const data = (await res.json()) as Partial<AuthSessionResponse> & { error?: string };
      if (!res.ok || !data.ok || !data.token || !data.client) {
        throw new Error(data.error || 'Неверный логин, почта/УНП или пароль');
      }
      onAuthenticated(data.token, data.client, data.isAdmin ? data.ownerToken : undefined, data.staffMember);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка входа');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen gemini-surface flex flex-col">
      <header className="bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackLanding}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            На главную
          </button>

          <span className="text-base font-bold tracking-tight gemini-gradient-text whitespace-nowrap">
            Tender One
          </span>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-full">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`px-3.5 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Вход
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`px-3.5 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Регистрация
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-7 space-y-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          {mode === 'register' ? (
            <form key="register-form" onSubmit={handleSubmitRegister} autoComplete="off" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-lg font-bold text-slate-900">Регистрация клиента</h1>
                <span className="text-xs font-medium text-blue-700">7 дней бесплатно</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">УНП / ИНН *</label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      name="register_company_unp"
                      autoComplete="off"
                      required
                      inputMode="numeric"
                      value={unp}
                      onChange={(e) => setUnp(e.target.value)}
                      placeholder="190000000"
                      className="w-full pl-9 pr-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Телефон *</label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="tel"
                      name="register_company_phone"
                      autoComplete="off"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+375 (29) 123-45-67"
                      className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Электронная почта *</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="email"
                    name="register_company_email"
                    autoComplete="off"
                    readOnly={!regFieldsUnlocked}
                    onFocus={(e) => {
                      e.currentTarget.readOnly = false;
                      setRegFieldsUnlocked(true);
                    }}
                    onPointerDown={() => setRegFieldsUnlocked(true)}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="zakupki@company.by"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Название компании</label>
                <input
                  type="text"
                  name="register_company_title"
                  autoComplete="off"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Необязательно"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Пароль (от 6 символов) *</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="register_company_secret"
                    autoComplete="new-password"
                    readOnly={!regFieldsUnlocked}
                    onFocus={(e) => {
                      e.currentTarget.readOnly = false;
                      setRegFieldsUnlocked(true);
                    }}
                    onPointerDown={() => setRegFieldsUnlocked(true)}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Минимум 6 символов"
                    className="w-full pl-9 pr-10 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="p-1 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2"
                    aria-label="Показать или скрыть пароль"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Тариф после пробного периода</label>
                <div className="grid grid-cols-3 gap-2">
                  {SUBSCRIPTION_PLANS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPlanId(p.id)}
                      className={`p-2 rounded-xl border text-left transition-colors ${
                        planId === p.id
                          ? 'bg-blue-50 border-blue-600 text-blue-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-[11px] font-semibold">{p.durationLabel}</div>
                      <div className="text-xs font-mono font-bold mt-0.5">{p.totalPriceByn} BYN</div>
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Создание аккаунта...' : 'Зарегистрироваться'}
              </button>
            </form>
          ) : (
            <form key="login-form" onSubmit={handleSubmitLogin} autoComplete="off" className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h1 className="text-lg font-bold text-slate-900">Вход в сервис</h1>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Логин, почта или УНП</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    name="signin_identifier"
                    autoComplete="off"
                    required
                    value={loginIdentifier}
                    onChange={(e) => setLoginIdentifier(e.target.value)}
                    placeholder="УНП, почта или логин"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Пароль</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Введите пароль"
                    className="w-full pl-9 pr-10 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="p-1 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2"
                    aria-label="Показать или скрыть пароль"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {error}
                </div>
              )}

              <div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full disabled:opacity-50 transition-colors"
                >
                  {submitting ? 'Вход...' : 'Войти'}
                </button>
              </div>
            </form>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <button type="button" onClick={onOpenReportIssue} className="hover:text-slate-900 underline">
              Сообщить о проблеме
            </button>
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError(null);
              }}
              className="hover:text-slate-900 font-medium"
            >
              {mode === 'login' ? 'Нет аккаунта? Регистрация' : 'Уже есть аккаунт? Вход'}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
