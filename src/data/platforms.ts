import type { PlatformId, SubscriptionPlanId } from '../types/tender.ts';

export interface PlatformDescriptor {
  id: PlatformId;
  name: string;
  shortName: string;
  domain: string;
  country: 'Беларусь' | 'Россия / СНГ';
  endpoint: string;
  siteUrl: string;
  defaultUrl: string;
  tableName: string;
  format: string;
  category: string;
  presetWord: string;
  searchPlaceholder: string;
}

export const PLATFORMS_REGISTRY: PlatformDescriptor[] = [
  {
    id: 'ppt_butb',
    name: 'БУТБ (ppt.butb.by)',
    shortName: 'БУТБ',
    domain: 'ppt.butb.by',
    country: 'Беларусь',
    endpoint: 'https://ppt.butb.by/PPT-Rest/api/offers/tnved',
    siteUrl: 'https://ppt.butb.by/orderslist/?lang=ru&order_type=offers_substitution',
    defaultUrl: 'https://ppt.butb.by/orderslist/?lang=ru&order_type=offers_substitution',
    tableName: 'platform_tenders_ppt_butb',
    format: 'REST JSON',
    category: 'Импортозамещение · Заявки на продажу',
    presetWord: 'молоко',
    searchPlaceholder: 'Название товара, код ТН ВЭД (10 цифр) или номер заявки БУТБ...',
  },
  {
    id: 'goszakupki',
    name: 'Госзакупки РБ (goszakupki.by)',
    shortName: 'goszakupki.by',
    domain: 'goszakupki.by',
    country: 'Беларусь',
    endpoint: 'https://goszakupki.by/tenders/posted',
    siteUrl: 'https://goszakupki.by/tenders/posted',
    defaultUrl: 'https://goszakupki.by/tenders/posted',
    tableName: 'platform_tenders_goszakupki',
    format: 'HTML / CDP',
    category: 'Государственные закупки РБ',
    presetWord: 'сыр',
    searchPlaceholder: 'Предмет закупки, номер (num), заказчик или УНП (goszakupki.by)...',
  },
  {
    id: 'icetrade',
    name: 'Icetrade (icetrade.by)',
    shortName: 'icetrade.by',
    domain: 'icetrade.by',
    country: 'Беларусь',
    endpoint: 'https://icetrade.by/search/auctions',
    siteUrl: 'https://icetrade.by/search/auctions',
    defaultUrl: 'https://icetrade.by/search/auctions',
    tableName: 'platform_tenders_icetrade',
    format: 'HTML / CDP',
    category: 'Закупки предприятий за счёт собственных средств',
    presetWord: 'молоко',
    searchPlaceholder: 'Предмет закупки, код ОКРБ или номер процедуры auc... (icetrade.by)',
  },
  {
    id: 'gias',
    name: 'ГИАС (gias.by)',
    shortName: 'gias.by',
    domain: 'gias.by',
    country: 'Беларусь',
    endpoint: 'https://gias.by/gias/#/purchase/current',
    siteUrl: 'https://gias.by/gias/#/purchase/current',
    defaultUrl: 'https://gias.by/gias/#/purchase/current',
    tableName: 'platform_tenders_gias',
    format: 'SPA / API / CDP',
    category: 'Государственная информационно-аналитическая система РБ',
    presetWord: 'сыр',
    searchPlaceholder: 'Предмет закупки, номер или заказчик (gias.by)...',
  },
  {
    id: 'ahstep',
    name: 'АХ «Степь» (ahstep.ru)',
    shortName: 'Коммерческие закупки',
    domain: 'ahstep.ru',
    country: 'Россия / СНГ',
    endpoint: 'https://www.ahstep.ru/tender?status=1&page=1',
    siteUrl: 'https://www.ahstep.ru/tender?status=1&page=1',
    defaultUrl: 'https://www.ahstep.ru/tender?status=1&page=1',
    tableName: 'platform_tenders_ahstep',
    format: 'HTML (Cheerio)',
    category: 'Коммерческие закупки · АО Агрохолдинг «СТЕПЬ»',
    presetWord: 'зерно',
    searchPlaceholder: 'Наименование, номер процедуры или период (ahstep.ru)...',
  },
];

export const PLATFORMS_BY_ID: Record<PlatformId, PlatformDescriptor> = PLATFORMS_REGISTRY.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<PlatformId, PlatformDescriptor>
);

export const ALL_PLATFORM_IDS: PlatformId[] = PLATFORMS_REGISTRY.map((p) => p.id);

const PLATFORM_COUNTRY_MAP: Partial<Record<PlatformId, PlatformDescriptor['country']>> = {
  ppt_butb: 'Беларусь',
  goszakupki: 'Беларусь',
  icetrade: 'Беларусь',
  gias: 'Беларусь',
  ahstep: 'Россия / СНГ',
};

export type TenderMarket = 'BY' | 'RF';

export function getTenderMarket(
  platformId: PlatformId,
  budgetCurrency?: string | null,
  region?: string | null
): TenderMarket {
  const registeredCountry = PLATFORM_COUNTRY_MAP[platformId];
  if (registeredCountry === 'Беларусь') return 'BY';
  if (registeredCountry === 'Россия / СНГ') {
    if (budgetCurrency === 'BYN') return 'BY';
    if (region && /беларус|минск|брест|витебск|гомел|гродн|могил/i.test(region)) {
      return 'BY';
    }
    return 'RF';
  }
  return budgetCurrency === 'RUB' ? 'RF' : 'BY';
}

export interface SubscriptionPlanInfo {
  id: SubscriptionPlanId;
  title: string;
  durationLabel: string;
  totalPriceByn: number;
  monthlyEquivalentByn: number;
  badgeText?: string;
  savingsNote: string;
  description: string;
  recommended?: boolean;
}

export const SUBSCRIPTION_PLANS: SubscriptionPlanInfo[] = [
  {
    id: 'month_1',
    title: 'Старт на 1 месяц',
    durationLabel: '1 месяц',
    totalPriceByn: 61,
    monthlyEquivalentByn: 61,
    savingsNote: 'Базовая помесячная оплата · 7 дней бесплатно в начале',
    description: 'Гибкий доступ без долгосрочных обязательств для тестирования и разовых проектов.',
  },
  {
    id: 'month_3',
    title: 'Квартальный на 3 месяца',
    durationLabel: '3 месяца',
    totalPriceByn: 165,
    monthlyEquivalentByn: 55,
    badgeText: 'Выгоднее на 10%',
    savingsNote: 'Дешевле, чем на 1 месяц (55 бел. руб./мес — экономия 18 бел. руб.)',
    description: 'Оптимальный формат для регулярного участия в торгах и командной работы.',
  },
  {
    id: 'year_1',
    title: 'Годовой на 12 месяцев',
    durationLabel: '1 год',
    totalPriceByn: 600,
    monthlyEquivalentByn: 50,
    badgeText: 'Самый выгодный',
    savingsNote: 'На год выходит дешевле всего (50 бел. руб./мес — экономия 132 бел. руб. в год)',
    description: 'Максимальная выгода для отделов продаж и тендерных специалистов на полный год.',
    recommended: true,
  },
];
