import * as cheerio from 'cheerio';
import http from 'http';
import https from 'https';
import tls from 'tls';
import type {
  CounterpartyDossier,
  PlatformId,
  TenderFile,
  TenderItem,
  TenderLot,
  TenderSearchParams,
  TenderStatus,
} from '../src/types/tender.ts';

export const REQUEST_TIMEOUT_MS = 9500;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export interface HttpResponseResult {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  setCookies: string[];
  bodyBuffer: Buffer;
  body: string;
}

export function requestUrl(
  targetUrl: string,
  options: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    redirectDepth?: number;
    proxyUrl?: string;
  } = {}
): Promise<HttpResponseResult> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;
    const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
    const depth = options.redirectDepth ?? 0;

    const reqHeaders: Record<string, string> = {
      'User-Agent': BROWSER_USER_AGENT,
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      Accept: 'text/html,application/xhtml+xml,application/json,application/xml;q=0.9,*/*;q=0.8',
      ...(options.headers || {}),
    };

    const handleIncomingResponse = (res: http.IncomingMessage) => {
      const status = res.statusCode || 0;
      const location = res.headers.location;
      if (location && [301, 302, 303, 307, 308].includes(status) && depth < 4) {
        res.resume();
        const nextUrl = new URL(location, targetUrl).toString();
        requestUrl(nextUrl, { ...options, redirectDepth: depth + 1 })
          .then(resolve)
          .catch(reject);
        return;
      }

      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const flatHeaders: Record<string, string> = {};
        const setCookies: string[] = [];
        for (const [k, v] of Object.entries(res.headers)) {
          if (k.toLowerCase() === 'set-cookie' && Array.isArray(v)) {
            for (const c of v) {
              setCookies.push(c.split(';')[0]);
            }
          } else if (typeof v === 'string') {
            flatHeaders[k] = v;
          } else if (Array.isArray(v)) {
            flatHeaders[k] = v.join(', ');
          }
        }
        const bodyBuffer = Buffer.concat(chunks);
        resolve({
          ok: status >= 200 && status < 300,
          status,
          statusText: res.statusMessage || '',
          headers: flatHeaders,
          setCookies,
          bodyBuffer,
          body: bodyBuffer.toString('utf8'),
        });
      });
    };

    const proxyStr = (options.proxyUrl || '').trim();
    if (proxyStr) {
      let proxyParsed: URL;
      try {
        proxyParsed = new URL(proxyStr);
      } catch {
        reject(new Error('Некорректный URL прокси-сервера'));
        return;
      }
      const targetPort = Number(parsed.port || (isHttps ? 443 : 80));
      const proxyPort = Number(proxyParsed.port || (proxyParsed.protocol === 'https:' ? 443 : 8080));
      const proxyAuth =
        proxyParsed.username || proxyParsed.password
          ? `Basic ${Buffer.from(`${decodeURIComponent(proxyParsed.username)}:${decodeURIComponent(proxyParsed.password)}`).toString('base64')}`
          : null;

      const connectHeaders: Record<string, string> = {
        Host: `${parsed.hostname}:${targetPort}`,
      };
      if (proxyAuth) {
        connectHeaders['Proxy-Authorization'] = proxyAuth;
      }

      const proxyTransport = proxyParsed.protocol === 'https:' ? https : http;
      const connectReq = proxyTransport.request({
        hostname: proxyParsed.hostname,
        port: proxyPort,
        method: 'CONNECT',
        path: `${parsed.hostname}:${targetPort}`,
        headers: connectHeaders,
        ...(proxyParsed.protocol === 'https:' ? { rejectUnauthorized: false } : {}),
      });

      let settled = false;
      const failOnce = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      connectReq.setTimeout(timeoutMs, () => {
        connectReq.destroy(new Error(`Таймаут прокси-подключения (${timeoutMs} мс)`));
      });

      connectReq.on('connect', (connectRes, socket) => {
        if (connectRes.statusCode !== 200) {
          socket.destroy();
          failOnce(new Error(`Прокси отклонил CONNECT: HTTP ${connectRes.statusCode}`));
          return;
        }
        const innerSocket = isHttps
          ? tls.connect({
              socket,
              servername: parsed.hostname,
              rejectUnauthorized: false,
            })
          : socket;

        const innerReq = transport.request(
          {
            hostname: parsed.hostname,
            port: targetPort,
            path: `${parsed.pathname}${parsed.search}`,
            method: options.method || 'GET',
            headers: reqHeaders,
            createConnection: () => innerSocket,
          },
          (res) => {
            if (settled) return;
            settled = true;
            handleIncomingResponse(res);
          }
        );
        innerReq.setTimeout(timeoutMs, () => {
          innerReq.destroy(new Error(`Таймаут подключения через прокси (${timeoutMs} мс)`));
        });
        innerReq.on('error', (err) => failOnce(err));
        if (options.body) innerReq.write(options.body);
        innerReq.end();
      });

      connectReq.on('error', (err) => failOnce(err));
      connectReq.end();
      return;
    }

    const req = transport.request(
      parsed,
      {
        method: options.method || 'GET',
        headers: reqHeaders,
        ...(isHttps ? { rejectUnauthorized: false } : {}),
      },
      handleIncomingResponse
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Таймаут подключения (${timeoutMs} мс)`));
    });
    req.on('error', reject);

    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

export function parseIsoOrDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  const ruMatch = trimmed.match(/(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (ruMatch) {
    const [, dd, mm, yyyy, hh = '00', min = '00'] = ruMatch;
    const d = new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:00+03:00`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const naiveIso = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/);
  if (naiveIso) {
    const timePart = naiveIso[2]
      ? naiveIso[2].length === 5
        ? `${naiveIso[2]}:00`
        : naiveIso[2]
      : '00:00:00';
    const d = new Date(`${naiveIso[1]}T${timePart}+03:00`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const d = new Date(trimmed);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  return null;
}

export function parsePriceNumber(raw: string): { amount: number | null; currency: string | null } {
  const cleaned = raw.replace(/\u00a0/g, ' ').trim();
  if (!cleaned) return { amount: null, currency: null };

  const numMatch = cleaned.match(/([\d\s]+[.,]?\d*)/);
  let amount: number | null = null;
  if (numMatch) {
    const normalized = numMatch[1].replace(/\s+/g, '').replace(',', '.');
    const parsed = Number(normalized);
    if (!Number.isNaN(parsed) && parsed > 0) {
      amount = parsed;
    }
  }

  let currency: string | null = null;
  if (/BYN|руб/i.test(cleaned)) currency = 'BYN';
  else if (/USD|\$/i.test(cleaned)) currency = 'USD';
  else if (/EUR|€/i.test(cleaned)) currency = 'EUR';
  else if (/RUB|рос/i.test(cleaned)) currency = 'RUB';

  return { amount, currency };
}

function detectRegionFromText(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('брест')) return 'Брестская область';
  if (lower.includes('витеб')) return 'Витебская область';
  if (lower.includes('гомел')) return 'Гомельская область';
  if (lower.includes('гродн')) return 'Гродненская область';
  if (lower.includes('могил')) return 'Могилёвская область';
  if (lower.includes('минская') || lower.includes('минск')) return 'Минская область';
  return 'Беларусь';
}

