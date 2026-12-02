import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Mail,
  MapPin,
  Phone,
  Send,
} from 'lucide-react';
import { useState } from 'react';
import { SUBSCRIPTION_PLANS } from '../data/platforms';
import type { ClientAccount, SubscriptionPlanId } from '../types/tender';
import { ProcurementMap } from './ProcurementMap';

interface LandingPageProps {
  currentClient: ClientAccount | null;
  onGoAuth: (mode: 'login' | 'register', preselectedPlan?: SubscriptionPlanId) => void;
  onEnterWorkspace: () => void;
  onOpenReportIssue: () => void;
}

const ADVANTAGES = [
  {
    num: '01.',
    title: 'Единый рабочий кабинет для тендеров РБ и СНГ',
    desc: 'Tender One объединяет поиск закупок, фильтрацию, контроль дедлайнов и прямые ссылки на процедуры в одной стандартизированной таблице.',
  },
  {
    num: '02.',
    title: 'Морфологический поиск и персональные фильтры',
    desc: 'Умный словарь учитывает регистр, замену «ё» на «е», окончания и стоп-слова. Совпадения подсвечиваются прямо в названии и описании каждой закупки.',
  },
  {
    num: '03.',
    title: 'Чтение DOCX, XLSX и PDF и проверка по УНП',
    desc: 'Встроенный просмотрщик документации позволяет искать спецификации внутри приложенных файлов без скачивания, а досье контрагента проверяет статус организации через ЕГР и МНС.',
  },
  {
    num: '04.',
    title: 'Автообновление, подборка новых торгов и команда',
    desc: 'Фоновый мониторинг складывает все впервые появившиеся объявления в отдельную таблицу «Подборка за время отсутствия», а статусы участия и комментарии сохраняются в базе данных клиента.',
  },
];

const SEARCH_PIPELINE_STEPS = [
  {
    step: 'Шаг 01',
    title: 'Настройка словаря, ОКРБ и стоп-слов',
    detail:
      'Вы формируете персональный словарь ключевых слов, исключения, коды ОКРБ и список целевых УНП.',
  },
  {
    step: 'Шаг 02',
    title: 'Потоковый сбор и фильтрация закупок',
    detail:
      'Сервер Tender One последовательно обрабатывает подключённые источники и в реальном времени передаёт найденные объявления прямо в вашу таблицу.',
  },
  {
    step: 'Шаг 03',
    title: 'Морфология, досье по УНП и разбор файлов',
    detail:
      'Каждое объявление проверяется по словоформам и стоп-словам; прямо в карточке лота можно открыть вложенные DOCX, XLSX, PDF и проверить заказчика через ЕГР РБ и МНС.',
  },
  {
    step: 'Шаг 04',
    title: 'Фоновый мониторинг и командная воронка',
    detail:
      'С интервалом от 1 до 20 минут сервис догружает свежие торги в подборку новинок, а менеджеры распределяют лоты по этапам («Изучаем» → «Готовим» → «Подали» → «Выиграли»).',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Какие главные тенденции на рынке госзакупок Беларуси и СНГ сегодня?',
    a: 'Государственные и корпоративные процедуры всё активнее переходят в цифровой формат, а сроки между публикацией приглашения и подачей предложений становятся всё короче. Выигрывает тот поставщик, который первым увидел запрос и успел подготовить спецификацию.',
  },
  {
    q: 'Как устроена работа с несколькими источниками закупок в Tender One?',
    a: 'В кабинете вы сами настраиваете словарь ключевых слов, фильтры поставок и активные площадки. Все подходящие объявления собираются в единую таблицу с разделением рынков РБ и РФ и прямыми ссылками на процедуры.',
  },
  {
    q: 'Почему поиск по словарю с морфологией и кодами ОКРБ лучше обычного поиска?',
    a: 'Стандартный поиск на торговых сайтах часто пропускает лоты из-за разных падежей, опечаток, буквы «ё» или нестандартных сокращений в заголовке. Tender One проверяет словоформы, исключает ненужные товары по вашим стоп-словам, учитывает коды ОКРБ и умеет искать ключевые фразы прямо внутри прикреплённых файлов DOCX, XLSX и PDF.',
  },
  {
    q: 'Как сервис защищает от ненадёжных заказчиков и срывов оплаты?',
    a: 'Из любой карточки закупки в 1 клик открывается раздел «Проверка по УНП». Tender One запрашивает сведения о контрагенте через ЕГР РБ и реестры МНС: статус компании (действующая, ликвидация, банкротство), дату регистрации, историю переименований, смену адресов и информацию о задолженности перед бюджетом.',
  },
  {
    q: 'Как начать работу с Tender One и протестировать сервис?',
    a: 'Зарегистрируйте аккаунт компании по УНП и получите 7 дней бесплатного полнофункционального доступа к фильтрам, словарю, разбору документации, проверке по УНП и командной базе.',
  },
];

