import { useMemo, useState } from 'react';
import { getTenderMarket } from '../data/platforms';
import type { PlatformId, TenderItem, TenderWorkflowMeta } from '../types/tender';

export type MapRegionId =
  | 'by_minsk_city'
  | 'by_minsk_obl'
  | 'by_brest'
  | 'by_vitebsk'
  | 'by_gomel'
  | 'by_grodno'
  | 'by_mogilev'
  | 'ru_cfo'
  | 'ru_szfo'
  | 'ru_ufo_south'
  | 'ru_pfo'
  | 'ru_east';

export type MapVisualMetric = 'goods' | 'price' | 'suppliers';

export interface MapRegionDefinition {
  id: MapRegionId;
  name: string;
  shortName: string;
  market: 'BY' | 'RF';
  centerLabel: string;
  svgPath: string;
  labelX: number;
  labelY: number;
  platforms: PlatformId[];
  focusIndustries: string[];
  landingEstimateCount: number;
  landingHighlight: string;
}

export const MAP_REGIONS: MapRegionDefinition[] = [
  {
    id: 'by_vitebsk',
    name: 'Витебская область',
    shortName: 'Витебск',
    market: 'BY',
    centerLabel: 'Витебск · Орша · Полоцк',
    svgPath: 'M 142 36 L 238 28 L 288 64 L 274 114 L 194 118 L 136 96 Z',
    labelX: 212,
    labelY: 75,
    platforms: ['ppt_butb', 'goszakupki', 'icetrade', 'gias'],
    focusIndustries: ['Производственные и торговые предприятия', 'Импортозамещение и поставки'],
    landingEstimateCount: 0,
    landingHighlight: 'Региональный мониторинг закупок Витебской области.',
  },
  {
    id: 'by_grodno',
    name: 'Гродненская область',
    shortName: 'Гродно',
    market: 'BY',
    centerLabel: 'Гродно · Лида · Волковыск',
    svgPath: 'M 42 126 L 136 96 L 148 156 L 116 206 L 56 204 L 30 162 Z',
    labelX: 88,
    labelY: 158,
    platforms: ['ppt_butb', 'goszakupki', 'icetrade', 'gias'],
    focusIndustries: ['Пищевая и перерабатывающая промышленность', 'Строительство и промышленные поставки'],
    landingEstimateCount: 0,
    landingHighlight: 'Отслеживание закупок и позиций предприятий Гродненской области.',
  },
  {
    id: 'by_minsk_obl',
    name: 'Минская область',
    shortName: 'Минская обл.',
    market: 'BY',
    centerLabel: 'Борисов · Солигорск · Слуцк',
    svgPath: 'M 136 96 L 194 118 L 216 176 L 196 226 L 134 226 L 116 206 L 148 156 Z',
    labelX: 165,
    labelY: 132,
    platforms: ['ppt_butb', 'goszakupki', 'icetrade', 'gias'],
    focusIndustries: ['Промышленные предприятия и комбинаты', 'Региональные и отраслевые поставки'],
    landingEstimateCount: 0,
    landingHighlight: 'Мониторинг закупок и предложений поставщиков Минской области.',
  },
  {
    id: 'by_minsk_city',
    name: 'г. Минск',
    shortName: 'Минск',
    market: 'BY',
    centerLabel: 'Столичный узел',
    svgPath: 'M 150 162 A 18 18 0 1 0 186 162 A 18 18 0 1 0 150 162 Z',
    labelX: 168,
    labelY: 192,
    platforms: ['ppt_butb', 'goszakupki', 'icetrade', 'gias'],
    focusIndustries: ['Импортозамещение и промышленная продукция', 'Государственные и биржевые закупки'],
    landingEstimateCount: 0,
    landingHighlight: 'Заявки и тендеры по г. Минску со всех площадок.',
  },
  {
    id: 'by_mogilev',
    name: 'Могилёвская область',
    shortName: 'Могилёв',
    market: 'BY',
    centerLabel: 'Могилёв · Бобруйск · Горки',
    svgPath: 'M 194 118 L 274 114 L 308 152 L 290 212 L 220 218 L 196 226 L 216 176 Z',
    labelX: 254,
    labelY: 168,
    platforms: ['ppt_butb', 'goszakupki', 'icetrade', 'gias'],
    focusIndustries: ['Химическая и перерабатывающая отрасль', 'Упаковка, оборудование и расходники'],
    landingEstimateCount: 0,
    landingHighlight: 'Мониторинг тендеров и предложений в Могилёвской области.',
  },
  {
    id: 'by_brest',
    name: 'Брестская область',
    shortName: 'Брест',
    market: 'BY',
    centerLabel: 'Брест · Барановичи · Пинск',
    svgPath: 'M 34 204 L 116 206 L 134 226 L 154 276 L 82 292 L 24 274 Z',
    labelX: 88,
    labelY: 252,
    platforms: ['ppt_butb', 'goszakupki', 'icetrade', 'gias'],
    focusIndustries: ['Производство и переработка', 'Транспорт, логистика и оборудование'],
    landingEstimateCount: 0,
    landingHighlight: 'Отслеживание закупок и предложений в Брестском регионе.',
  },
  {
    id: 'by_gomel',
    name: 'Гомельская область',
    shortName: 'Гомель',
    market: 'BY',
    centerLabel: 'Гомель · Мозырь · Жлобин',
    svgPath: 'M 134 226 L 196 226 L 220 218 L 290 212 L 302 276 L 222 308 L 154 276 Z',
    labelX: 224,
    labelY: 264,
    platforms: ['ppt_butb', 'goszakupki', 'icetrade', 'gias'],
    focusIndustries: ['Промышленность и энергетика', 'Технические поставки и СИЗ'],
    landingEstimateCount: 0,
    landingHighlight: 'Закупки промышленных и торговых предприятий Гомельской области.',
  },
  {
    id: 'ru_szfo',
    name: 'Северо-Запад РФ (СПб и СЗФО)',
    shortName: 'СЗФО / СПб',
    market: 'RF',
    centerLabel: 'Санкт-Петербург · Вологда · Калининград',
    svgPath: 'M 338 26 L 520 22 L 548 88 L 418 112 L 326 88 Z',
    labelX: 438,
    labelY: 68,
    platforms: [],
    focusIndustries: ['Промышленный и портовый кластер', 'Коммерческие B2B-поставки'],
    landingEstimateCount: 0,
    landingHighlight: 'Отслеживание закупок компаний Северо-Западного федерального округа.',
  },
  {
    id: 'ru_cfo',
    name: 'Центральный ФО (Москва и ЦФО)',
    shortName: 'Москва и ЦФО',
    market: 'RF',
    centerLabel: 'Москва · Воронеж · Белгород · Брянск',
    svgPath: 'M 326 88 L 418 112 L 494 114 L 512 188 L 368 202 L 324 148 Z',
    labelX: 420,
    labelY: 154,
    platforms: [],
    focusIndustries: ['Корпоративные и коммерческие торги', 'Оптовые и производственные поставки'],
    landingEstimateCount: 0,
    landingHighlight: 'Мониторинг коммерческих закупок заказчиков Центрального федерального округа.',
  },
  {
    id: 'ru_pfo',
    name: 'Поволжье и Киров (ПФО)',
    shortName: 'ПФО / Киров',
    market: 'RF',
    centerLabel: 'Киров · Казань · Нижний Новгород',
    svgPath: 'M 494 114 L 622 92 L 642 186 L 552 214 L 512 188 Z',
    labelX: 576,
    labelY: 152,
    platforms: [],
    focusIndustries: ['Машиностроение и промышленность', 'Региональные коммерческие тендеры'],
    landingEstimateCount: 0,
    landingHighlight: 'Мониторинг торгов предприятий и холдингов Поволжья.',
  },
  {
    id: 'ru_ufo_south',
    name: 'Юг России (Краснодар и Ростов)',
    shortName: 'ЮФО / Кубань',
    market: 'RF',
    centerLabel: 'Краснодар · Ростов-на-Дону · Ставрополь',
    svgPath: 'M 368 202 L 512 188 L 552 214 L 538 302 L 372 308 L 336 254 Z',
    labelX: 446,
    labelY: 256,
    platforms: ['ahstep'],
    focusIndustries: ['Агропромышленный сектор', 'Техника, запчасти и оборудование'],
    landingEstimateCount: 0,
    landingHighlight: 'Закупки компаний и производственных комплексов Южного федерального округа.',
  },
  {
    id: 'ru_east',
    name: 'Урал, Сибирь и страны СНГ',
    shortName: 'Урал и СНГ',
    market: 'RF',
    centerLabel: 'Екатеринбург · Новосибирск · ЕАЭС',
    svgPath: 'M 622 92 L 748 72 L 764 268 L 624 292 L 552 214 L 642 186 Z',
    labelX: 690,
    labelY: 186,
    platforms: [],
    focusIndustries: ['Крупные промышленные поставки', 'Межрегиональный сбыт по ЕАЭС'],
    landingEstimateCount: 0,
    landingHighlight: 'Поставки по территории РФ и ЕАЭС.',
  },
];