function detectFileExt(nameOrUrl: string): TenderFile['ext'] {
  const lower = nameOrUrl.toLowerCase();
  if (lower.includes('.docx') || lower.includes('.doc')) return 'docx';
  if (lower.includes('.xlsx') || lower.includes('.xls')) return 'xlsx';
  if (lower.includes('.pdf')) return 'pdf';
  return 'other';
}

interface ButbOfferListItem {
  id?: number;
  productname?: string;
  fullCost?: number;
  price?: number;
  priceBy?: number;
  currency?: string;
  country?: string;
  location?: string;
  tnvedcode?: string;
  dateactivated?: string;
  validity?: string;
  quantity?: number;
  qntunits?: string;
  bidcount?: number;
  viewSubcount?: number;
  isProducer?: boolean;
  isOriginBelarus?: boolean;
  isVat?: boolean;
  vatRate?: number;
  attrTradings?: { code?: number; name?: string };
  statusOffer?: { code?: number; name?: string };
}

interface ButbOfferDetailResponse {
  id?: number;
  regdate?: string;
  status?: number;
  statusOffer?: { code?: number; name?: string };
  attrTradings?: { code?: number; name?: string };
  timeStatus?: { name?: string; time?: string };
  viewSubcount?: number;
  product?: {
    id?: number;
    name?: string;
    description?: string;
    producer?: string;
    brandname?: string;
    country?: string;
    isOriginBelarus?: boolean;
    gpccode?: { code?: string; name?: string };
    tnvedcode?: { code?: string; name?: string };
    additionalFiles?: Array<{
      id?: number;
      ishidden?: number;
      mimeType?: string;
      name?: string;
      url?: string;
    }>;
  };
  termsOfSale?: {
    cost?: number;
    fullCost?: number;
    price?: number;
    currency?: string;
    country?: string;
    location?: string;
    quantity?: number;
    qntunits?: string;
    validity?: string;
    isVat?: boolean;
    vatAmount?: number;
    vatRate?: number;
    isProducer?: boolean;
    deliverycond?: { code?: string; description?: string; locationName?: string };
    deliverytime?: { days?: number; description?: string };
    payment?: { description?: string; gracePeriod?: number; prepayPercent?: number; prepayPeriod?: number };
  };
}

async function requestButbJson(
  targetUrl: string,
  options: { method?: 'GET' | 'POST'; body?: string; timeoutMs?: number } = {}
): Promise<HttpResponseResult> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-language': 'ru',
    Connection: 'close',
  };
  if (options.method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (options.body) {
      headers['Content-Length'] = String(Buffer.byteLength(options.body, 'utf8'));
    }
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await requestUrl(targetUrl, {
        method: options.method || 'GET',
        headers,
        body: options.body,
        timeoutMs: options.timeoutMs ?? 12000,
      });
      return resp;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Ошибка соединения с ppt.butb.by');
}

function mapButbStatus(rawName?: string): { status: TenderStatus; statusLabel: string } {
  const label = (rawName || '').trim() || 'Активна';
  const lower = label.toLowerCase();
  if (lower.includes('заверш') || lower.includes('закры') || lower.includes('неакт') || lower.includes('отмен')) {
    return { status: 'closed', statusLabel: label };
  }
  if (lower.includes('состо') || lower.includes('присуж') || lower.includes('исполн')) {
    return { status: 'awarded', statusLabel: label };
  }
  return { status: 'active', statusLabel: label };
}

export type ButbCatalogSort = 'default' | 'deadline' | 'date' | 'budget_desc' | 'budget_asc';

