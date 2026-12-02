import type { KeywordEntry, SavedFilter, TenderItem } from '../types/tender.ts';

export const DEFAULT_KEYWORDS_LIST: string[] = [];

export function createDefaultKeywordEntries(): KeywordEntry[] {
  return [];
}

export function normalizeText(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').trim();
}

const RU_ENDINGS = [
  'ами',
  'ями',
  'овь',
  'ями',
  'иями',
  'его',
  'ого',
  'ему',
  'ому',
  'ыми',
  'ими',
  'ый',
  'ий',
  'ым',
  'им',
  'ых',
  'их',
  'ую',
  'юю',
  'ая',
  'яя',
  'ое',
  'ее',
  'ые',
  'ие',
  'ов',
  'ев',
  'ей',
  'ом',
  'ем',
  'ах',
  'ях',
  'ка',
  'ки',
  'ку',
  'ой',
  'а',
  'я',
  'ы',
  'и',
  'у',
  'ю',
  'е',
  'о',
];

export function extractStem(word: string): string {
  const norm = normalizeText(word);
  if (norm.length <= 4) return norm;
  for (const ending of RU_ENDINGS) {
    if (norm.endsWith(ending) && norm.length - ending.length >= 3) {
      return norm.slice(0, norm.length - ending.length);
    }
  }
  return norm;
}

export function buildMatchTokens(phrase: string): string[] {
  const norm = normalizeText(phrase);
  if (!norm) return [];
  const words = norm.split(/[\s,.;:()/"«»]+/).filter((w) => w.length >= 2);
  if (words.length <= 1) {
    const stem = extractStem(norm);
    return stem ? [stem] : [];
  }
  return words.map(extractStem).filter(Boolean);
}

export function splitKeywordCascadeStages(phrase: string): string[] {
  return phrase
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function matchesSingleStagePhrase(normHaystack: string, stage: string): boolean {
  const normPhrase = normalizeText(stage);
  if (!normPhrase) return false;
  if (normHaystack.includes(normPhrase)) return true;

  const words = normPhrase.split(/\s+/).filter((w) => w.length >= 1);
  if (words.length === 0) return false;

  // Every word/stem in this stage must appear in the haystack
  return words.every((w) => {
    if (w.length === 1) {
      const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-zа-я0-9])${escaped}($|[^a-zа-я0-9])`).test(normHaystack);
    }
    const stem = extractStem(w);
    return stem.length >= 2 && normHaystack.includes(stem);
  });
}

export function matchesPhrase(haystack: string, phrase: string): boolean {
  const normHaystack = normalizeText(haystack);
  if (!normHaystack) return false;

  const stages = splitKeywordCascadeStages(phrase);
  if (stages.length === 0) return false;

  return stages.every((stage) => matchesSingleStagePhrase(normHaystack, stage));
}

export function findMatchedKeywords(text: string, keywords: string[]): string[] {
  if (!text || keywords.length === 0) return [];
  const matched: string[] = [];
  for (const kw of keywords) {
    if (matchesPhrase(text, kw)) {
      matched.push(kw);
    }
  }
  return matched;
}

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

export function splitHighlightSegments(text: string, keywords: string[]): HighlightSegment[] {
  if (!text || keywords.length === 0) return [{ text, highlighted: false }];

  const stems = Array.from(
    new Set(
      keywords
        .flatMap((kw) => normalizeText(kw).split(/[\s,;]+/))
        .map(extractStem)
        .filter((s) => s.length >= 3)
    )
  );

  if (stems.length === 0) return [{ text, highlighted: false }];

  const escaped = stems.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // Match whole word or stem-prefixed Cyrillic/Latin word inside the original text
  const normSource = text.replace(/ё/gi, (m) => (m === 'Ё' ? 'Е' : 'е'));
  const regex = new RegExp(`(${escaped.join('|')})[а-яa-z0-9-]*`, 'gi');

  const segments: HighlightSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(normSource)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), highlighted: false });
    }
    const endIdx = match.index + match[0].length;
    segments.push({ text: text.slice(match.index, endIdx), highlighted: true });
    lastIndex = endIdx;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), highlighted: false });
  }

  return segments.length > 0 ? segments : [{ text, highlighted: false }];
}

function matchesFilterRegion(item: TenderItem, rawRegion: string): boolean {
  const normReg = normalizeText(rawRegion);
  if (!normReg || normReg === 'вся беларусь') return true;

  const target = normalizeText(`${item.region} ${item.buyer} ${item.country || ''} ${item.description}`);
  if (target.includes(normReg)) return true;

  if (normReg === 'г. минск' || normReg === 'минск') {
    return target.includes('минск') && !target.includes('минская');
  }
  if (normReg === 'минская область') {
    return target.includes('минская') || target.includes('минск. обл');
  }
  if (normReg.includes('брест')) return target.includes('брест');
  if (normReg.includes('витеб')) return target.includes('витеб');
  if (normReg.includes('гомел')) return target.includes('гомел');
  if (normReg.includes('гродн')) return target.includes('гродн');
  if (normReg.includes('могил')) return target.includes('могил');
  if (normReg.includes('россия')) {
    return (
      target.includes('росс') ||
      target.includes('рф') ||
      target.includes('москв') ||
      target.includes('снг')
    );
  }
  return false;
}

export function matchesSavedFilter(item: TenderItem, filter: SavedFilter): boolean {
  if (filter.platforms.length > 0 && !filter.platforms.includes(item.platformId)) {
    return false;
  }

  const haystack = [
    item.title,
    item.description,
    item.buyer,
    item.region,
    item.country || '',
    item.industry,
    item.butbMeta?.tnvedCode || '',
    item.lots.map((l) => l.title).join(' '),
  ]
    .filter(Boolean)
    .join(' ');

  if (filter.excludeWords.some((ex) => ex.trim() && matchesPhrase(haystack, ex))) {
    return false;
  }

  const cleanKeywords = filter.keywords.map((kw) => kw.trim()).filter(Boolean);
  if (cleanKeywords.length > 0) {
    const allMatch = cleanKeywords.every((kw) => matchesPhrase(haystack, kw));
    if (!allMatch) return false;
  }

  if (filter.okrbCodes.length > 0) {
    const itemCodes = [
      ...item.okrbCodes,
      item.butbMeta?.tnvedCode || '',
      ...item.lots.map((l) => l.okrbCode),
    ].filter(Boolean);
    const matchesOkrb = filter.okrbCodes.some((code) => itemCodes.some((ic) => ic.startsWith(code.trim())));
    if (itemCodes.length > 0 && !matchesOkrb) return false;
  }

  if (filter.unpList.length > 0) {
    if (!item.buyerUnp || !filter.unpList.includes(item.buyerUnp.trim())) {
      return false;
    }
  }

  if (!matchesFilterRegion(item, filter.region)) {
    return false;
  }

  if (filter.industries.length > 0) {
    const ind = normalizeText(item.industry);
    if (!filter.industries.some((fInd) => ind.includes(normalizeText(fInd)))) {
      return false;
    }
  }

  if (filter.minBudget !== null && item.budgetAmount !== null && item.budgetAmount < filter.minBudget) {
    return false;
  }
  if (filter.maxBudget !== null && item.budgetAmount !== null && item.budgetAmount > filter.maxBudget) {
    return false;
  }

  return true;
}