export function detectTenderMapRegion(tender: TenderItem): MapRegionId {
  const hay = `${tender.region || ''} ${tender.buyer || ''} ${tender.title || ''} ${tender.country || ''}`.toLowerCase();
  const market = getTenderMarket(tender.platformId, tender.budgetCurrency, tender.region);

  if (market === 'BY') {
    if (/брест|баранович|пинск|кобрин|берез|лунинец|пружан|столин|иванов/i.test(hay)) return 'by_brest';
    if (/витебск|орш|полоцк|новополоцк|глубок|постав|лепел|браслав|толочин/i.test(hay)) return 'by_vitebsk';
    if (/гомел|мозыр|жлобин|речиц|светлогор|калинкович|рогачев|добруш/i.test(hay)) return 'by_gomel';
    if (/гродн|лид|волковыск|слоним|сморгон|новогруд|ошмян|мост|щучин/i.test(hay)) return 'by_grodno';
    if (/могил|бобруйск|горк|осипович|кричев|шклов|быхов|климович/i.test(hay)) return 'by_mogilev';
    if (/минская|борисов|солигорск|молодечн|слуцк|жодин|дзержинск|смолевич|несвиж|копыль|любан|вилейк|узден/i.test(hay)) {
      return 'by_minsk_obl';
    }
    if (/минск|г\.\s*минск|республик|беларус/i.test(hay)) return 'by_minsk_city';
    return 'by_minsk_obl';
  }

  if (/киров|татарстан|казан|нижегород|самар|перм|уфа|башкортостан|приволж/i.test(hay)) {
    return 'ru_pfo';
  }
  if (
    tender.platformId === 'ahstep' ||
    /краснодар|ростов|ставропол|кубан|волгоград|астрахан|южн|степь/i.test(hay)
  ) {
    return 'ru_ufo_south';
  }
  if (/петербург|спб|ленинград|вологд|калининград|мурманск|архангел|северо-запад/i.test(hay)) {
    return 'ru_szfo';
  }
  if (/екатеринбург|свердлов|челябин|тюмен|новосибир|омск|краснояр|урал|сибир|казахстан|армени/i.test(hay)) {
    return 'ru_east';
  }
  return 'ru_cfo';
}