export async function fetchPptButbOffersSubstitution(options: {
  keyword?: string;
  page?: number;
  pageSize?: number;
  sort?: ButbCatalogSort;
  searchParams?: TenderSearchParams;
} = {}): Promise<{
  items: TenderItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  latencyMs: number;
}> {
  const started = Date.now();
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const pageSize = Math.min(50, Math.max(1, Math.floor(Number(options.pageSize) || 20)));
  const sp = options.searchParams || {};
  const rawKeyword = (options.keyword || sp.text || '').trim().replace(/^БУТБ-/i, '');

  const searchFilters = {
    searchString: null as string | null,
    productName: null as string | null,
    fabricator: (sp.fabricator || sp.customer_text || '').trim() || null,
    regNum: (sp.num || '').trim().replace(/^БУТБ-/i, '') || null,
    description: (sp.description || '').trim() || null,
    tnvedCode: (sp.tnved || sp.okrb || '').trim() || null,
  };

  if (rawKeyword) {
    if (/^\d{5,9}$/.test(rawKeyword) && !searchFilters.regNum) {
      searchFilters.regNum = rawKeyword;
    } else if (/^\d{10}$/.test(rawKeyword) && !searchFilters.tnvedCode) {
      searchFilters.tnvedCode = rawKeyword;
    } else {
      searchFilters.productName = rawKeyword;
    }
  }

  const priceMinNum = sp.price_from?.trim() ? Number(sp.price_from.replace(/\s+/g, '').replace(',', '.')) : NaN;
  const priceMaxNum = sp.price_to?.trim() ? Number(sp.price_to.replace(/\s+/g, '').replace(',', '.')) : NaN;
  const priceRange: [number | null, number | null] = [
    Number.isFinite(priceMinNum) && priceMinNum > 0 ? priceMinNum : null,
    Number.isFinite(priceMaxNum) && priceMaxNum > 0 ? priceMaxNum : null,
  ];

  const statusOffer =
    sp.statusOffer === 'open'
      ? { open: true, close: false }
      : sp.statusOffer === 'close'
        ? { open: false, close: true }
        : { open: false, close: false };

  const isProducerVal =
    sp.isProducer === 'true' ? true : sp.isProducer === 'false' ? false : null;

  let sortingMethod: string | null = null;
  if (options.sort === 'budget_desc') sortingMethod = 'expensive';
  else if (options.sort === 'budget_asc') sortingMethod = 'cheap';

  const payload = {
    gpcCode: [],
    idGood: null,
    mainFilters: {
      productFilters: null,
      typeTrade: { rise: false, simple: false },
      statusOffer,
      isProducer: isProducerVal,
      isRequestWithGTIN: null,
      tradingDate: null,
      validity: null,
      currency: null,
      vatRate: null,
      price: priceRange,
      payment: { upon: false, reg: false },
      delivery: null,
      sellerCntry: null,
      productCntry: null,
      locationCntry: null,
    },
    productCategory: [],
    paginationFilters: {
      page: page - 1,
      pageSize,
    },
    searchFilters,
    sortingMethod,
  };

  const resp = await requestButbJson('https://ppt.butb.by/PPT-Rest/api/offers/tnved', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 15000,
  });

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} ${resp.statusText}`.trim());
  }

  const parsed = JSON.parse(resp.body) as {
    list?: ButbOfferListItem[];
    paginator?: {
      cur_page?: number;
      from_rec?: number;
      rec_per_page?: number;
      to_rec?: number;
      total_cnt?: number;
    };
  };

  const list = Array.isArray(parsed.list) ? parsed.list : [];
  const totalCount =
    typeof parsed.paginator?.total_cnt === 'number' ? parsed.paginator.total_cnt : list.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const items: TenderItem[] = [];

  for (const d of list) {
    const idStr = String(d.id ?? '');
    if (!idStr) continue;

    const title = (d.productname || '').trim() || `Заявка на продажу № ${idStr}`;
    const { status, statusLabel } = mapButbStatus(d.statusOffer?.name);
    const currency = d.currency || null;
    const qtyLabel =
      typeof d.quantity === 'number'
        ? `${d.quantity}${d.qntunits ? ` ${d.qntunits}` : ''}`
        : d.qntunits || '—';
    const budget =
      typeof d.fullCost === 'number'
        ? d.fullCost
        : typeof d.price === 'number'
          ? d.price
          : null;
    const publishedAt = parseIsoOrDate(d.dateactivated);
    const deadlineAt = parseIsoOrDate(d.validity);

    const descParts: string[] = [];
    if (typeof d.quantity === 'number') {
      descParts.push(`Количество: ${qtyLabel}`);
    }
    if (typeof d.price === 'number') {
      descParts.push(
        `Цена за ед.: ${d.price.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${currency || 'BYN'}${d.qntunits ? `/${d.qntunits}` : ''}`
      );
    }
    if (d.country) {
      descParts.push(`Страна происхождения: ${d.country}`);
    }
    if (d.location) {
      descParts.push(`Местонахождение: ${d.location}`);
    }
    if (d.tnvedcode) {
      descParts.push(`ТН ВЭД: ${d.tnvedcode}`);
    }
    if (typeof d.bidcount === 'number') {
      descParts.push(`Встречных заявок: ${d.bidcount}`);
    }

    const sellerLabel = d.isProducer
      ? 'Производитель товара (подробнее в карточке)'
      : d.location && !/появится в будущем/i.test(d.location)
        ? `Продавец (${d.location})`
        : d.country
          ? `Продавец (происх.: ${d.country})`
          : 'Продавец на БУТБ';

    const locationRegion =
      d.location && !/товар появится в будущем/i.test(d.location)
        ? d.location
        : d.country || 'Беларусь';

    items.push({
      id: `butb-${idStr}`,
      externalId: `БУТБ-${idStr}`,
      platformId: 'ppt_butb',
      platformName: 'БУТБ (ppt.butb.by)',
      title,
      description: descParts.join(' · '),
      buyer: sellerLabel,
      buyerUnp: '',
      region: locationRegion,
      country: d.country || '—',
      industry: 'Импортозамещение · Заявки на продажу',
      procedureType: d.attrTradings?.name || 'Биржевые торги БУТБ',
      okrbCodes: d.tnvedcode ? [String(d.tnvedcode)] : [],
      budgetAmount: budget,
      budgetCurrency: currency,
      hasPrice: typeof budget === 'number' && Number.isFinite(budget) && budget > 0,
      publishedAt,
      deadlineAt,
      status,
      statusLabel,
      url: `https://ppt.butb.by/orders/?lang=ru&order_type=offers_substitution&order_number=${encodeURIComponent(idStr)}`,
      rawFormat: 'REST JSON',
      lots: [
        {
          lotNumber: 'Позиция 1',
          title,
          quantity: qtyLabel,
          okrbCode: d.tnvedcode ? String(d.tnvedcode) : '—',
          budgetAmount: budget,
          budgetCurrency: currency,
          deadlineAt,
        },
      ],
      files: [],
      history: publishedAt
        ? [
            {
              date: publishedAt,
              field: 'Активация заявки',
              change: `Заявка № ${idStr} (${statusLabel})`,
            },
          ]
        : [],
      butbMeta: {
        orderType: 'offers_substitution',
        unitPrice: typeof d.price === 'number' ? d.price : null,
        fullCostWithVat: typeof d.fullCost === 'number' ? d.fullCost : null,
        vatRate: typeof d.vatRate === 'number' ? d.vatRate : null,
        quantity: typeof d.quantity === 'number' ? d.quantity : null,
        qntUnits: d.qntunits || null,
        originCountry: d.country || null,
        isOriginBelarus: typeof d.isOriginBelarus === 'boolean' ? d.isOriginBelarus : null,
        isProducer: typeof d.isProducer === 'boolean' ? d.isProducer : null,
        location: d.location || null,
        tnvedCode: d.tnvedcode ? String(d.tnvedcode) : null,
        bidCount: typeof d.bidcount === 'number' ? d.bidcount : null,
        viewCount: typeof d.viewSubcount === 'number' ? d.viewSubcount : null,
      },
    });
  }

  return {
    items,
    totalCount,
    page,
    pageSize,
    totalPages,
    latencyMs: Date.now() - started,
  };
}

