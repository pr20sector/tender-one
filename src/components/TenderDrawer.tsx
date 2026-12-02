import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  EyeOff,
  FileText,
  RefreshCw,
  Search,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getTenderMarket } from '../data/platforms';
import type {
  ParsedDocumentResult,
  TeamMember,
  TenderComment,
  TenderFile,
  TenderItem,
  TenderStage,
  TenderWorkflowMeta,
} from '../types/tender';
import { HighlightedText } from './HighlightedText';
import { StageDropdown } from './StageDropdown';
import { formatBudget, formatDaysLeft } from './TenderTable';

interface TenderDrawerProps {
  tender: TenderItem | null;
  authToken?: string | null;
  activeKeywords: string[];
  workflow?: TenderWorkflowMeta;
  comments: TenderComment[];
  activeUser: TeamMember;
  onClose: () => void;
  onSaveTender: (id: string) => void;
  onHideTender: (id: string) => void;
  onChangeStage: (id: string, stage: TenderStage) => void;
  onAddComment: (tenderId: string, text: string) => Promise<void>;
  onLookupUnp: (unp: string) => void;
  onEnrichTender: (tenderId: string, patch: Partial<TenderItem>) => void;
}

type DetailTab = 'info' | 'lots' | 'files' | 'comments';

export function TenderDrawer({
  tender,
  authToken,
  activeKeywords,
  workflow,
  comments,
  activeUser,
  onClose,
  onSaveTender,
  onHideTender,
  onChangeStage,
  onAddComment,
  onLookupUnp,
  onEnrichTender,
}: TenderDrawerProps) {
  const [tab, setTab] = useState<DetailTab>('info');
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<{ message: string; code?: string; details?: string } | null>(null);
  const [detailRetryTick, setDetailRetryTick] = useState(0);
  const [importingHtml, setImportingHtml] = useState(false);
  const [importHtmlError, setImportHtmlError] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);

  // Document viewer + search state
  const [activeDoc, setActiveDoc] = useState<ParsedDocumentResult | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [docSearch, setDocSearch] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const docContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDetailRetryTick(0);
  }, [tender?.id]);

  useEffect(() => {
    setTab('info');
    setActiveDoc(null);
    setDocSearch('');
    setActiveMatchIdx(0);
    setDetailError(null);
    setImportHtmlError(null);

    if (!tender) return;
    const isPortal = tender.platformId !== 'ppt_butb';
    const needsButbDetail =
      tender.platformId === 'ppt_butb' &&
      !tender.butbMeta?.deliveryCondition &&
      !tender.butbMeta?.paymentTerms &&
      !tender.butbMeta?.producer &&
      tender.butbMeta?.costWithoutVat === undefined;
    const needsPortalDetail =
      isPortal &&
      detailRetryTick > 0
        ? true
        : isPortal &&
          (!tender.detailFields || tender.detailFields.length === 0) &&
          tender.files.length === 0;
    if (!needsButbDetail && !needsPortalDetail) return;

    let cancelled = false;
    setLoadingDetail(true);
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    fetch(`/api/tenders/detail?url=${encodeURIComponent(tender.url)}&platform=${tender.platformId}`, {
      headers,
    })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as {
          ok?: boolean;
          detail?: Partial<TenderItem>;
          error?: string;
          code?: string;
          details?: string;
        };
        if (cancelled) return;
        if (r.ok && data?.ok && data?.detail) {
          onEnrichTender(tender.id, data.detail);
          setDetailError(null);
        } else {
          setDetailError({
            message: data?.error || `Не удалось загрузить карточку (HTTP ${r.status})`,
            code: data?.code,
            details: data?.details,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetailError({
            message: err instanceof Error ? err.message : 'Ошибка соединения с площадкой',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tender?.id, detailRetryTick]);

  const docMatchesCount = useMemo(() => {
    if (!activeDoc?.text || !docSearch.trim()) return 0;
    const escaped = docSearch.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = activeDoc.text.match(new RegExp(escaped, 'gi'));
    return matches ? matches.length : 0;
  }, [activeDoc?.text, docSearch]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [docSearch, activeDoc?.name]);

  useEffect(() => {
    if (!docContainerRef.current || docMatchesCount === 0) return;
    const marks = docContainerRef.current.querySelectorAll('mark[data-doc-match="true"]');
    const target = marks[activeMatchIdx] as HTMLElement | undefined;
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeMatchIdx, docMatchesCount]);

  if (!tender) return null;

  const daysInfo = formatDaysLeft(tender.deadlineAt);
  const stage = workflow?.stage || 'none';
  const isSaved = Boolean(workflow?.saved);
  const isBy = getTenderMarket(tender.platformId, tender.budgetCurrency, tender.region) === 'BY';

  const handleOpenRemoteFile = async (file: TenderFile) => {
    setLoadingDoc(true);
    setActiveDoc(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/documents/parse', {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: file.url, fileName: file.name }),
      });
      const data = (await res.json()) as ParsedDocumentResult;
      setActiveDoc(data);
    } catch (err) {
      setActiveDoc({
        name: file.name,
        ext: file.ext,
        text: '',
        error: err instanceof Error ? err.message : 'Не удалось открыть документ',
      });
    } finally {
      setLoadingDoc(false);
    }
  };

  const handleUploadLocalDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingDoc(true);
    setActiveDoc(null);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/documents/parse', {
        method: 'POST',
        headers,
        body: JSON.stringify({ fileName: file.name, base64 }),
      });
      const data = (await res.json()) as ParsedDocumentResult;
      setActiveDoc(data);
    } catch (err) {
      setActiveDoc({
        name: file.name,
        ext: 'other',
        text: '',
        error: err instanceof Error ? err.message : 'Ошибка чтения файла',
      });
    } finally {
      setLoadingDoc(false);
      e.target.value = '';
    }
  };

  const handleUploadCardHtml = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !tender || tender.platformId === 'ppt_butb') return;
    setImportingHtml(true);
    setImportHtmlError(null);
    try {
      const html = await file.text();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/tender/parse-html', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          platform: tender.platformId,
          url: tender.url,
          html,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        detail?: Partial<TenderItem>;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.detail) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      onEnrichTender(tender.id, data.detail);
      setDetailError(null);
    } catch (err) {
      setImportHtmlError(err instanceof Error ? err.message : 'Не удалось разобрать HTML карточки');
    } finally {
      setImportingHtml(false);
    }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setSendingComment(true);
    try {
      await onAddComment(tender.id, commentText.trim());
      setCommentText('');
    } finally {
      setSendingComment(false);
    }
  };

  const renderHighlightedDocText = (text: string) => {
    if (!docSearch.trim()) return text;
    const escaped = docSearch.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escaped})`, 'gi');
    const parts = text.split(regex);
    let matchCounter = -1;
    return parts.map((part, idx) => {
      if (idx % 2 === 1) {
        matchCounter += 1;
        const isCurrent = matchCounter === activeMatchIdx;
        return (
          <mark
            key={idx}
            data-doc-match="true"
            className={`px-0.5 rounded-xs ${
              isCurrent ? 'bg-orange-400 text-slate-950 font-semibold' : 'bg-amber-200 text-slate-900'
            }`}
          >
            {part}
          </mark>
        );
      }
      return <span key={idx}>{part}</span>;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/35" onClick={onClose} />
      <aside
        className="relative z-10 w-full max-w-3xl bg-white border-l border-slate-200 h-full flex flex-col"
        aria-label="Детали закупки"
      >
        <div className="flex items-center justify-between px-6 h-14 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0 pr-4">
            <span className={isBy ? 'font-bold text-teal-700 whitespace-nowrap' : 'font-bold text-purple-700 whitespace-nowrap'}>
              {isBy ? 'РБ' : 'РФ'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-slate-900 whitespace-nowrap">{tender.platformName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums truncate">{tender.externalId}</span>
            <span aria-hidden="true">·</span>
            <span className={daysInfo.urgent ? 'text-amber-700 font-semibold whitespace-nowrap' : 'whitespace-nowrap'}>
              {daysInfo.text}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
            aria-label="Закрыть окно"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className={`px-6 pt-4 pb-3 border-b border-slate-200 space-y-3 shrink-0 ${
            isBy
              ? 'bg-[linear-gradient(120deg,rgba(204,251,241,0.52)_0%,rgba(248,250,253,0.88)_100%)]'
              : 'bg-[linear-gradient(120deg,rgba(243,232,255,0.56)_0%,rgba(248,250,253,0.88)_100%)]'
          }`}
        >
          <h2 className="text-base font-semibold text-slate-900 leading-snug">
            <HighlightedText text={tender.title} keywords={activeKeywords} />
          </h2>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
              {(
                [
                  { id: 'info', label: 'Сведения' },
                  { id: 'lots', label: `Лоты (${tender.lots.length})` },
                  { id: 'files', label: `Файлы (${tender.files.length})` },
                  { id: 'comments', label: `Комментарий (${comments.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <StageDropdown
                value={stage}
                onChange={(nextStage) => onChangeStage(tender.id, nextStage)}
                align="right"
              />
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'info' && (
            <div className="space-y-6">
              {loadingDetail && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Загружаем точные сведения заявки с площадки...
                </div>
              )}

              {detailError && !loadingDetail && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-amber-900">{detailError.message}</div>
                      {detailError.details && (
                        <div className="text-amber-800/90 leading-relaxed">{detailError.details}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDetailRetryTick((v) => v + 1)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 rounded-md hover:bg-amber-100 shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Повторить
                    </button>
                  </div>
                  {tender.platformId !== 'ppt_butb' &&
                    ['HTTP_403', 'BOT_VERIFICATION', 'AUTH_REQUIRED', 'SPA_BROWSER_REQUIRED'].includes(
                      detailError.code || ''
                    ) && (
                      <div className="pt-2 border-t border-amber-200/80 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-amber-800">
                          Сохраните страницу карточки в браузере (Ctrl+S, .html) и загрузите сюда:
                        </span>
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-800 bg-white border border-blue-200 rounded-md hover:bg-blue-50 cursor-pointer shrink-0">
                          <Upload className="w-3.5 h-3.5" />
                          {importingHtml ? 'Разбор HTML...' : 'Загрузить .html карточки'}
                          <input
                            type="file"
                            accept=".html,.htm"
                            onChange={handleUploadCardHtml}
                            disabled={importingHtml}
                            className="hidden"
                          />
                        </label>
                      </div>
                    )}
                  {importHtmlError && <div className="text-rose-700 font-medium">{importHtmlError}</div>}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-4 border-y border-slate-200 text-sm">
                <div>
                  <div className="text-xs text-slate-500">
                    {tender.platformId === 'ppt_butb' ? 'Стоимость партии (с НДС / итого)' : 'Сумма закупки'}
                  </div>
                  <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900">
                    {formatBudget(tender.budgetAmount, tender.budgetCurrency)}
                  </div>
                  {tender.butbMeta?.unitPrice != null && (
                    <div className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                      Цена за ед.: {tender.butbMeta.unitPrice.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}{' '}
                      {tender.budgetCurrency || 'BYN'}
                      {tender.butbMeta.qntUnits ? ` / ${tender.butbMeta.qntUnits}` : ''}
                      {tender.butbMeta.quantity != null ? ` · Кол-во: ${tender.butbMeta.quantity} ${tender.butbMeta.qntUnits || ''}` : ''}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-xs text-slate-500">
                    {tender.platformId === 'ppt_butb' ? 'Срок действия заявки' : 'Срок подачи предложений'}
                  </div>
                  <div className="mt-1 font-mono tabular-nums text-slate-800">
                    {tender.deadlineAt
                      ? new Date(tender.deadlineAt).toLocaleString('ru-RU', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : 'Не указан'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Механизм торгов · Статус</div>
                  <div className="mt-1 text-slate-800">
                    {tender.procedureType} · <span className="font-medium">{tender.statusLabel}</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">
                    {tender.platformId === 'ppt_butb' ? 'Происхождение · Местонахождение' : 'Отрасль и регион'}
                  </div>
                  <div className="mt-1 text-slate-800">
                    {tender.platformId === 'ppt_butb'
                      ? [tender.butbMeta?.originCountry || tender.country, tender.butbMeta?.location || tender.region]
                          .filter(Boolean)
                          .join(' · ')
                      : `${tender.industry} · ${tender.region}`}
                  </div>
                </div>
              </div>

              {tender.platformId === 'ppt_butb' && tender.butbMeta && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200/90 text-xs">
                  {tender.butbMeta.producer && (
                    <div>
                      <div className="text-slate-500">Производитель</div>
                      <div className="font-medium text-slate-900 mt-0.5">{tender.butbMeta.producer}</div>
                    </div>
                  )}
                  {tender.butbMeta.brandName && (
                    <div>
                      <div className="text-slate-500">Бренд / торговая марка</div>
                      <div className="font-medium text-slate-900 mt-0.5">{tender.butbMeta.brandName}</div>
                    </div>
                  )}
                  {tender.butbMeta.costWithoutVat != null && (
                    <div>
                      <div className="text-slate-500">Стоимость без НДС</div>
                      <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                        {tender.butbMeta.costWithoutVat.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}{' '}
                        {tender.budgetCurrency || 'BYN'}
                        {tender.butbMeta.vatRate != null ? ` (НДС ${tender.butbMeta.vatRate}%` : ''}
                        {tender.butbMeta.vatAmount != null
                          ? ` = ${tender.butbMeta.vatAmount.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${tender.budgetCurrency || 'BYN'})`
                          : tender.butbMeta.vatRate != null
                            ? ')'
                            : ''}
                      </div>
                    </div>
                  )}
                  {tender.butbMeta.deliveryCondition && (
                    <div>
                      <div className="text-slate-500">Условия поставки</div>
                      <div className="font-medium text-slate-900 mt-0.5">{tender.butbMeta.deliveryCondition}</div>
                    </div>
                  )}
                  {tender.butbMeta.deliveryTime && (
                    <div className="sm:col-span-2">
                      <div className="text-slate-500">Срок поставки</div>
                      <div className="font-medium text-slate-900 mt-0.5">{tender.butbMeta.deliveryTime}</div>
                    </div>
                  )}
                  {tender.butbMeta.paymentTerms && (
                    <div className="sm:col-span-2">
                      <div className="text-slate-500">Условия оплаты</div>
                      <div className="font-medium text-slate-900 mt-0.5">{tender.butbMeta.paymentTerms}</div>
                    </div>
                  )}
                  {(tender.butbMeta.tnvedCode || tender.butbMeta.gpcCode) && (
                    <div className="sm:col-span-2 space-y-1">
                      {tender.butbMeta.tnvedCode && (
                        <div>
                          <span className="text-slate-500">ТН ВЭД: </span>
                          <span className="font-mono font-semibold text-slate-900">{tender.butbMeta.tnvedCode}</span>
                          {tender.butbMeta.tnvedName ? (
                            <span className="text-slate-700"> — {tender.butbMeta.tnvedName}</span>
                          ) : null}
                        </div>
                      )}
                      {tender.butbMeta.gpcCode && (
                        <div>
                          <span className="text-slate-500">GPC: </span>
                          <span className="font-mono font-semibold text-slate-900">{tender.butbMeta.gpcCode}</span>
                          {tender.butbMeta.gpcName ? (
                            <span className="text-slate-700"> — {tender.butbMeta.gpcName}</span>
                          ) : null}
                        </div>
                      )}
                    </div>
                  )}
                  {tender.butbMeta.viewCount != null && (
                    <div>
                      <div className="text-slate-500">Просмотров на БУТБ</div>
                      <div className="font-mono tabular-nums text-slate-800 mt-0.5">{tender.butbMeta.viewCount}</div>
                    </div>
                  )}
                </div>
              )}

              {tender.platformId !== 'ppt_butb' &&
                tender.detailColumns &&
                tender.detailColumns.length > 0 && (
                  <div className="space-y-2 p-4 rounded-xl bg-slate-50 border border-slate-200/90">
                    <div className="text-xs font-semibold text-slate-700">Данные из списка площадки</div>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      {tender.detailColumns.map((col, idx) => (
                        <div key={`${col.label}-${idx}`} className="space-y-0.5 min-w-0">
                          <dt className="text-slate-500">{col.label}</dt>
                          <dd className="font-medium text-slate-900 break-words">
                            {col.href ? (
                              <a
                                href={col.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-700 hover:underline inline-flex items-center gap-1"
                              >
                                {col.value}
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              col.value
                            )}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

              {tender.platformId !== 'ppt_butb' &&
                tender.detailFields &&
                tender.detailFields.length > 0 && (
                  <div className="space-y-2 p-4 rounded-xl bg-slate-50 border border-slate-200/90">
                    <div className="text-xs font-semibold text-slate-700">Подробная карточка закупки</div>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      {tender.detailFields.map((field, idx) => (
                        <div
                          key={`${field.label}-${idx}`}
                          className={`space-y-0.5 min-w-0 ${field.value.length > 100 ? 'sm:col-span-2' : ''}`}
                        >
                          <dt className="text-slate-500">{field.label}</dt>
                          <dd className="font-medium text-slate-900 whitespace-pre-line break-words">
                            {field.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500">
                  {tender.platformId === 'ppt_butb' ? 'Продавец / Производитель' : 'Заказчик / Организатор'}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-medium text-slate-900">
                    {tender.buyer} {tender.buyerUnp ? `(${isBy ? 'УНП' : 'ИНН'} ${tender.buyerUnp})` : ''}
                  </div>
                  {(tender.buyerUnp || tender.butbMeta?.producer) && (
                    <button
                      type="button"
                      onClick={() => onLookupUnp(tender.buyerUnp || tender.butbMeta?.producer || tender.buyer)}
                      className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Проверить контрагента в ЕГР
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500">
                  {tender.platformId === 'ppt_butb' ? 'Коды ТН ВЭД / GPC' : 'Коды ОКРБ'}
                </div>
                <div className="text-sm font-mono text-slate-800">
                  {tender.okrbCodes.length > 0 ? tender.okrbCodes.join(', ') : 'Не указаны'}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500">Прямая ссылка на объявление</div>
                <a
                  href={tender.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-700 hover:underline break-all"
                >
                  {tender.url}
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500">Описание</div>
                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                  <HighlightedText text={tender.description} keywords={activeKeywords} />
                </p>
              </div>

              {tender.history.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-slate-200">
                  <div className="text-xs font-medium text-slate-500">История изменений</div>
                  <div className="space-y-1.5">
                    {tender.history.map((h, i) => (
                      <div key={i} className="text-xs text-slate-600 flex items-center gap-2">
                        <span className="font-mono tabular-nums text-slate-500">
                          {new Date(h.date).toLocaleDateString('ru-RU')}
                        </span>
                        <span className="font-medium text-slate-800">{h.field}:</span>
                        <span>{h.change}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'lots' && (
            <div className="space-y-3">
              <div className="text-xs text-slate-500">
                Позиции закупки: количество, код ОКРБ, ориентировочная стоимость и сроки по каждому лоту.
              </div>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2 px-3">Лот</th>
                      <th className="py-2 px-3">Наименование</th>
                      <th className="py-2 px-3">Кол-во</th>
                      <th className="py-2 px-3">ОКРБ</th>
                      <th className="py-2 px-3 text-right">Сумма</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {tender.lots.map((lot, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {lot.lotNumber}
                        </td>
                        <td className="py-2.5 px-3 text-slate-900">
                          <HighlightedText text={lot.title} keywords={activeKeywords} />
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">{lot.quantity}</td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {lot.okrbCode}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {formatBudget(lot.budgetAmount, lot.budgetCurrency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'files' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600">
                  Открывайте DOCX, XLSX и PDF прямо в кабинете без скачивания, с поиском по тексту.
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer transition-colors whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" />
                  Открыть файл с ПК (.docx / .xlsx / .pdf)
                  <input
                    type="file"
                    accept=".docx,.xlsx,.xls,.pdf,.csv,.txt"
                    onChange={handleUploadLocalDoc}
                    className="hidden"
                  />
                </label>
              </div>

              {tender.files.length === 0 ? (
                <div className="p-4 border border-slate-200 rounded-lg bg-slate-50 text-sm text-slate-600">
                  На этой площадке к данной позиции прикреплённых файлов не найдено. Вы можете открыть документ с
                  площадки по ссылке или загрузить конкурсный файл с компьютера выше, чтобы выполнить поиск по тексту.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {tender.files.map((file) => (
                    <div key={file.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText className="w-4 h-4 text-blue-700 shrink-0" />
                        <span className="text-sm text-slate-900 truncate">{file.name}</span>
                        <span className="text-xs font-mono text-slate-500 uppercase">{file.ext}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenRemoteFile(file)}
                        className="px-3 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap"
                      >
                        Открыть и искать
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {loadingDoc && (
                <div className="p-6 text-center text-sm text-slate-500 border border-slate-200 rounded-lg">
                  Извлечение текста и таблиц из документа...
                </div>
              )}

              {activeDoc && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900 truncate">{activeDoc.name}</div>
                    <div className="flex items-center gap-1.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={docSearch}
                          onChange={(e) => setDocSearch(e.target.value)}
                          placeholder="Поиск в документе..."
                          className="pl-7 pr-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      </div>
                      {docMatchesCount > 0 && (
                        <>
                          <span className="text-xs font-mono tabular-nums text-slate-600 px-1">
                            {activeMatchIdx + 1} / {docMatchesCount}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setActiveMatchIdx((i) => (i - 1 + docMatchesCount) % docMatchesCount)
                            }
                            className="p-1 text-slate-600 hover:bg-slate-200 rounded"
                            aria-label="Предыдущее совпадение"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveMatchIdx((i) => (i + 1) % docMatchesCount)}
                            className="p-1 text-slate-600 hover:bg-slate-200 rounded"
                            aria-label="Следующее совпадение"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div ref={docContainerRef} className="p-4 max-h-96 overflow-y-auto bg-white text-sm">
                    {activeDoc.error ? (
                      <div className="text-rose-700">{activeDoc.error}</div>
                    ) : activeDoc.sheets && activeDoc.sheets.length > 0 && !docSearch.trim() ? (
                      <div className="space-y-4">
                        {activeDoc.sheets.map((sheet) => (
                          <div key={sheet.name} className="space-y-1.5">
                            <div className="text-xs font-semibold text-slate-600">Лист: {sheet.name}</div>
                            <div className="overflow-x-auto border border-slate-200 rounded">
                              <table className="w-full text-xs border-collapse">
                                <tbody>
                                  {sheet.rows.slice(0, 60).map((r, rIdx) => (
                                    <tr key={rIdx} className="border-b border-slate-100">
                                      {r.map((cell, cIdx) => (
                                        <td key={cIdx} className="px-2 py-1 border-r border-slate-100">
                                          {cell}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <pre className="whitespace-pre-wrap font-sans text-slate-800 leading-relaxed">
                        {renderHighlightedDocText(activeDoc.text || 'Текст документа пуст.')}
                      </pre>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'comments' && (
            <div className="space-y-4">
              <form onSubmit={handlePostComment} className="space-y-2">
                <label className="block text-xs font-medium text-slate-600">
                  Заметка для коллег (от имени: {activeUser.name})
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Например: запросить КП у поставщика до пятницы, проверить УНП..."
                    className="flex-1 px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={sendingComment || !commentText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Send className="w-4 h-4" />
                    Добавить
                  </button>
                </div>
              </form>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                {comments.length === 0 ? (
                  <div className="p-6 text-center text-sm text-slate-500">
                    Комментариев по этой закупке пока нет.
                  </div>
                ) : (
                  comments.map((c) => (
                    <div key={c.id} className="p-3.5 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900">{c.authorName}</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {new Date(c.createdAt).toLocaleString('ru-RU')}
                        </span>
                      </div>
                      <p className="text-sm text-slate-700">{c.text}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSaveTender(tender.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                isSaved
                  ? 'bg-blue-50 border-blue-200 text-blue-800'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" fill={isSaved ? 'currentColor' : 'none'} />
              {isSaved ? 'В сохранённых' : 'Сохранить'}
            </button>
            <button
              type="button"
              onClick={() => {
                onHideTender(tender.id);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 hover:text-rose-700 transition-colors whitespace-nowrap"
            >
              <EyeOff className="w-3.5 h-3.5" />
              Скрыть
            </button>
          </div>

          <a
            href={tender.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
          >
            Перейти к первоисточнику
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </aside>
    </div>
  );
}