interface RegionMetrics {
  region: MapRegionDefinition;
  goodsCount: number;
  pricedCount: number;
  totalPriceByn: number;
  totalPriceRub: number;
  comparablePriceScore: number;
  avgPrice: number | null;
  avgCurrency: 'BYN' | 'RUB';
  suppliersCount: number;
  topSupplier: string | null;
}

interface ProcurementMapProps {
  mode?: 'landing' | 'workspace';
  tenders?: TenderItem[];
  workflow?: Record<string, TenderWorkflowMeta>;
  onSelectTender?: (tender: TenderItem) => void;
  onFilterQueueByRegion?: (regionId: MapRegionId) => void;
  onGoAuth?: (mode: 'login' | 'register') => void;
}

function formatCompactMoney(val: number, currency = ''): string {
  if (!Number.isFinite(val) || val <= 0) return '—';
  const suffix = currency ? ` ${currency}` : '';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} млн${suffix}`;
  if (val >= 10_000) return `${Math.round(val / 1_000).toLocaleString('ru-RU')} тыс.${suffix}`;
  return `${Math.round(val).toLocaleString('ru-RU')}${suffix}`;
}

function interpolateMetricColor(metric: MapVisualMetric, intensity: number): string {
  const t = Math.max(0, Math.min(1, intensity));
  if (t <= 0) return '#f1f5f9';
  // Smooth 4-stop semantic ramp per metric
  if (metric === 'goods') {
    if (t < 0.28) return '#dbeafe';
    if (t < 0.56) return '#93c5fd';
    if (t < 0.82) return '#3b82f6';
    return '#1d4ed8';
  }
  if (metric === 'price') {
    if (t < 0.28) return '#d1fae5';
    if (t < 0.56) return '#6ee7b7';
    if (t < 0.82) return '#10b981';
    return '#047857';
  }
  // suppliers
  if (t < 0.28) return '#e0e7ff';
  if (t < 0.56) return '#a5b4fc';
  if (t < 0.82) return '#6366f1';
  return '#4338ca';
}

function getStrokeForMetric(metric: MapVisualMetric, selected: boolean, active: boolean): string {
  if (!active) return '#cbd5e1';
  if (selected) return '#0f172a';
  if (metric === 'goods') return '#2563eb';
  if (metric === 'price') return '#059669';
  return '#4f46e5';
}

export function ProcurementMap({
  tenders = [],
  workflow = {},
}: ProcurementMapProps) {
  const [metric, setMetric] = useState<MapVisualMetric>('goods');
  const [marketFilter, setMarketFilter] = useState<'all' | 'BY' | 'RF'>('all');
  const [selectedRegionId, setSelectedRegionId] = useState<MapRegionId>('by_minsk_city');
  const [hoveredRegionId, setHoveredRegionId] = useState<MapRegionId | null>(null);

  const regionStats = useMemo(() => {
    const byRegion = new Map<MapRegionId, RegionMetrics>();
    const supplierSets = new Map<MapRegionId, Map<string, { label: string; count: number }>>();

    for (const region of MAP_REGIONS) {
      byRegion.set(region.id, {
        region,
        goodsCount: 0,
        pricedCount: 0,
        totalPriceByn: 0,
        totalPriceRub: 0,
        comparablePriceScore: 0,
        avgPrice: null,
        avgCurrency: region.market === 'BY' ? 'BYN' : 'RUB',
        suppliersCount: 0,
        topSupplier: null,
      });
      supplierSets.set(region.id, new Map());
    }

    for (const t of tenders) {
      if (workflow[t.id]?.hidden) continue;
      const regId = detectTenderMapRegion(t);
      const entry = byRegion.get(regId);
      const supMap = supplierSets.get(regId);
      if (!entry || !supMap) continue;

      entry.goodsCount += 1;

      if (typeof t.budgetAmount === 'number' && Number.isFinite(t.budgetAmount) && t.budgetAmount > 0) {
        entry.pricedCount += 1;
        if (t.budgetCurrency === 'RUB') {
          entry.totalPriceRub += t.budgetAmount;
        } else {
          entry.totalPriceByn += t.budgetAmount;
        }
      }

      const rawSupplier = (t.butbMeta?.producer || t.buyer || '').trim();
      if (rawSupplier && rawSupplier !== '—' && !/^заказчик не указан/i.test(rawSupplier)) {
        const key = (t.buyerUnp && t.buyerUnp.trim()) || rawSupplier.toLowerCase();
        const prev = supMap.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          supMap.set(key, { label: rawSupplier, count: 1 });
        }
      }
    }

    for (const region of MAP_REGIONS) {
      const entry = byRegion.get(region.id)!;
      const supMap = supplierSets.get(region.id)!;
      entry.suppliersCount = supMap.size;

      let bestSupplier: { label: string; count: number } | null = null;
      for (const sup of supMap.values()) {
        if (!bestSupplier || sup.count > bestSupplier.count) {
          bestSupplier = sup;
        }
      }
      entry.topSupplier = bestSupplier?.label || null;

      // Normalize total volume for visual heat comparison (~30 RUB ≈ 1 BYN)
      entry.comparablePriceScore = entry.totalPriceByn + entry.totalPriceRub / 30;
      if (entry.pricedCount > 0) {
        if (entry.totalPriceByn >= entry.totalPriceRub / 30) {
          entry.avgCurrency = 'BYN';
          entry.avgPrice = entry.totalPriceByn / entry.pricedCount;
        } else {
          entry.avgCurrency = 'RUB';
          entry.avgPrice = entry.totalPriceRub / entry.pricedCount;
        }
      }
    }

    return byRegion;
  }, [tenders, workflow]);

  const visibleRegions = useMemo(
    () => MAP_REGIONS.filter((r) => marketFilter === 'all' || r.market === marketFilter),
    [marketFilter]
  );

  const visibleStats = useMemo(
    () => visibleRegions.map((r) => regionStats.get(r.id)!),
    [visibleRegions, regionStats]
  );

  const overallTotals = useMemo(() => {
    let totalGoods = 0;
    let totalByn = 0;
    let totalRub = 0;
    let pricedCount = 0;
    const uniqueSuppliers = new Set<string>();

    let goodsLeader: RegionMetrics | null = null;
    let priceLeader: RegionMetrics | null = null;
    let suppliersLeader: RegionMetrics | null = null;

    for (const t of tenders) {
      if (workflow[t.id]?.hidden) continue;
      const reg = detectTenderMapRegion(t);
      const regMeta = MAP_REGIONS.find((r) => r.id === reg);
      if (marketFilter !== 'all' && regMeta?.market !== marketFilter) continue;

      totalGoods += 1;
      if (typeof t.budgetAmount === 'number' && Number.isFinite(t.budgetAmount) && t.budgetAmount > 0) {
        pricedCount += 1;
        if (t.budgetCurrency === 'RUB') totalRub += t.budgetAmount;
        else totalByn += t.budgetAmount;
      }
      const rawSup = (t.butbMeta?.producer || t.buyer || '').trim();
      if (rawSup && rawSup !== '—' && !/^заказчик не указан/i.test(rawSup)) {
        uniqueSuppliers.add((t.buyerUnp && t.buyerUnp.trim()) || rawSup.toLowerCase());
      }
    }

    for (const s of visibleStats) {
      if (!goodsLeader || s.goodsCount > goodsLeader.goodsCount) goodsLeader = s;
      if (!priceLeader || s.comparablePriceScore > priceLeader.comparablePriceScore) priceLeader = s;
      if (!suppliersLeader || s.suppliersCount > suppliersLeader.suppliersCount) suppliersLeader = s;
    }

    return {
      totalGoods,
      totalByn,
      totalRub,
      pricedCount,
      totalSuppliers: uniqueSuppliers.size,
      goodsLeader: goodsLeader && goodsLeader.goodsCount > 0 ? goodsLeader : null,
      priceLeader: priceLeader && priceLeader.comparablePriceScore > 0 ? priceLeader : null,
      suppliersLeader: suppliersLeader && suppliersLeader.suppliersCount > 0 ? suppliersLeader : null,
      maxGoods: Math.max(1, ...visibleStats.map((s) => s.goodsCount)),
      maxPriceScore: Math.max(1, ...visibleStats.map((s) => s.comparablePriceScore)),
      maxSuppliers: Math.max(1, ...visibleStats.map((s) => s.suppliersCount)),
    };
  }, [tenders, workflow, marketFilter, visibleStats]);

  const focusedRegionId: MapRegionId = useMemo(() => {
    if (hoveredRegionId && visibleRegions.some((r) => r.id === hoveredRegionId)) {
      return hoveredRegionId;
    }
    if (visibleRegions.some((r) => r.id === selectedRegionId)) {
      return selectedRegionId;
    }
    return visibleRegions[0]?.id || 'by_minsk_city';
  }, [hoveredRegionId, selectedRegionId, visibleRegions]);

  const focusedStats = regionStats.get(focusedRegionId) || regionStats.get('by_minsk_city')!;

  const getMetricValue = (s: RegionMetrics): number => {
    if (metric === 'goods') return s.goodsCount;
    if (metric === 'price') return s.comparablePriceScore;
    return s.suppliersCount;
  };

  const getMetricMax = (): number => {
    if (metric === 'goods') return overallTotals.maxGoods;
    if (metric === 'price') return overallTotals.maxPriceScore;
    return overallTotals.maxSuppliers;
  };

  const leaderForMetricId: MapRegionId | null =
    metric === 'goods'
      ? overallTotals.goodsLeader?.region.id ?? null
      : metric === 'price'
        ? overallTotals.priceLeader?.region.id ?? null
        : overallTotals.suppliersLeader?.region.id ?? null;

  const hasAnyData = overallTotals.totalGoods > 0;

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-5">
      {/* Map Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Показатель карты"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl"
        >
          {(
            [
              { id: 'goods', label: 'Товары' },
              { id: 'price', label: 'Цена' },
              { id: 'suppliers', label: 'Поставщики' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={metric === tab.id}
              onClick={() => setMetric(tab.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                metric === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
          {(
            [
              { id: 'all', label: 'Вся карта' },
              { id: 'BY', label: 'Беларусь · РБ' },
              { id: 'RF', label: 'Россия и СНГ · РФ' },
            ] as const
          ).map((scope) => (
            <button
              key={scope.id}
              type="button"
              onClick={() => setMarketFilter(scope.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                marketFilter === scope.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {scope.label}
            </button>
          ))}
        </div>
      </div>

      {/* Overall Summary Strip (Товары · Цена · Поставщики) */}
      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 border border-slate-200/90 rounded-xl bg-[#F8FAFD]">
        <button
          type="button"
          onClick={() => setMetric('goods')}
          className={`px-4 py-3 text-left transition-colors rounded-t-xl md:rounded-tr-none md:rounded-l-xl ${
            metric === 'goods' ? 'bg-blue-50/70' : 'hover:bg-slate-50'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Товаров всего</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {overallTotals.totalGoods.toLocaleString('ru-RU')}
            </span>
            <span className="text-[11px] text-blue-700 font-medium truncate">
              {overallTotals.goodsLeader
                ? `Больше: ${overallTotals.goodsLeader.region.shortName} (${overallTotals.goodsLeader.goodsCount})`
                : 'Наведите на регион'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMetric('price')}
          className={`px-4 py-3 text-left transition-colors ${
            metric === 'price' ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Объём по ценам</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 truncate">
              {overallTotals.totalByn > 0
                ? formatCompactMoney(overallTotals.totalByn, 'BYN')
                : overallTotals.totalRub > 0
                  ? formatCompactMoney(overallTotals.totalRub, 'RUB')
                  : '—'}
              {overallTotals.totalByn > 0 && overallTotals.totalRub > 0
                ? ` · ${formatCompactMoney(overallTotals.totalRub, 'RUB')}`
                : ''}
            </span>
            <span className="text-[11px] text-emerald-700 font-medium truncate">
              {overallTotals.priceLeader
                ? `Лидер: ${overallTotals.priceLeader.region.shortName}`
                : `${overallTotals.pricedCount} с ценой`}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMetric('suppliers')}
          className={`px-4 py-3 text-left transition-colors rounded-b-xl md:rounded-bl-none md:rounded-r-xl ${
            metric === 'suppliers' ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Поставщиков / заказчиков</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {overallTotals.totalSuppliers.toLocaleString('ru-RU')}
            </span>
            <span className="text-[11px] text-indigo-700 font-medium truncate">
              {overallTotals.suppliersLeader
                ? `Больше: ${overallTotals.suppliersLeader.region.shortName} (${overallTotals.suppliersLeader.suppliersCount})`
                : 'Уникальные'}
            </span>
          </div>
        </button>
      </div>

      {/* Main Visual Choropleth Map Canvas */}
      <div className="relative rounded-2xl border border-slate-200/90 bg-[#F8FAFD] overflow-hidden">
        <svg
          viewBox="0 0 790 340"
          className="w-full h-auto select-none block"
          role="img"
          aria-label="Визуальная карта распределения товаров, цен и поставщиков по регионам"
        >
          <defs>
            <pattern id="map-visual-grid" width="26" height="26" patternUnits="userSpaceOnUse">
              <path d="M 26 0 L 0 0 0 26" fill="none" stroke="#e2e8f0" strokeWidth="0.6" />
            </pattern>
          </defs>
          <rect width="790" height="340" fill="url(#map-visual-grid)" />

          {/* Market Divider */}
          <line
            x1="316"
            y1="14"
            x2="316"
            y2="326"
            stroke="#cbd5e1"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
          <text x="22" y="23" fill="#334155" fontSize="11" fontWeight="700" letterSpacing="0.04em">
            БЕЛАРУСЬ (РБ · BYN)
          </text>
          <text x="334" y="23" fill="#334155" fontSize="11" fontWeight="700" letterSpacing="0.04em">
            РОССИЯ И СНГ (РФ · RUB)
          </text>

          {MAP_REGIONS.map((region) => {
            const stats = regionStats.get(region.id)!;
            const inFilter = marketFilter === 'all' || region.market === marketFilter;
            const isFocused = focusedRegionId === region.id;
            const isLeader = leaderForMetricId === region.id && hasAnyData;

            const rawValue = getMetricValue(stats);
            const maxVal = getMetricMax();
            const ratio = hasAnyData && rawValue > 0 ? Math.max(0.14, rawValue / maxVal) : 0;

            const fill = !inFilter
              ? '#f8fafc'
              : hasAnyData
                ? interpolateMetricColor(metric, ratio)
                : region.market === 'BY'
                  ? '#e0f2fe'
                  : '#ede9fe';

            const isDarkFill = hasAnyData && ratio >= 0.56;
            const stroke = getStrokeForMetric(metric, isFocused, inFilter);
            const textColor = !inFilter ? '#94a3b8' : isDarkFill ? '#ffffff' : '#0f172a';

            const subLabel = !hasAnyData
              ? ''
              : metric === 'goods'
                ? `${stats.goodsCount} тов.`
                : metric === 'price'
                  ? stats.totalPriceByn > 0
                    ? formatCompactMoney(stats.totalPriceByn, 'BYN')
                    : stats.totalPriceRub > 0
                      ? formatCompactMoney(stats.totalPriceRub, 'RUB')
                      : '—'
                  : `${stats.suppliersCount} пост.`;

            const bubbleRadius =
              hasAnyData && rawValue > 0 ? Math.round(5 + ratio * 11) : 0;

            return (
              <g
                key={region.id}
                onClick={() => {
                  if (!inFilter) setMarketFilter('all');
                  setSelectedRegionId(region.id);
                }}
                onMouseEnter={() => setHoveredRegionId(region.id)}
                onMouseLeave={() => setHoveredRegionId(null)}
                className="cursor-pointer transition-opacity"
              >
                <path
                  d={region.svgPath}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={isFocused ? 2.6 : isLeader ? 2 : 1.15}
                  strokeLinejoin="round"
                />

                {region.id === 'by_minsk_city' ? (
                  <>
                    <circle
                      cx={168}
                      cy={162}
                      r={isFocused ? 8 : 6}
                      fill={isDarkFill ? '#ffffff' : '#0f172a'}
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                    <text
                      x={region.labelX}
                      y={region.labelY}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="700"
                      fill="#0f172a"
                      style={{ paintOrder: 'stroke', stroke: '#ffffff', strokeWidth: 3.5 }}
                    >
                      {hasAnyData ? `Минск · ${subLabel}` : 'Минск'}
                    </text>
                  </>
                ) : (
                  <>
                    {bubbleRadius > 0 && inFilter && (
                      <circle
                        cx={region.labelX}
                        cy={region.labelY - 19}
                        r={bubbleRadius}
                        fill={isDarkFill ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.08)'}
                        stroke={isLeader ? '#f59e0b' : 'none'}
                        strokeWidth={isLeader ? 1.8 : 0}
                      />
                    )}
                    <text
                      x={region.labelX}
                      y={hasAnyData ? region.labelY - 2 : region.labelY + 4}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill={textColor}
                    >
                      {region.shortName}
                    </text>
                    {hasAnyData && inFilter && (
                      <text
                        x={region.labelX}
                        y={region.labelY + 13}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight="600"
                        fontFamily="monospace"
                        fill={textColor}
                      >
                        {subLabel}
                      </text>
                    )}
                  </>
                )}
              </g>
            );
          })}
        </svg>

        {/* Floating In-Map Visual Inspector Overlay (Purely Informational) */}
        <div className="border-t border-slate-200/90 bg-white/95 backdrop-blur-sm px-4 py-3.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-slate-800">{focusedStats.region.name}</span>
                <span aria-hidden="true">·</span>
                <span>{focusedStats.region.centerLabel}</span>
                {leaderForMetricId === focusedStats.region.id && hasAnyData && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-amber-700">
                      Лидер региона по показателю «
                      {metric === 'goods' ? 'Товары' : metric === 'price' ? 'Цена' : 'Поставщики'}»
                    </span>
                  </>
                )}
              </div>
              {focusedStats.topSupplier && (
                <div className="text-xs text-slate-600 mt-1 truncate">
                  Крупный участник: <span className="font-medium text-slate-900">{focusedStats.topSupplier}</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-4 sm:gap-6 shrink-0">
              <div className="space-y-1 min-w-[92px]">
                <div className="text-[11px] text-slate-500">Товары</div>
                <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                  {focusedStats.goodsCount.toLocaleString('ru-RU')}
                  {overallTotals.totalGoods > 0 && (
                    <span className="ml-1 text-[11px] font-normal text-slate-500">
                      ({Math.round((focusedStats.goodsCount / overallTotals.totalGoods) * 100)}%)
                    </span>
                  )}
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-all duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((focusedStats.goodsCount / overallTotals.maxGoods) * 100))}%`,
                    }}
                  />
                </div>
              </div>

              <div className="space-y-1 min-w-[110px]">
                <div className="text-[11px] text-slate-500">Цена (сумма / ср.)</div>
                <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                  {focusedStats.totalPriceByn > 0
                    ? formatCompactMoney(focusedStats.totalPriceByn, 'BYN')
                    : focusedStats.totalPriceRub > 0
                      ? formatCompactMoney(focusedStats.totalPriceRub, 'RUB')
                      : '—'}
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 rounded-full transition-all duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((focusedStats.comparablePriceScore / overallTotals.maxPriceScore) * 100))}%`,
                    }}
                  />
                </div>
              </div>

              <div className="space-y-1 min-w-[96px]">
                <div className="text-[11px] text-slate-500">Поставщики</div>
                <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                  {focusedStats.suppliersCount.toLocaleString('ru-RU')}
                  {focusedStats.avgPrice ? (
                    <span className="ml-1 text-[11px] font-normal text-slate-500">
                      · ср. {formatCompactMoney(focusedStats.avgPrice)}
                    </span>
                  ) : null}
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 rounded-full transition-all duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((focusedStats.suppliersCount / overallTotals.maxSuppliers) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Heat Intensity Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <span>Интенсивность на карте:</span>
          <span>меньше</span>
          <div className="flex items-center gap-1">
            {[0.15, 0.4, 0.7, 0.95].map((step) => (
              <span
                key={step}
                className="w-5 h-2.5 rounded-sm border border-slate-200/80 inline-block"
                style={{ backgroundColor: interpolateMetricColor(metric, step) }}
              />
            ))}
          </div>
          <span>больше</span>
        </div>
        <span>Наведите или нажмите на область на карте для сравнения показателей региона</span>
      </div>
    </div>
  );
}