function toButbIsoYmd(raw?: string): string | null {
  const clean = (raw || '').trim();
  if (!clean) return null;
  const ru = clean.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (ru) return `${ru[3]}-${ru[2]}-${ru[1]}`;
  const iso = clean.match(/^(\d{4}-\d{2}-\d{2})/);
  return iso ? iso[1] : null;
}

function toButbMinskYmd(isoOrDate?: string | null): string | null {
  if (!isoOrDate) return null;
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Minsk',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export async function fetchPptButbOffersActiveDeadline(options: {
  keyword?: string;
  minDeadlineYmd?: string;
  minDateYmd?: string;
  searchParams?: TenderSearchParams;
  startPage?: number;
  maxPages?: number;
} = {}): Promise<{
  items: TenderItem[];
  totalCount: number;
  matchedCount: number;
  totalPages: number;
  latencyMs: number;
}> {
  const started = Date.now();
  const startPage = Math.max(1, Math.floor(Number(options.startPage) || 1));
  const maxPages = Math.min(300, Math.max(1, Math.floor(Number(options.maxPages) || 80)));
  const endPage = startPage + maxPages - 1;
  const sp = options.searchParams;

  const todayYmd = toButbMinskYmd(new Date().toISOString()) || new Date().toISOString().slice(0, 10);
  const baseMinDeadlineYmd =
    toButbIsoYmd(options.minDeadlineYmd || options.minDateYmd) || todayYmd;

  const userEndFromYmd = toButbIsoYmd(sp?.request_end_from);
  const userEndToYmd = toButbIsoYmd(sp?.request_end_to);
  const userCreatedFromYmd = toButbIsoYmd(sp?.created_from);
  const userCreatedToYmd = toButbIsoYmd(sp?.created_to);

  const effectiveEndFromYmd =
    userEndFromYmd && userEndFromYmd > baseMinDeadlineYmd ? userEndFromYmd : baseMinDeadlineYmd;

  const collected = new Map<string, TenderItem>();
  let upstreamTotalCount = 0;
  let upstreamTotalPages = 1;

  for (let page = startPage; page <= endPage; page += 1) {
    const res = await fetchPptButbOffersSubstitution({
      keyword: options.keyword,
      page,
      pageSize: 50,
      sort: 'default',
      searchParams: sp,
    });

    upstreamTotalCount = res.totalCount;
    upstreamTotalPages = res.totalPages;

    if (res.items.length === 0) {
      break;
    }

    for (const item of res.items) {
      const deadYmd = toButbMinskYmd(item.deadlineAt);
      if (deadYmd) {
        if (deadYmd < effectiveEndFromYmd) continue;
        if (userEndToYmd && deadYmd > userEndToYmd) continue;
      } else {
        if (item.status === 'closed') continue;
        if (userEndFromYmd || userEndToYmd) continue;
      }

      if (userCreatedFromYmd || userCreatedToYmd) {
        const pubYmd = toButbMinskYmd(item.publishedAt);
        if (!pubYmd) continue;
        if (userCreatedFromYmd && pubYmd < userCreatedFromYmd) continue;
        if (userCreatedToYmd && pubYmd > userCreatedToYmd) continue;
      }

      if (!collected.has(item.id)) {
        collected.set(item.id, item);
      }
    }

    if (page * 50 >= res.totalCount) {
      break;
    }

    await new Promise((r) => setTimeout(r, 40));
  }

  const items = Array.from(collected.values());
  return {
    items,
    totalCount: upstreamTotalCount || items.length,
    matchedCount: items.length,
    totalPages: upstreamTotalPages,
    latencyMs: Date.now() - started,
  };
}

