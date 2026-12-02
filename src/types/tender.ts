export type PlatformId =
  | 'ppt_butb'
  | 'goszakupki'
  | 'icetrade'
  | 'gias'
  | 'ahstep';

export type PortalPlatformId = 'goszakupki' | 'icetrade' | 'gias' | 'ahstep';

export interface TenderSearchParams {
  num?: string;
  iceGiasNum?: string;
  text?: string;
  unp?: string;
  customer_text?: string;
  unpParticipant?: string;
  participant_text?: string;
  price_from?: string;
  price_to?: string;
  created_from?: string;
  created_to?: string;
  request_end_from?: string;
  request_end_to?: string;
  auction_date_from?: string;
  auction_date_to?: string;
  industry?: string;
  type?: string;
  status?: string;
  region?: string;
  appeal?: string;
  funds?: string;
  okrb?: string;
  period?: string;
  // БУТБ (ppt.butb.by) multi-parameter filter fields
  tnved?: string;
  fabricator?: string;
  description?: string;
  country?: string;
  currency?: string;
  isProducer?: string;
  statusOffer?: string;
}

export interface PlatformSyncStatus {
  platformId: PlatformId;
  tableName: string;
  storedCount: number;
  pricedCount: number;
  lastPolledAt: string | null;
  lastSuccessAt: string | null;
  lastStatus: 'ok' | 'error' | 'idle';
  lastError: string | null;
  latencyMs: number;
  hasCookie?: boolean;
}

export type SubscriptionPlanId = 'month_1' | 'month_3' | 'year_1';

export interface ClientAccount {
  id: string;
  unp: string;
  email: string;
  phone: string;
  companyName: string;
  planId: SubscriptionPlanId;
  trialEndsAt: string;
  subscriptionEndsAt: string | null;
  paidTotalByn: number;
  subscriptionStatus: 'trial' | 'active' | 'expired';
  createdAt: string;
}

export type SubscriptionReceiptStatus = 'trial' | 'paid' | 'cancelled';

export interface SubscriptionReceipt {
  id: number;
  receiptNumber: string;
  clientId: string;
  planId: SubscriptionPlanId;
  planLabel: string;
  durationDays: number;
  paymentStatus: SubscriptionReceiptStatus;
  amountByn: number;
  startsAt: string;
  endsAt: string;
  note: string;
  createdAt: string;
  cancelledAt?: string | null;
}

export interface ClientBillingResponse {
  ok: boolean;
  client: ClientAccount;
  effectiveStatus: 'trial' | 'active' | 'expired';
  effectiveEndsAt: string;
  daysLeft: number;
  hoursLeft: number;
  receipts: SubscriptionReceipt[];
}

export interface AuthSessionResponse {
  ok: boolean;
  token: string;
  client: ClientAccount;
  isAdmin?: boolean;
  ownerToken?: string;
  staffMember?: {
    id: string;
    name: string;
    role: 'admin' | 'manager';
  };
}

export type TenderStatus = 'active' | 'awarded' | 'closed' | 'unknown';

export type TenderStage = 'none' | 'studying' | 'preparing' | 'submitted' | 'won';

export interface TenderLot {
  lotNumber: string;
  title: string;
  quantity: string;
  okrbCode: string;
  budgetAmount: number | null;
  budgetCurrency: string | null;
  deadlineAt: string | null;
}

export interface TenderFile {
  id: string;
  name: string;
  ext: 'docx' | 'xlsx' | 'pdf' | 'other';
  url: string;
  sizeLabel?: string;
}

export interface TenderHistoryEntry {
  date: string;
  field: string;
  change: string;
}

export interface TenderButbMeta {
  orderType: 'offers_substitution' | 'offers' | 'demands';
  unitPrice?: number | null;
  costWithoutVat?: number | null;
  fullCostWithVat?: number | null;
  vatRate?: number | null;
  vatAmount?: number | null;
  quantity?: number | null;
  qntUnits?: string | null;
  producer?: string | null;
  brandName?: string | null;
  originCountry?: string | null;
  isOriginBelarus?: boolean | null;
  isProducer?: boolean | null;
  location?: string | null;
  tnvedCode?: string | null;
  tnvedName?: string | null;
  gpcCode?: string | null;
  gpcName?: string | null;
  deliveryCondition?: string | null;
  deliveryTime?: string | null;
  paymentTerms?: string | null;
  bidCount?: number | null;
  viewCount?: number | null;
}

export interface TenderItem {
  id: string;
  externalId: string;
  platformId: PlatformId;
  platformName: string;
  title: string;
  description: string;
  buyer: string;
  buyerUnp: string;
  region: string;
  country: string;
  industry: string;
  procedureType: string;
  okrbCodes: string[];
  budgetAmount: number | null;
  budgetCurrency: string | null;
  hasPrice?: boolean;
  publishedAt: string | null;
  deadlineAt: string | null;
  status: TenderStatus;
  statusLabel: string;
  url: string;
  rawFormat: 'REST JSON' | 'HTML (Cheerio)';
  lots: TenderLot[];
  files: TenderFile[];
  history: TenderHistoryEntry[];
  butbMeta?: TenderButbMeta;
  detailColumns?: Array<{ label: string; value: string; href?: string }>;
  detailFields?: Array<{ label: string; value: string }>;
}

export interface PlatformStat {
  id: PlatformId;
  name: string;
  status: 'ok' | 'error';
  count: number;
  latencyMs: number;
  endpoint: string;
  format: string;
  error?: string;
}