export function LandingPage({
  currentClient,
  onGoAuth,
  onEnterWorkspace,
  onOpenReportIssue,
}: LandingPageProps) {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [sourcesImgFailed, setSourcesImgFailed] = useState(false);

  // FAQ accordion state
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  // Contact form state
  const [contactName, setContactName] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactSending, setContactSending] = useState(false);
  const [contactSent, setContactSent] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    if (!contactName.trim() || !contactInfo.trim()) {
      setContactError('Укажите имя и телефон или почту.');
      return;
    }
    setContactSending(true);
    try {
      const res = await fetch('/api/contact-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: contactName.trim(),
          contact: contactInfo.trim(),
          message: contactMessage.trim(),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Не удалось отправить заявку');
      }
      setContactSent(true);
      setContactName('');
      setContactInfo('');
      setContactMessage('');
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Ошибка отправки');
    } finally {
      setContactSending(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col gemini-surface text-slate-900">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <span className="gemini-gradient-text">Tender One</span>
          </a>

          <nav
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
            aria-label="Навигация по сайту"
          >
            <a href="#advantages" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Возможности
            </a>
            <a href="#map" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Карта
            </a>
            <a href="#pricing" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Тарифы
            </a>
            <a href="#faq" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Вопросы
            </a>
            <a href="#contacts" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Контакты
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {currentClient ? (
              <button
                type="button"
                onClick={onEnterWorkspace}
                className="px-4 py-2 text-xs sm:text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-full transition-colors whitespace-nowrap shrink-0"
              >
                Открыть кабинет
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onGoAuth('login')}
                  className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-full transition-colors whitespace-nowrap shrink-0"
                >
                  Вход
                </button>
                <button
                  type="button"
                  onClick={() => onGoAuth('register')}
                  className="px-4 py-2 text-xs sm:text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-full transition-colors whitespace-nowrap shrink-0"
                >
                  Регистрация
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-12 pb-14 lg:pt-20 lg:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
              <p className="text-xs sm:text-sm font-medium text-blue-700">
                Мониторинг госзакупок Беларуси и коммерческих тендеров СНГ · 7 дней бесплатно
              </p>
              <h1
                className="font-bold tracking-tight text-slate-900 leading-[1.12]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
              >
                Все закупки и тендеры{' '}
                <span className="gemini-gradient-text">РБ и СНГ</span> в одном окне
              </h1>
              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
                Tender One помогает искать закупки по вашему словарю и кодам ОКРБ, проверять заказчиков по УНП и вести
                командную работу по тендерам в собственной базе данных.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {currentClient ? (
                  <button
                    type="button"
                    onClick={onEnterWorkspace}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full transition-colors whitespace-nowrap shrink-0"
                  >
                    Перейти в рабочий кабинет
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onGoAuth('register', 'year_1')}
                      className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full transition-colors whitespace-nowrap shrink-0"
                    >
                      Попробовать 7 дней бесплатно
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onGoAuth('login')}
                      className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-full transition-colors whitespace-nowrap shrink-0"
                    >
                      Войти в кабинет
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="h-full min-h-[260px] rounded-2xl border border-slate-200 bg-white overflow-hidden">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_tender_workspace_1795434928896.jpg"
                    alt="Абстрактная стеклянная композиция Tender One"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full min-h-[260px] bg-gradient-to-br from-blue-50 via-white to-indigo-50 flex flex-col justify-center p-8">
                    <div className="text-lg font-semibold text-slate-900">Tender One</div>
                    <p className="text-sm text-slate-600 mt-2">
                      Мониторинг закупок, мгновенный разбор документов и командный учёт.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 4-Column Metric Strip */}
          <div className="mt-10 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900">РБ и РФ</div>
              <div className="text-xs sm:text-sm text-slate-600 mt-1">Поддержка рынков Беларуси и СНГ</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900">7 дней</div>
              <div className="text-xs sm:text-sm text-slate-600 mt-1">Бесплатного доступа после регистрации</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-blue-600">50 BYN</div>
              <div className="text-xs sm:text-sm text-slate-600 mt-1">Минимальная цена в месяц при годовой оплате</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900">1–20 мин</div>
              <div className="text-xs sm:text-sm text-slate-600 mt-1">Настраиваемое автообновление новых лотов</div>
            </div>
          </div>
        </section>

        {/* Advantages + Search Pipeline Walkthrough */}
        <section id="advantages" className="bg-white border-y border-slate-200/80 py-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-14">
            <div className="space-y-8">
              <div className="max-w-2xl space-y-2">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  Преимущества платформы Tender One
                </h2>
                <p className="text-sm sm:text-base text-slate-600">
                  Создано для ежедневной работы отдела продаж и тендерных специалистов без лишних вкладок и ручной рутины.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
                <div className="lg:col-span-5">
                  <div className="h-full min-h-[280px] rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
                    {!sourcesImgFailed ? (
                      <img
                        src="/src/assets/images/sources_convergence_prism_1795434929350.jpg"
                        alt="Конвергенция торговых площадок в Tender One"
                        referrerPolicy="no-referrer"
                        onError={() => setSourcesImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="p-8 flex items-center justify-center h-full text-sm text-slate-600">
                        Потоковая агрегация закупок в единую базу
                      </div>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {ADVANTAGES.map((item) => (
                    <div
                      key={item.num}
                      className="p-5 rounded-2xl border border-slate-200 bg-[#F8FAFD] flex flex-col justify-between space-y-2.5"
                    >
                      <div className="space-y-2">
                        <div className="text-xs font-mono font-semibold text-blue-700">{item.num}</div>
                        <h3 className="text-base font-semibold text-slate-900 leading-snug">{item.title}</h3>
                        <p className="text-sm text-slate-600 leading-relaxed">{item.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* How Search Works */}
            <div id="how-it-works" className="pt-10 border-t border-slate-200/80 space-y-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="max-w-2xl space-y-2">
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                    Как работает поиск тендеров и закупок в сервисе
                  </h2>
                  <p className="text-sm sm:text-base text-slate-600">
                    От настройки собственного словаря и кодов ОКРБ до потоковой фильтрации и командной воронки участия.
                  </p>
                </div>
                {!currentClient && (
                  <button
                    type="button"
                    onClick={() => onGoAuth('register', 'year_1')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    Попробовать 7 дней бесплатно
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {SEARCH_PIPELINE_STEPS.map((item) => (
                  <div
                    key={item.step}
                    className="p-5 rounded-2xl border border-slate-200 bg-[#F8FAFD] space-y-2.5"
                  >
                    <div className="text-xs font-mono font-semibold text-blue-700">{item.step}</div>
                    <h3 className="text-sm font-bold text-slate-900 leading-snug">{item.title}</h3>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Interactive Procurement Map Section */}
        <section id="map" className="max-w-6xl mx-auto px-4 sm:px-6 pt-16 pb-6 space-y-8">
          <div className="max-w-3xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Интерактивная карта закупок Беларуси и СНГ
            </h2>
            <p className="text-sm sm:text-base text-slate-600">
              Нажмите на любую область Беларуси или регион России, чтобы увидеть активные площадки и ключевые направления поставок. В личном кабинете карта в реальном времени показывает найденные лоты и бюджеты.
            </p>
          </div>

          <ProcurementMap
            mode="landing"
            onGoAuth={(mode) => onGoAuth(mode)}
          />
        </section>

        {/* Pricing Section */}
        <section id="pricing" className="bg-white border-y border-slate-200/80 py-16 mt-10">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Прозрачные тарифы · 7 дней бесплатно
              </h2>
              <p className="text-sm sm:text-base text-slate-600">
                Все новые клиенты получают полный доступ ко всем разделам сервиса на 7 дней бесплатно сразу после
                регистрации. Выберите удобный период подписки:
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
              {SUBSCRIPTION_PLANS.map((plan) => (
                <div
                  key={plan.id}
                  className={`rounded-2xl p-6 flex flex-col justify-between transition-colors ${
                    plan.recommended
                      ? 'bg-gradient-to-b from-blue-50/80 to-white border-2 border-blue-600'
                      : 'bg-[#F8FAFD] border border-slate-200'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-lg font-bold text-slate-900">{plan.durationLabel}</h3>
                      {plan.badgeText && (
                        <span
                          className={`text-xs font-semibold ${
                            plan.recommended ? 'text-blue-700' : 'text-emerald-700'
                          }`}
                        >
                          {plan.badgeText}
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-3xl sm:text-4xl font-bold font-mono tabular-nums text-slate-900">
                          {plan.totalPriceByn}
                        </span>
                        <span className="text-sm font-medium text-slate-600">бел. руб.</span>
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-500 mt-1">
                        ≈ {plan.monthlyEquivalentByn} бел. руб. / мес
                      </div>
                    </div>

                    <p
                      className={`text-xs font-medium leading-relaxed ${
                        plan.recommended ? 'text-blue-800' : 'text-emerald-800'
                      }`}
                    >
                      {plan.savingsNote}
                    </p>

                    <p className="text-sm text-slate-600 leading-relaxed">{plan.description}</p>

                    <ul className="space-y-2 pt-2 border-t border-slate-200/80 text-xs text-slate-700">
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        Доступ ко всем инструментам мониторинга
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        Персональная база словаря, фильтров и этапов
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        Подборка новых торгов и выгрузка в Excel
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        Первые 7 дней — бесплатно
                      </li>
                    </ul>
                  </div>

                  <div className="pt-6">
                    <button
                      type="button"
                      onClick={() => (currentClient ? onEnterWorkspace() : onGoAuth('register', plan.id))}
                      className={`w-full py-2.5 px-4 rounded-full text-sm font-semibold transition-colors whitespace-nowrap ${
                        plan.recommended
                          ? 'bg-blue-600 hover:bg-blue-700 text-white'
                          : 'bg-white border border-slate-300 hover:bg-slate-100 text-slate-900'
                      }`}
                    >
                      {currentClient ? 'Перейти в кабинет' : 'Выбрать · 7 дней бесплатно'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ Section: Procurement Trends in Belarus & Why Tender One */}
        <section id="faq" className="max-w-6xl mx-auto px-4 sm:px-6 py-16 space-y-8">
          <div className="max-w-3xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Частые вопросы о госзакупках Беларуси, тенденциях и Tender One
            </h2>
            <p className="text-sm sm:text-base text-slate-600">
              Как меняется рынок закупок РБ и СНГ и почему автоматический мониторинг окупается с первого выигранного лота.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-200 overflow-hidden">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaqIndex === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                    className="w-full px-5 sm:px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <span className="text-sm sm:text-base font-semibold text-slate-900">{item.q}</span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-blue-600' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 sm:px-6 pb-5 text-sm text-slate-600 leading-relaxed max-w-4xl">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Contacts Section */}
        <section id="contacts" className="bg-white border-t border-slate-200/80 py-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-5">
              <div className="space-y-2">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">Контактная информация</h2>
                <p className="text-sm text-slate-600">
                  Свяжитесь с нами по телефону или электронной почте по вопросам подключения, тарифов и настройки поиска.
                </p>
              </div>

              <div className="bg-[#F8FAFD] border border-slate-200 rounded-2xl p-6 space-y-4 text-sm">
                <div className="flex items-start gap-3">
                  <Phone className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs text-slate-500">Телефон</div>
                    <a
                      href="tel:+375206057335"
                      className="font-mono font-medium text-slate-900 hover:text-blue-700 transition-colors"
                    >
                      +375 20 605 7335
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Mail className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs text-slate-500">Электронная почта</div>
                    <a
                      href="mailto:ssrtopix@gmail.com"
                      className="font-mono font-medium text-slate-900 hover:text-blue-700 transition-colors"
                    >
                      ssrtopix@gmail.com
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <MapPin className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs text-slate-500">График работы</div>
                    <div className="text-slate-900">Пн–Пт: 09:00 – 18:00</div>
                    <div className="text-xs text-slate-500 mt-0.5">Республика Беларусь и страны СНГ</div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200/80">
                  <button
                    type="button"
                    onClick={onOpenReportIssue}
                    className="inline-flex items-center gap-2 text-xs font-semibold text-amber-700 hover:text-amber-800"
                  >
                    <AlertTriangle className="w-4 h-4" />
                    Обнаружили сбой? Сообщить о проблеме
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-[#F8FAFD] border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Задать вопрос или запросить подключение</h3>
                <p className="text-sm text-slate-600 mt-0.5">
                  Оставьте ваши контакты и вопрос — мы свяжемся с вами в рабочее время.
                </p>
              </div>

              {contactSent ? (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-900 space-y-2">
                  <div className="font-semibold">Заявка отправлена и сохранена!</div>
                  <p className="text-xs text-emerald-800">Мы свяжемся с вами в рабочее время по указанному контакту.</p>
                  <button
                    type="button"
                    onClick={() => setContactSent(false)}
                    className="text-xs font-medium underline"
                  >
                    Отправить ещё одно сообщение
                  </button>
                </div>
              ) : (
                <form onSubmit={handleContactSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Ваше имя</label>
                      <input
                        type="text"
                        required
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="Алексей"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Телефон или почта</label>
                      <input
                        type="text"
                        required
                        value={contactInfo}
                        onChange={(e) => setContactInfo(e.target.value)}
                        placeholder="+375 (29) 123-45-67"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Сообщение</label>
                    <textarea
                      rows={3}
                      value={contactMessage}
                      onChange={(e) => setContactMessage(e.target.value)}
                      placeholder="Интересует подключение отдела закупок и настройка площадок..."
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  {contactError && (
                    <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                      {contactError}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={contactSending}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-full disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <Send className="w-4 h-4" />
                    {contactSending ? 'Отправка...' : 'Отправить заявку'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <div className="font-semibold text-slate-800">Tender One · {new Date().getFullYear()}</div>
          <div className="flex flex-wrap items-center gap-4">
            <a href="#how-it-works" className="hover:text-slate-900">Как работает</a>
            <a href="#map" className="hover:text-slate-900">Карта закупок</a>
            <a href="#pricing" className="hover:text-slate-900">Тарифы</a>
            <a href="#faq" className="hover:text-slate-900">Вопросы (FAQ)</a>
            <a href="#contacts" className="hover:text-slate-900">Контакты</a>
            <button type="button" onClick={onOpenReportIssue} className="text-amber-700 hover:text-amber-900 font-medium">
              Сообщить о проблеме
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a href="mailto:ssrtopix@gmail.com" className="hover:text-slate-900 font-mono">
              ssrtopix@gmail.com
            </a>
            <span aria-hidden="true">·</span>
            <a href="tel:+375206057335" className="hover:text-slate-900 font-mono">
              +375 20 605 7335
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