export const fetchPptButbOffersFromDate = fetchPptButbOffersActiveDeadline;

export async function fetchPptButbByKeyword(
  keyword: string,
  limit = 20
): Promise<{ items: TenderItem[]; totalCount: number; latencyMs: number }> {
  const res = await fetchPptButbOffersSubstitution({
    keyword,
    page: 1,
    pageSize: limit,
  });
  return {
    items: res.items,
    totalCount: res.totalCount,
    latencyMs: res.latencyMs,
  };
}

function mapHtmlTenderStatus(raw: string): { status: TenderStatus; statusLabel: string } {
  const clean = raw.replace(/\s+/g, ' ').trim();
  const lower = clean.toLowerCase();
  if (!clean) return { status: 'active', statusLabel: 'Приём предложений' };
  if (
    lower.includes('заверш') ||
    lower.includes('отмен') ||
    lower.includes('не сост') ||
    lower.includes('закры') ||
    lower.includes('архив')
  ) {
    return { status: 'closed', statusLabel: clean };
  }
  if (lower.includes('состо') || lower.includes('определ') || lower.includes('подписан')) {
    return { status: 'awarded', statusLabel: clean };
  }
  return { status: 'active', statusLabel: clean };
}

export async function fetchTenderDetailFromPortal(
  targetUrl: string,
  platformId: PlatformId
): Promise<Partial<TenderItem>> {
  if (platformId === 'ppt_butb') {
    const parsedUrl = new URL(targetUrl);
    const orderNumber = (parsedUrl.searchParams.get('order_number') || '').trim();
    const orderType = (parsedUrl.searchParams.get('order_type') || 'offers_substitution').trim();
    if (!/^\d{3,12}$/.test(orderNumber)) {
      throw new Error('Некорректный номер заявки БУТБ');
    }

    const endpointKind = orderType.startsWith('demands') ? 'demands' : 'offers';
    const resp = await requestButbJson(`https://ppt.butb.by/PPT-Rest/api/${endpointKind}/${orderNumber}`, {
      method: 'GET',
      timeoutMs: 12000,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} от ppt.butb.by`);
    }

    const data = JSON.parse(resp.body) as ButbOfferDetailResponse;
    const prod = data.product || {};
    const terms = data.termsOfSale || {};
    const { status, statusLabel } = mapButbStatus(data.statusOffer?.name);
    const title = (prod.name || '').trim() || `Заявка на продажу № ${orderNumber}`;
    const producer = (prod.producer || '').trim() || null;
    const brandName = (prod.brandname || '').trim() || null;
    const tnvedCode = prod.tnvedcode?.code ? String(prod.tnvedcode.code) : null;
    const tnvedName = prod.tnvedcode?.name ? String(prod.tnvedcode.name) : null;
    const gpcCode = prod.gpccode?.code ? String(prod.gpccode.code) : null;
    const gpcName = prod.gpccode?.name ? String(prod.gpccode.name) : null;
    const okrbCodes = Array.from(new Set([tnvedCode, gpcCode].filter((c): c is string => Boolean(c))));
    const currency = terms.currency || null;
    const qtyLabel =
      typeof terms.quantity === 'number'
        ? `${terms.quantity}${terms.qntunits ? ` ${terms.qntunits}` : ''}`
        : terms.qntunits || '—';
    const budgetAmount =
      typeof terms.fullCost === 'number'
        ? terms.fullCost
        : typeof terms.cost === 'number'
          ? terms.cost
          : typeof terms.price === 'number'
            ? terms.price
            : null;
    const publishedAt = parseIsoOrDate(data.regdate);
    const deadlineAt = parseIsoOrDate(terms.validity || data.timeStatus?.time);

    const files: TenderFile[] = (Array.isArray(prod.additionalFiles) ? prod.additionalFiles : [])
      .filter((f) => Boolean(f && f.ishidden !== 1 && f.url))
      .map((f, idx) => {
        const fileName = (f.name || `Документ_${idx + 1}`).trim();
        const rawPath = f.url!.startsWith('/') ? f.url! : `/${f.url!}`;
        const absUrl = `https://ppt.butb.by/PPT-Rest/api${rawPath
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/')
          .replace(/%2F/g, '/')}`;
        return {
          id: String(f.id ?? `butb-file-${idx + 1}`),
          name: fileName,
          ext: detectFileExt(fileName),
          url: absUrl,
        };
      });

    const history: TenderItem['history'] = [];
    if (publishedAt) {
      history.push({
        date: publishedAt,
        field: 'Регистрация заявки',
        change: `Заявка № ${orderNumber} зарегистрирована (${statusLabel})`,
      });
    }
    if (deadlineAt) {
      history.push({
        date: deadlineAt,
        field: data.timeStatus?.name || 'Срок действия заявки',
        change: `Действует до ${new Date(deadlineAt).toLocaleDateString('ru-RU')}`,
      });
    }

    const buyer =
      producer ||
      (terms.isProducer
        ? 'Производитель товара (БУТБ)'
        : terms.country
          ? `Продавец (${terms.country})`
          : 'Продавец на БУТБ');

    const deliveryLoc = terms.deliverycond?.locationName?.trim();
    const region =
      deliveryLoc ||
      (terms.location && !/товар появится в будущем/i.test(terms.location) ? terms.location : undefined) ||
      terms.country ||
      prod.country ||
      'Беларусь';

    return {
      title,
      description: (prod.description || '').trim() || title,
      buyer,
      region,
      country: prod.country || terms.country || '—',
      industry: tnvedName ? `ТН ВЭД: ${tnvedName}` : 'Импортозамещение · Заявки на продажу',
      procedureType: data.attrTradings?.name || 'Биржевые торги БУТБ',
      okrbCodes,
      budgetAmount,
      budgetCurrency: currency,
      hasPrice: typeof budgetAmount === 'number' && Number.isFinite(budgetAmount) && budgetAmount > 0,
      publishedAt,
      deadlineAt,
      status,
      statusLabel,
      files,
      lots: [
        {
          lotNumber: 'Позиция 1',
          title,
          quantity: qtyLabel,
          okrbCode: tnvedCode || '—',
          budgetAmount,
          budgetCurrency: currency,
          deadlineAt,
        },
      ],
      history,
      butbMeta: {
        orderType: 'offers_substitution',
        unitPrice: typeof terms.price === 'number' ? terms.price : null,
        costWithoutVat: typeof terms.cost === 'number' ? terms.cost : null,
        fullCostWithVat: typeof terms.fullCost === 'number' ? terms.fullCost : null,
        vatRate: typeof terms.vatRate === 'number' ? terms.vatRate : null,
        vatAmount: typeof terms.vatAmount === 'number' ? terms.vatAmount : null,
        quantity: typeof terms.quantity === 'number' ? terms.quantity : null,
        qntUnits: terms.qntunits || null,
        producer,
        brandName,
        originCountry: prod.country || null,
        isOriginBelarus: typeof prod.isOriginBelarus === 'boolean' ? prod.isOriginBelarus : null,
        isProducer: typeof terms.isProducer === 'boolean' ? terms.isProducer : null,
        location: terms.location || null,
        tnvedCode,
        tnvedName,
        gpcCode,
        gpcName,
        deliveryCondition: terms.deliverycond?.description || null,
        deliveryTime: terms.deliverytime?.description || null,
        paymentTerms: terms.payment?.description || null,
        viewCount: typeof data.viewSubcount === 'number' ? data.viewSubcount : null,
      },
    };
  }

  const resp = await requestUrl(targetUrl, { timeoutMs: 8500 });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }

  const $ = cheerio.load(resp.body);
  const fullText = $('body').text().replace(/\s+/g, ' ');
  const unpMatch = fullText.match(/УНП[:\s]*(\d{9})/i) || fullText.match(/\b(\d{9})\b/);
  const okrbCodes = Array.from(new Set(fullText.match(/\b\d{2}\.\d{2}\.\d{2}(?:\.\d{3})?\b/g) || []));

  // Extract key/value fields from card tables
  const fields: Record<string, string> = {};
  $('table tr').each((_, tr) => {
    const th = $(tr).find('th, td.af-title, td.title').first().text().replace(/\s+/g, ' ').trim().toLowerCase();
    const td = $(tr).find('td').last().text().replace(/\s+/g, ' ').trim();
    if (th && td && th !== td.toLowerCase()) {
      fields[th] = td;
    }
  });
  const pickField = (patterns: RegExp[]): string | undefined => {
    for (const [k, v] of Object.entries(fields)) {
      if (patterns.some((rx) => rx.test(k)) && v) return v;
    }
    return undefined;
  };

  const cardTitle = $('h1').first().text().replace(/\s+/g, ' ').trim() || pickField([/предмет/, /наименован/]);
  const cardBuyer = pickField([/заказчик/, /организатор/, /наименование организации/]);
  const cardPrice = pickField([/стоимост/, /цена/, /бюджет/]);
  const cardDeadline = pickField([/окончан/, /срок подач/, /дата заверш/]);
  const cardPublished = pickField([/дата размещ/, /опубликов/]);
  const cardStatus = pickField([/статус/, /состоян/]);
  const cardType = pickField([/вид процедур/, /тип процедур/]);
  const cardDesc = pickField([/краткое описан/, /дополнительн/, /информац/]);

  const parsedBudget = cardPrice ? parsePriceNumber(cardPrice) : { amount: null, currency: null };
  const parsedStatus = cardStatus ? mapHtmlTenderStatus(cardStatus) : null;

  const files: TenderFile[] = [];
  $('a[href]').each((idx, el) => {
    const href = $(el).attr('href') || '';
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (
      /\.(docx?|xlsx?|pdf|rar|zip)(\?|$)/i.test(href) ||
      /download|документ|скачать|файл/i.test(href) ||
      /скачать|документ|download/i.test(text)
    ) {
      const ext = detectFileExt(`${text} ${href}`);
      if (ext === 'other' && !/\.(docx?|xlsx?|pdf|rar|zip)/i.test(href)) return;
      const absUrl = href.startsWith('http') ? href : new URL(href, targetUrl).toString();
      files.push({
        id: `file-${idx + 1}`,
        name: text || absUrl.split('/').pop() || `Документ_${idx + 1}.${ext}`,
        ext,
        url: absUrl,
      });
    }
  });

  const lots: TenderLot[] = [];
  $('table.lots tbody tr, table#lots tbody tr, table tbody tr').each((idx, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 3) return;
    const lotTitle = $(tds[1]).text().replace(/\s+/g, ' ').trim();
    if (!lotTitle || lotTitle.length < 4) return;
    const rowTxt = $(tr).text();
    const { amount, currency } = parsePriceNumber($(tds[tds.length - 1]).text());
    const lotOkrb = rowTxt.match(/\b\d{2}\.\d{2}\.\d{2}(?:\.\d{3})?\b/)?.[0] || okrbCodes[0] || '—';
    lots.push({
      lotNumber: `Лот ${idx + 1}`,
      title: lotTitle,
      quantity: $(tds[2]).text().replace(/\s+/g, ' ').trim() || '1 ед.',
      okrbCode: lotOkrb,
      budgetAmount: amount,
      budgetCurrency: currency || 'BYN',
      deadlineAt: null,
    });
  });

  return {
    ...(cardTitle && cardTitle.length >= 4 ? { title: cardTitle } : {}),
    ...(cardDesc ? { description: cardDesc } : {}),
    ...(cardBuyer ? { buyer: cardBuyer } : {}),
    ...(cardType ? { procedureType: cardType } : {}),
    ...(parsedBudget.amount !== null ? { budgetAmount: parsedBudget.amount } : {}),
    ...(parsedBudget.currency ? { budgetCurrency: parsedBudget.currency } : {}),
    ...(cardDeadline ? { deadlineAt: parseIsoOrDate(cardDeadline) } : {}),
    ...(cardPublished ? { publishedAt: parseIsoOrDate(cardPublished) } : {}),
    ...(parsedStatus ? { status: parsedStatus.status, statusLabel: parsedStatus.statusLabel } : {}),
    buyerUnp: unpMatch ? unpMatch[1] : undefined,
    okrbCodes: okrbCodes.length > 0 ? okrbCodes : undefined,
    files: files.length > 0 ? files.slice(0, 20) : undefined,
    lots: lots.length > 0 ? lots.slice(0, 30) : undefined,
  };
}

export async function lookupBelarusCounterparty(query: string): Promise<CounterpartyDossier> {
  const clean = query.trim();
  const embeddedUnp = /^\d{9}$/.test(clean) ? clean : clean.match(/\b(\d{9})\b/)?.[1] || null;

  if (embeddedUnp) {
    const targetUnp = embeddedUnp;
    const [shortRes, jurNamesRes, addrRes, baseRes, mnsRes] = await Promise.allSettled([
      requestUrl(`https://egr.gov.by/api/v2/egr/getShortInfoByRegNum/${targetUnp}`, { timeoutMs: 7000 }),
      requestUrl(`https://egr.gov.by/api/v2/egr/getJurNamesByRegNum/${targetUnp}`, { timeoutMs: 7000 }),
      requestUrl(`https://egr.gov.by/api/v2/egr/getAddressByRegNum/${targetUnp}`, { timeoutMs: 7000 }),
      requestUrl(`https://egr.gov.by/api/v2/egr/getBaseInfoByRegNum/${targetUnp}`, { timeoutMs: 7000 }),
      requestUrl(`https://www.portal.nalog.gov.by/grp/getData?unp=${targetUnp}&type=json`, { timeoutMs: 7000 }),
    ]);

    const parseJsonSafe = (settled: PromiseSettledResult<HttpResponseResult>) => {
      if (settled.status !== 'fulfilled' || !settled.value.ok) return null;
      try {
        return JSON.parse(settled.value.body);
      } catch {
        return null;
      }
    };

    const shortData = parseJsonSafe(shortRes);
    const namesData = parseJsonSafe(jurNamesRes);
    const addrData = parseJsonSafe(addrRes);
    const baseData = parseJsonSafe(baseRes);
    const mnsData = parseJsonSafe(mnsRes);

    const shortRow = Array.isArray(shortData) ? shortData[0] : shortData;
    const baseRow = Array.isArray(baseData) ? baseData[0] : baseData;
    const mnsRow = mnsData?.row || mnsData?.ROW || mnsData;

    if (!shortRow && !mnsRow && !baseRow) {
      throw new Error(
        `Контрагент с УНП ${targetUnp} не найден в ЕГР РБ. Проверьте правильность 9-значного УНП.`
      );
    }

    const fullName =
      shortRow?.vnaim ||
      baseRow?.vnaim ||
      mnsRow?.VNAIMP ||
      mnsRow?.vnaimp ||
      `Субъект хозяйствования УНП ${targetUnp}`;
    const shortName = shortRow?.vn || mnsRow?.VNAIMK || mnsRow?.vnaimk || fullName;
    const rawStatus =
      shortRow?.nsi00219?.vnsostk ||
      mnsRow?.VKODS ||
      mnsRow?.vkods ||
      baseRow?.nsi00219?.vnsostk ||
      'Действующий';

    const statusLower = String(rawStatus).toLowerCase();
    let statusCode: CounterpartyDossier['statusCode'] = 'active';
    if (statusLower.includes('ликвид') || statusLower.includes('исключ')) statusCode = 'liquidating';
    else if (statusLower.includes('банкрот') || statusLower.includes('санац')) statusCode = 'bankrupt';

    const addressList = Array.isArray(addrData) ? addrData : addrData ? [addrData] : [];
    const currentAddress =
      addressList[0]?.vnp || addressList[0]?.vregion
        ? [addressList[0]?.vindex, addressList[0]?.vregion, addressList[0]?.vnp, addressList[0]?.vulica, addressList[0]?.vdom]
            .filter(Boolean)
            .join(', ')
        : mnsRow?.VPADRES || mnsRow?.vpadres || 'См. ЕГР РБ';

    const nameHistory = (Array.isArray(namesData) ? namesData : []).map((n: Record<string, unknown>) => ({
      date: String(n.dfrom || n.date || '—').slice(0, 10),
      value: String(n.vnaim || n.vn || '—'),
    }));

    const addressHistory = addressList.map((a: Record<string, unknown>) => ({
      date: String(a.dfrom || a.date || '—').slice(0, 10),
      value: [a.vindex, a.vregion, a.vnp, a.vulica, a.vdom].filter(Boolean).join(', ') || '—',
    }));

    return {
      unp: targetUnp,
      fullName,
      shortName,
      status: String(rawStatus),
      statusCode,
      regDate: String(baseRow?.dreg || mnsRow?.DREG || '—').slice(0, 10),
      regAuthority: String(baseRow?.nsi00202?.vnorg || mnsRow?.VMNS || 'ИМНС / Регистрирующий орган РБ'),
      address: currentAddress,
      nameHistory,
      addressHistory,
      taxDebtStatus: mnsRow?.CKODSOST === '1' || statusCode === 'active'
        ? 'На учёте в МНС (проверьте актуальный реестр задолженности на portal.nalog.gov.by)'
        : `Особый статус в МНС: ${rawStatus}`,
      bankruptcyStatus:
        statusCode === 'bankrupt'
          ? 'Обнаружены сведения о процедуре банкротства в ЕГР'
          : 'Признаки банкротства по данным ЕГР не выявлены',
      sourceNote: 'Данные получены напрямую из ЕГР РБ (egr.gov.by) и МНС (portal.nalog.gov.by)',
    };
  }

  const isAnonymizedLabel =
    (/^(продавец|производитель|участник\s+торгов)/i.test(clean) &&
      (/\(|происх|карточк|бутб/i.test(clean) || clean.length < 30)) ||
    /\(происх\.:/i.test(clean);

  if (isAnonymizedLabel) {
    throw new Error(
      'Такой контрагент не найден в ЕГР РБ: в заявке не указано наименование компании. Пожалуйста, введите его 9-значный УНП.'
    );
  }

  // Build candidate name queries for EGR v2 name lookup (handles quotes and legal form prefixes)
  const candidates: string[] = [];
  const pushCandidate = (v: string) => {
    const trimmed = v.replace(/\s+/g, ' ').trim();
    if (trimmed.length >= 2 && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };
  pushCandidate(clean);
  const dequoted = clean.replace(/[«»"'„“]/g, ' ');
  pushCandidate(dequoted);
  const quotedMatch = clean.match(/[«"„“]([^»"”]{2,})[»"”]/);
  if (quotedMatch?.[1]) {
    pushCandidate(quotedMatch[1]);
  }
  const withoutLegalPrefix = dequoted.replace(
    /^(оао|зао|ооо|одо|сооо|чуп|уп|руп|куп|ип|чтуп|чп|пуп|сп|гу|уо|го|кфх)\s+/i,
    ''
  );
  pushCandidate(withoutLegalPrefix);

  let foundRecords: Array<Record<string, unknown>> | null = null;
  for (const cand of candidates) {
    try {
      const byName = await requestUrl(
        `https://egr.gov.by/api/v2/egr/getShortInfoByName/${encodeURIComponent(cand)}`,
        { timeoutMs: 7000 }
      );
      if (byName.ok) {
        const parsed = JSON.parse(byName.body) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          foundRecords = parsed as Array<Record<string, unknown>>;
          break;
        }
      }
    } catch {
      // try next candidate
    }
  }

  if (!foundRecords || foundRecords.length === 0) {
    throw new Error(
      'Такой контрагент не найден в ЕГР РБ. Пожалуйста, введите его 9-значный УНП.'
    );
  }

  const first = foundRecords[0];
  const foundUnp = String(first.ngrn || '');
  if (foundUnp && /^\d{9}$/.test(foundUnp)) {
    return lookupBelarusCounterparty(foundUnp);
  }
  return {
    unp: foundUnp || '—',
    fullName: String(first.vnaim || clean),
    shortName: String(first.vn || first.vnaim || clean),
    status: String((first.nsi00219 as Record<string, unknown> | undefined)?.vnsostk || 'Действующий'),
    statusCode: 'active',
    regDate: '—',
    regAuthority: 'ЕГР РБ',
    address: 'Уточните по 9-значному УНП',
    nameHistory: [],
    addressHistory: [],
    taxDebtStatus: 'Укажите УНП для проверки в МНС',
    bankruptcyStatus: 'Укажите УНП для проверки сведений о банкротстве',
    sourceNote: 'Найдено через egr.gov.by/api/v2/egr/getShortInfoByName',
  };
}