export interface KeywordEntry {
  id: string;
  word: string;
  enabled: boolean;
}

export interface SavedFilter {
  id: string;
  name: string;
  enabled?: boolean;
  keywords: string[];
  excludeWords: string[];
  industries: string[];
  okrbCodes: string[];
  unpList: string[];
  platforms: PlatformId[];
  region: string;
  minBudget: number | null;
  maxBudget: number | null;
  assignedToIds: string[];
  newCount?: number;
}

export interface TenderComment {
  id: string;
  tenderId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface TenderWorkflowMeta {
  saved: boolean;
  hidden: boolean;
  stage: TenderStage;
  updatedBy: string;
  updatedAt: string;
}

export interface TeamMember {
  id: string;
  name: string;
  role: 'admin' | 'manager';
  position: string;
  email: string;
  login?: string;
}

export interface CounterpartyDossier {
  unp: string;
  fullName: string;
  shortName: string;
  status: string;
  statusCode: 'active' | 'liquidating' | 'bankrupt' | 'unknown';
  regDate: string;
  regAuthority: string;
  address: string;
  nameHistory: Array<{ date: string; value: string }>;
  addressHistory: Array<{ date: string; value: string }>;
  taxDebtStatus: string;
  bankruptcyStatus: string;
  sourceNote: string;
}

export interface WorkspaceState {
  keywords: KeywordEntry[];
  filters: SavedFilter[];
  myOkrbCodes: string[];
  workflow: Record<string, TenderWorkflowMeta>;
  comments: Record<string, TenderComment[]>;
  team: TeamMember[];
  activeUserId: string;
  lastVisitedAt: string;
  seenTenderIds?: string[];
  cachedTenders: TenderItem[];
  disabledPlatforms?: PlatformId[];
}

export interface SearchProgressEvent {
  type: 'progress' | 'items' | 'done' | 'error';
  current?: number;
  total?: number;
  percent?: number;
  platformId?: PlatformId;
  platformName?: string;
  keyword?: string;
  foundSoFar?: number;
  totalCount?: number;
  keywordTotalCounts?: Record<string, number>;
  items?: TenderItem[];
  platformStats?: PlatformStat[];
  fetchedAt?: string;
  message?: string;
}

export interface ParsedDocumentResult {
  name: string;
  ext: string;
  text: string;
  html?: string;
  sheets?: Array<{ name: string; rows: string[][] }>;
  error?: string;
}

export type IssueStatus = 'open' | 'in_progress' | 'resolved';
export type IssuePriority = 'normal' | 'high';

export interface IssueReport {
  id: string;
  clientId: string | null;
  unp: string;
  companyName: string;
  contact: string;
  section: string;
  category: string;
  priority: IssuePriority;
  description: string;
  status: IssueStatus;
  ownerNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContactRequestItem {
  id: number;
  name: string;
  contact: string;
  message: string;
  createdAt: string;
}

export interface OwnerStaffAccountRow {
  id: string;
  login: string;
  name: string;
  position: string;
  role: 'admin' | 'manager';
  createdAt: string;
}

export interface OwnerClientRow {
  id: string;
  unp: string;
  email: string;
  phone: string;
  companyName: string;
  planId: SubscriptionPlanId;
  planLabel: string;
  planPriceByn: number;
  subscriptionStatus: 'trial' | 'active' | 'expired';
  effectiveStatus: 'trial' | 'active' | 'expired';
  trialEndsAt: string;
  subscriptionEndsAt: string | null;
  effectiveEndsAt: string;
  daysLeft: number;
  paidTotalByn: number;
  expectedValueByn: number;
  createdAt: string;
  lastVisitedAt: string;
  keywordsCount: number;
  filtersCount: number;
  savedCount: number;
  teamCount: number;
  receipts: SubscriptionReceipt[];
  staffAccounts: OwnerStaffAccountRow[];
}

export interface OwnerPlanBreakdown {
  planId: SubscriptionPlanId;
  durationLabel: string;
  priceByn: number;
  totalClients: number;
  trialClients: number;
  activePaidClients: number;
  expiredClients: number;
  earnedByn: number;
  potentialByn: number;
}

export interface OwnerSectionStat {
  id: string;
  sectionName: string;
  primaryMetricLabel: string;
  primaryMetricValue: number;
  secondaryMetricLabel: string;
  secondaryMetricValue: number;
  activeClientsUsing: number;
}

export interface OwnerAnalyticsSummary {
  periodFrom: string | null;
  periodTo: string | null;
  totalClients: number;
  newClientsInPeriod: number;
  trialClients: number;
  activePaidClients: number;
  expiredClients: number;
  expiringSoonCount: number;
  earnedInPeriodByn: number;
  earnedAllTimeByn: number;
  potentialFromTrialsByn: number;
  projectedWithRegisteredInPeriodByn: number;
  totalWithRegisteredAllTimeByn: number;
  openIssuesCount: number;
  contactRequestsCount: number;
}

export interface OwnerAnalyticsResponse {
  ok: boolean;
  summary: OwnerAnalyticsSummary;
  planBreakdown: OwnerPlanBreakdown[];
  sections: OwnerSectionStat[];
  platformCoverage: Array<{ platformId: string; count: number }>;
  clients: OwnerClientRow[];
  issues: IssueReport[];
  contactRequests: ContactRequestItem[];
}

