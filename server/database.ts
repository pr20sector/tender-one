import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from 'sql.js';
import { fileURLToPath } from 'url';
import type {
  ClientAccount,
  ClientBillingResponse,
  ContactRequestItem,
  IssuePriority,
  IssueReport,
  IssueStatus,
  OwnerAnalyticsResponse,
  OwnerClientRow,
  OwnerPlanBreakdown,
  OwnerSectionStat,
  OwnerStaffAccountRow,
  PlatformId,
  PlatformSyncStatus,
  SubscriptionPlanId,
  SubscriptionReceipt,
  SubscriptionReceiptStatus,
  TeamMember,
  TenderComment,
  TenderItem,
  TenderSearchParams,
  TenderWorkflowMeta,
  WorkspaceState,
} from '../src/types/tender.ts';
import { matchesPhrase } from '../src/utils/keywordMatcher.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_SQLITE_PATH = path.resolve(__dirname, '..', 'data', 'tender_one.sqlite');

export const PLATFORM_TABLE_MAP: Record<PlatformId, string> = {
  ppt_butb: 'platform_tenders_ppt_butb',
  goszakupki: 'platform_tenders_goszakupki',
  icetrade: 'platform_tenders_icetrade',
  gias: 'platform_tenders_gias',
  ahstep: 'platform_tenders_ahstep',
};

export const ALL_PLATFORM_IDS_SERVER: PlatformId[] = [
  'ppt_butb',
  'goszakupki',
  'icetrade',
  'gias',
  'ahstep',
];

const MAX_ROWS_PER_PLATFORM_TABLE = 50000;
const MONITORING_START_DATE_KEY = 'monitoring_start_date';
const DEADLINE_CUTOFF_MIGRATION_KEY = 'deadline_cutoff_migration_v2';

export function getMinskYmd(input: Date | string | number = new Date()): string | null {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Minsk',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function minskStartIsoFromYmd(ymd: string): string {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return new Date(0).toISOString();
  return new Date(`${ymd}T00:00:00+03:00`).toISOString();
}

export function getCurrentMinDeadlineYmd(): string {
  return getMinskYmd(new Date()) || new Date().toISOString().slice(0, 10);
}

export function getMonitoringStartDateSync(): string {
  return getCurrentMinDeadlineYmd();
}

export function isTenderDeadlineActive(
  item: Pick<TenderItem, 'deadlineAt' | 'status'>,
  minDeadlineYmd: string = getCurrentMinDeadlineYmd()
): boolean {
  if (!minDeadlineYmd) return true;
  if (item.deadlineAt) {
    const deadYmd = getMinskYmd(item.deadlineAt);
    if (deadYmd) {
      return deadYmd >= minDeadlineYmd;
    }
  }
  return item.status !== 'closed';
}

export function isTenderOnOrAfterStartDate(
  item: Pick<TenderItem, 'deadlineAt' | 'status'>,
  minDeadlineYmd: string = getCurrentMinDeadlineYmd()
): boolean {
  return isTenderDeadlineActive(item, minDeadlineYmd);
}

function getSqlitePath(): string {
  const custom = process.env.SQLITE_PATH?.trim();
  return custom ? path.resolve(custom) : DEFAULT_SQLITE_PATH;
}

interface StoredSubscriptionRecord {
  id: number;
  clientId: string;
  planId: SubscriptionPlanId;
  paymentStatus: SubscriptionReceiptStatus;
  amountByn: number;
  startsAt: string;
  endsAt: string;
  note: string;
  cancelledAt?: string | null;
  createdAt: string;
}

interface StoredStaffRecord {
  id: string;
  clientId: string;
  login: string;
  passwordHash: string;
  name: string;
  position: string;
  role: 'admin' | 'manager';
  createdAt: string;
}

function loadOrCreateSessionSecret(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) return Buffer.from(envSecret, 'utf8');
  const secretFile = path.resolve(__dirname, '..', 'data', '.session_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf8').trim();
      if (saved.length >= 32) {
        return Buffer.from(saved, 'hex');
      }
    }
    const dir = path.dirname(secretFile);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return Buffer.from(generated, 'hex');
  } catch {
    return crypto.randomBytes(32);
  }
}

const SESSION_SECRET: Buffer = loadOrCreateSessionSecret();

let sqliteDbPromise: Promise<SqlJsDatabase> | null = null;

export function isMysqlConfigured(): boolean {
  return false;
}

function persistSqliteDb(db: SqlJsDatabase): void {
  const sqliteFile = getSqlitePath();
  const dir = path.dirname(sqliteFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${sqliteFile}.tmp`;
  fs.writeFileSync(tmpPath, Buffer.from(db.export()));
  fs.renameSync(tmpPath, sqliteFile);
}

function sqliteAll<T = Record<string, SqlValue>>(
  db: SqlJsDatabase,
  sql: string,
  params: SqlValue[] = []
): T[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function sqliteGet<T = Record<string, SqlValue>>(
  db: SqlJsDatabase,
  sql: string,
  params: SqlValue[] = []
): T | null {
  const rows = sqliteAll<T>(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function sqliteRun(db: SqlJsDatabase, sql: string, params: SqlValue[] = [], persist = true): void {
  db.run(sql, params);
  if (persist) {
    persistSqliteDb(db);
  }
}

function ensureSqliteSchema(db: SqlJsDatabase): void {
  db.run('PRAGMA foreign_keys = ON;');

  db.run(`
    CREATE TABLE IF NOT EXISTS clients (
      id TEXT PRIMARY KEY NOT NULL,
      unp TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL,
      company_name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      plan_id TEXT NOT NULL DEFAULT 'month_1' CHECK (plan_id IN ('month_1', 'month_3', 'year_1')),
      subscription_status TEXT NOT NULL DEFAULT 'trial' CHECK (subscription_status IN ('trial', 'active', 'expired')),
      trial_ends_at TEXT NOT NULL,
      subscription_ends_at TEXT NULL,
      paid_total_byn REAL NOT NULL DEFAULT 0.0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS client_workspaces (
      client_id TEXT PRIMARY KEY NOT NULL,
      keywords_json TEXT NOT NULL,
      filters_json TEXT NOT NULL,
      my_okrb_json TEXT NOT NULL,
      disabled_platforms_json TEXT NULL,
      team_json TEXT NOT NULL,
      active_user_id TEXT NOT NULL DEFAULT 'usr-admin',
      annual_plans_json TEXT NOT NULL,
      seen_tender_ids_json TEXT NOT NULL,
      cached_tenders_json TEXT NOT NULL,
      last_visited_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS client_workflow (
      client_id TEXT NOT NULL,
      tender_id TEXT NOT NULL,
      saved INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'none' CHECK (stage IN ('none', 'studying', 'preparing', 'submitted', 'won')),
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (client_id, tender_id),
      FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS client_comments (
      id TEXT PRIMARY KEY NOT NULL,
      client_id TEXT NOT NULL,
      tender_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS client_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      plan_id TEXT NOT NULL CHECK (plan_id IN ('month_1', 'month_3', 'year_1')),
      payment_status TEXT NOT NULL DEFAULT 'trial' CHECK (payment_status IN ('trial', 'paid', 'cancelled')),
      amount_byn REAL NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      cancelled_at TEXT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS contact_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      contact TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS owner_settings (
      id INTEGER PRIMARY KEY NOT NULL DEFAULT 1,
      admin_passcode_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS issue_reports (
      id TEXT PRIMARY KEY NOT NULL,
      client_id TEXT NULL,
      unp TEXT NOT NULL DEFAULT '',
      company_name TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL,
      section TEXT NOT NULL DEFAULT 'Общий раздел',
      category TEXT NOT NULL DEFAULT 'Другое',
      priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high')),
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
      owner_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS company_staff (
      id TEXT PRIMARY KEY NOT NULL,
      client_id TEXT NOT NULL,
      login TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      position TEXT NOT NULL DEFAULT 'Специалист по закупкам',
      role TEXT NOT NULL DEFAULT 'manager' CHECK (role IN ('admin', 'manager')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS shared_tender_cache (
      cache_key TEXT PRIMARY KEY NOT NULL,
      source TEXT NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}',
      payload_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_accessed_at TEXT NOT NULL
    )
  `);

  // Dedicated table for each of the 5 platforms with explicit `has_price` mark
  for (const pid of ALL_PLATFORM_IDS_SERVER) {
    const tableName = PLATFORM_TABLE_MAP[pid];
    db.run(`
      CREATE TABLE IF NOT EXISTS ${tableName} (
        id TEXT PRIMARY KEY NOT NULL,
        external_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        buyer TEXT NOT NULL DEFAULT '',
        buyer_unp TEXT NOT NULL DEFAULT '',
        region TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT '',
        budget_amount REAL NULL,
        budget_currency TEXT NULL,
        has_price INTEGER NOT NULL DEFAULT 0,
        published_at TEXT NULL,
        deadline_at TEXT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        okrb_json TEXT NOT NULL DEFAULT '[]',
        search_text TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    db.run(
      `CREATE INDEX IF NOT EXISTS idx_${pid}_has_price ON ${tableName} (has_price, budget_amount)`
    );
    db.run(
      `CREATE INDEX IF NOT EXISTS idx_${pid}_dates ON ${tableName} (published_at, deadline_at)`
    );
    db.run(`CREATE INDEX IF NOT EXISTS idx_${pid}_updated ON ${tableName} (updated_at)`);
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS platform_sync_state (
      platform_id TEXT PRIMARY KEY NOT NULL,
      table_name TEXT NOT NULL,
      stored_count INTEGER NOT NULL DEFAULT 0,
      priced_count INTEGER NOT NULL DEFAULT 0,
      last_polled_at TEXT NULL,
      last_success_at TEXT NULL,
      last_status TEXT NOT NULL DEFAULT 'idle',
      last_error TEXT NULL,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  const nowIso = new Date().toISOString();
  const todayYmd = getCurrentMinDeadlineYmd();
  const minUtcIso = minskStartIsoFromYmd(todayYmd);

  const migrationRow = sqliteGet<{ value: string }>(
    db,
    'SELECT value FROM app_settings WHERE key = ? LIMIT 1',
    [DEADLINE_CUTOFF_MIGRATION_KEY]
  );
  const needsCacheReset = migrationRow?.value !== 'deadline_v2';

  for (const pid of ALL_PLATFORM_IDS_SERVER) {
    const tableName = PLATFORM_TABLE_MAP[pid];
    db.run(
      `DELETE FROM ${tableName} WHERE deadline_at IS NOT NULL AND deadline_at != '' AND deadline_at < ?`,
      [minUtcIso]
    );

    const counts = sqliteGet<{ total_cnt: number; priced_cnt: number }>(
      db,
      `SELECT COUNT(*) AS total_cnt, COALESCE(SUM(CASE WHEN has_price = 1 THEN 1 ELSE 0 END), 0) AS priced_cnt FROM ${tableName}`
    );
    db.run(
      `INSERT INTO platform_sync_state (
        platform_id, table_name, stored_count, priced_count, last_polled_at, last_success_at, last_status, last_error, latency_ms, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, 'idle', NULL, 0, ?)
      ON CONFLICT(platform_id) DO UPDATE SET
        stored_count = excluded.stored_count,
        priced_count = excluded.priced_count,
        updated_at = excluded.updated_at`,
      [pid, tableName, Number(counts?.total_cnt || 0), Number(counts?.priced_cnt || 0), nowIso]
    );
  }

  if (needsCacheReset) {
    db.run('DELETE FROM shared_tender_cache');
    db.run(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [DEADLINE_CUTOFF_MIGRATION_KEY, 'deadline_v2', nowIso]
    );
  }

  db.run(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [MONITORING_START_DATE_KEY, todayYmd, nowIso]
  );

  persistSqliteDb(db);
}

export async function getAppSetting(key: string): Promise<string | null> {
  const db = await getSqliteDb();
  const row = sqliteGet<{ value: string }>(
    db,
    'SELECT value FROM app_settings WHERE key = ? LIMIT 1',
    [key]
  );
  return row ? String(row.value) : null;
}

export async function setAppSetting(key: string, value: string): Promise<void> {
  const db = await getSqliteDb();
  sqliteRun(
    db,
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, new Date().toISOString()]
  );
}

export async function getMonitoringStartDate(): Promise<string> {
  await getSqliteDb();
  return getCurrentMinDeadlineYmd();
}

export async function purgeExpiredPlatformTenders(minDeadlineYmd: string = getCurrentMinDeadlineYmd()): Promise<void> {
  const db = await getSqliteDb();
  const minUtcIso = minskStartIsoFromYmd(minDeadlineYmd);
  const nowIso = new Date().toISOString();
  for (const pid of ALL_PLATFORM_IDS_SERVER) {
    const tableName = PLATFORM_TABLE_MAP[pid];
    sqliteRun(
      db,
      `DELETE FROM ${tableName} WHERE deadline_at IS NOT NULL AND deadline_at != '' AND deadline_at < ?`,
      [minUtcIso],
      false
    );
    const counts = sqliteGet<{ total_cnt: number; priced_cnt: number }>(
      db,
      `SELECT COUNT(*) AS total_cnt, COALESCE(SUM(CASE WHEN has_price = 1 THEN 1 ELSE 0 END), 0) AS priced_cnt FROM ${tableName}`
    );
    sqliteRun(
      db,
      `UPDATE platform_sync_state SET stored_count = ?, priced_count = ?, updated_at = ? WHERE platform_id = ?`,
      [Number(counts?.total_cnt || 0), Number(counts?.priced_cnt || 0), nowIso, pid],
      false
    );
  }
  persistSqliteDb(db);
}

async function getSqliteDb(): Promise<SqlJsDatabase> {
  if (!sqliteDbPromise) {
    sqliteDbPromise = (async () => {
      const SQL = await initSqlJs({
        locateFile: (file: string) => path.resolve(__dirname, '..', 'node_modules', 'sql.js', 'dist', file),
      });
      const sqliteFile = getSqlitePath();
      const db = fs.existsSync(sqliteFile)
        ? new SQL.Database(fs.readFileSync(sqliteFile))
        : new SQL.Database();
      ensureSqliteSchema(db);
      return db;
    })();
  }
  return sqliteDbPromise;
}

export async function initializeDatabase(): Promise<'sqlite'> {
  await getSqliteDb();
  return 'sqlite';
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export interface SessionTokenPayload {
  clientId: string;
  memberId?: string;
  memberRole: 'admin' | 'manager';
}

export function signSessionToken(
  clientId: string,
  staff?: { memberId: string; memberRole: 'admin' | 'manager' }
): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: clientId,
      role: 'client',
      mid: staff?.memberId || undefined,
      mrole: staff?.memberRole || 'admin',
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionTokenPayload(token: string): SessionTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      role?: string;
      mid?: string;
      mrole?: 'admin' | 'manager';
      exp?: number;
    };
    if (!decoded.sub || !decoded.exp || decoded.exp < Date.now()) return null;
    if (decoded.role && decoded.role !== 'client') return null;
    return {
      clientId: decoded.sub,
      memberId: decoded.mid,
      memberRole: decoded.mrole === 'manager' ? 'manager' : 'admin',
    };
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string): string | null {
  return verifySessionTokenPayload(token)?.clientId || null;
}

export function signOwnerToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'owner',
      exp: Date.now() + 12 * 60 * 60 * 1000,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyOwnerToken(token: string): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === 'owner' && Boolean(decoded.exp && decoded.exp >= Date.now());
  } catch {
    return false;
  }
}

export function createInitialWorkspaceForClient(
  client?: Pick<ClientAccount, 'email' | 'unp' | 'companyName'>
): WorkspaceState {
  const adminEmail = client?.email || 'admin@tenderone.by';
  const adminTitle = client?.companyName || `Компания УНП ${client?.unp || '190000000'}`;
  return {
    keywords: [],
    filters: [],
    myOkrbCodes: [],
    workflow: {},
    comments: {},
    team: [
      {
        id: 'usr-admin',
        name: adminTitle,
        role: 'admin',
        position: 'Руководитель аккаунта',
        email: adminEmail,
      },
    ],
    activeUserId: 'usr-admin',
    lastVisitedAt: new Date(Date.now() - 86400000).toISOString(),
    seenTenderIds: [],
    cachedTenders: [],
    disabledPlatforms: [],
  };
}

function rowToClientAccount(row: Record<string, unknown>): ClientAccount {
  return {
    id: String(row.id),
    unp: String(row.unp),
    email: String(row.email),
    phone: String(row.phone),
    companyName: String(row.company_name),
    planId: row.plan_id as SubscriptionPlanId,
    trialEndsAt: new Date(String(row.trial_ends_at)).toISOString(),
    subscriptionEndsAt: row.subscription_ends_at ? new Date(String(row.subscription_ends_at)).toISOString() : null,
    paidTotalByn: Number(row.paid_total_byn || 0),
    subscriptionStatus: row.subscription_status as ClientAccount['subscriptionStatus'],
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function safeJsonParse<T>(raw: unknown, def: T): T {
  try {
    return raw ? (JSON.parse(String(raw)) as T) : def;
  } catch {
    return def;
  }
}

export function planPriceByn(planId: SubscriptionPlanId): number {
  if (planId === 'month_3') return 165;
  if (planId === 'year_1') return 600;
  return 61;
}

export function planDurationLabel(planId: SubscriptionPlanId): string {
  if (planId === 'month_3') return '3 месяца';
  if (planId === 'year_1') return '1 год';
  return '1 месяц';
}

export function planDurationDays(planId: SubscriptionPlanId): number {
  if (planId === 'month_3') return 90;
  if (planId === 'year_1') return 365;
  return 30;
}

export async function registerClient(input: {
  unp: string;
  email: string;
  phone: string;
  password: string;
  companyName?: string;
  planId?: SubscriptionPlanId;
}): Promise<ClientAccount> {
  const cleanUnp = input.unp.replace(/\s+/g, '');
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanPhone = input.phone.trim();
  const planId: SubscriptionPlanId = input.planId || 'month_1';
  const clientId = `cli-${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  const trialEndsIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const companyName = (input.companyName || '').trim() || `Организация УНП ${cleanUnp}`;
  const passwordHash = hashPassword(input.password);

  const account: ClientAccount = {
    id: clientId,
    unp: cleanUnp,
    email: cleanEmail,
    phone: cleanPhone,
    companyName,
    planId,
    trialEndsAt: trialEndsIso,
    subscriptionEndsAt: null,
    paidTotalByn: 0,
    subscriptionStatus: 'trial',
    createdAt: nowIso,
  };

  const initialWs = createInitialWorkspaceForClient(account);
  const db = await getSqliteDb();
  const existing = sqliteGet(
    db,
    'SELECT id FROM clients WHERE LOWER(email) = ? OR unp = ? LIMIT 1',
    [cleanEmail, cleanUnp]
  );
  if (existing) {
    throw new Error('Клиент с таким УНП или почтой уже зарегистрирован');
  }

  sqliteRun(
    db,
    `INSERT INTO clients (id, unp, email, phone, company_name, password_hash, plan_id, subscription_status, trial_ends_at, subscription_ends_at, paid_total_byn, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'trial', ?, NULL, 0, ?, ?)`,
    [clientId, cleanUnp, cleanEmail, cleanPhone, companyName, passwordHash, planId, trialEndsIso, nowIso, nowIso],
    false
  );

  sqliteRun(
    db,
    `INSERT INTO client_workspaces (
      client_id, keywords_json, filters_json, my_okrb_json, disabled_platforms_json, team_json,
      active_user_id, annual_plans_json, seen_tender_ids_json, cached_tenders_json, last_visited_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      clientId,
      JSON.stringify(initialWs.keywords),
      JSON.stringify(initialWs.filters),
      JSON.stringify(initialWs.myOkrbCodes),
      JSON.stringify(initialWs.disabledPlatforms || []),
      JSON.stringify(initialWs.team),
      initialWs.activeUserId,
      '[]',
      JSON.stringify(initialWs.seenTenderIds || []),
      JSON.stringify(initialWs.cachedTenders),
      initialWs.lastVisitedAt,
      nowIso,
    ],
    false
  );

  sqliteRun(
    db,
    `INSERT INTO client_subscriptions (client_id, plan_id, payment_status, amount_byn, starts_at, ends_at, note, created_at)
     VALUES (?, ?, 'trial', 0, ?, ?, ?, ?)`,
    [clientId, planId, nowIso, trialEndsIso, 'Пробный период 7 дней бесплатно', nowIso],
    true
  );

  return account;
}

const INITIAL_ADMIN_PASSWORD_HASH =
  '99c10f8b317b9efaa3379a80e17e0793:2bfa448824ac99b7fa6c4dc3ada2b164d82b2b6489fb1fbad6b48b7cbd311fa9b57f6afb246b15145bdcdc0591e7a7c07fba508044dd003a8541fa87fc940a59';

export async function verifyAdminLoginCredentials(identifier: string, password: string): Promise<boolean> {
  const expectedUser = (process.env.ADMIN_LOGIN || 'Admin').trim().toLowerCase();
  const aUser = crypto.createHash('sha256').update(identifier.trim().toLowerCase()).digest();
  const bUser = crypto.createHash('sha256').update(expectedUser).digest();
  if (!crypto.timingSafeEqual(aUser, bUser)) return false;

  const envPass = process.env.ADMIN_PASSWORD?.trim() || process.env.OWNER_ADMIN_PASSCODE?.trim();
  if (envPass) {
    const aPass = crypto.createHash('sha256').update(password.trim()).digest();
    const bPass = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(aPass, bPass);
  }

  const storedHash = await readStoredOwnerHash();
  if (storedHash) {
    return verifyPassword(password.trim(), storedHash);
  }

  return verifyPassword(password.trim(), INITIAL_ADMIN_PASSWORD_HASH);
}

export async function getOrCreateAdminWorkspaceClient(): Promise<ClientAccount> {
  const adminEmail = 'admin@tenderone.by';
  const adminUnp = '100000001';
  const db = await getSqliteDb();
  const row = sqliteGet(db, 'SELECT * FROM clients WHERE LOWER(email) = ? OR unp = ? LIMIT 1', [
    adminEmail,
    adminUnp,
  ]);
  if (row) return rowToClientAccount(row);

  return registerClient({
    unp: adminUnp,
    email: adminEmail,
    phone: '+375206057335',
    companyName: 'Tender One · Администратор',
    password: crypto.randomBytes(24).toString('hex'),
    planId: 'year_1',
  });
}

export async function authenticateClient(identifier: string, password: string): Promise<ClientAccount | null> {
  const clean = identifier.trim().toLowerCase();
  const db = await getSqliteDb();
  const row = sqliteGet(db, 'SELECT * FROM clients WHERE LOWER(email) = ? OR unp = ? LIMIT 1', [clean, clean]);
  if (!row || !verifyPassword(password, String(row.password_hash))) return null;
  return rowToClientAccount(row);
}

export async function getClientById(clientId: string): Promise<ClientAccount | null> {
  const db = await getSqliteDb();
  const row = sqliteGet(db, 'SELECT * FROM clients WHERE id = ? LIMIT 1', [clientId]);
  return row ? rowToClientAccount(row) : null;
}

export async function updateClientPlan(clientId: string, planId: SubscriptionPlanId): Promise<ClientAccount | null> {
  const db = await getSqliteDb();
  sqliteRun(db, 'UPDATE clients SET plan_id = ?, updated_at = ? WHERE id = ?', [
    planId,
    new Date().toISOString(),
    clientId,
  ]);
  return getClientById(clientId);
}

function hydrateWorkspaceFromSqlRows(
  wsRow: Record<string, unknown>,
  wfRows: Array<Record<string, unknown>>,
  cmtRows: Array<Record<string, unknown>>,
  fallback: WorkspaceState
): WorkspaceState {
  const workflow: Record<string, TenderWorkflowMeta> = {};
  for (const r of wfRows) {
    workflow[String(r.tender_id)] = {
      saved: Boolean(r.saved),
      hidden: Boolean(r.hidden),
      stage: (r.stage || 'none') as TenderWorkflowMeta['stage'],
      updatedBy: String(r.updated_by || ''),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    };
  }

  const comments: Record<string, TenderComment[]> = {};
  for (const r of cmtRows) {
    const tid = String(r.tender_id);
    if (!comments[tid]) comments[tid] = [];
    comments[tid].push({
      id: String(r.id),
      tenderId: tid,
      authorId: String(r.author_id),
      authorName: String(r.author_name),
      text: String(r.text),
      createdAt: new Date(String(r.created_at)).toISOString(),
    });
  }

  return {
    keywords: safeJsonParse(wsRow.keywords_json, fallback.keywords),
    filters: safeJsonParse(wsRow.filters_json, fallback.filters),
    myOkrbCodes: safeJsonParse(wsRow.my_okrb_json, fallback.myOkrbCodes),
    disabledPlatforms: safeJsonParse<PlatformId[]>(wsRow.disabled_platforms_json, []).filter((id) =>
      ALL_PLATFORM_IDS_SERVER.includes(id)
    ),
    team: safeJsonParse(wsRow.team_json, fallback.team),
    activeUserId: String(wsRow.active_user_id || fallback.activeUserId),
    seenTenderIds: safeJsonParse(wsRow.seen_tender_ids_json, []),
    cachedTenders: safeJsonParse(wsRow.cached_tenders_json, []),
    lastVisitedAt: wsRow.last_visited_at
      ? new Date(String(wsRow.last_visited_at)).toISOString()
      : fallback.lastVisitedAt,
    workflow,
    comments,
  };
}

export async function loadClientWorkspace(clientId: string): Promise<WorkspaceState> {
  const fallback = createInitialWorkspaceForClient();
  const db = await getSqliteDb();
  const wsRow = sqliteGet(db, 'SELECT * FROM client_workspaces WHERE client_id = ? LIMIT 1', [clientId]);
  if (!wsRow) {
    const client = await getClientById(clientId);
    const initial = createInitialWorkspaceForClient(client || undefined);
    if (client) {
      await saveClientWorkspace(clientId, initial);
    }
    return initial;
  }

  const wfRows = sqliteAll(db, 'SELECT * FROM client_workflow WHERE client_id = ?', [clientId]);
  const cmtRows = sqliteAll(db, 'SELECT * FROM client_comments WHERE client_id = ? ORDER BY created_at DESC', [
    clientId,
  ]);
  return hydrateWorkspaceFromSqlRows(wsRow, wfRows, cmtRows, fallback);
}

export async function saveClientWorkspace(clientId: string, state: WorkspaceState): Promise<void> {
  const db = await getSqliteDb();
  const nowIso = new Date().toISOString();
  sqliteRun(
    db,
    `INSERT INTO client_workspaces (
      client_id, keywords_json, filters_json, my_okrb_json, disabled_platforms_json, team_json,
      active_user_id, annual_plans_json, seen_tender_ids_json, cached_tenders_json, last_visited_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(client_id) DO UPDATE SET
      keywords_json = excluded.keywords_json,
      filters_json = excluded.filters_json,
      my_okrb_json = excluded.my_okrb_json,
      disabled_platforms_json = excluded.disabled_platforms_json,
      team_json = excluded.team_json,
      active_user_id = excluded.active_user_id,
      annual_plans_json = excluded.annual_plans_json,
      seen_tender_ids_json = excluded.seen_tender_ids_json,
      cached_tenders_json = excluded.cached_tenders_json,
      last_visited_at = excluded.last_visited_at,
      updated_at = excluded.updated_at`,
    [
      clientId,
      JSON.stringify(state.keywords),
      JSON.stringify(state.filters),
      JSON.stringify(state.myOkrbCodes),
      JSON.stringify(state.disabledPlatforms || []),
      JSON.stringify(state.team),
      state.activeUserId,
      '[]',
      JSON.stringify(state.seenTenderIds || []),
      JSON.stringify(state.cachedTenders),
      state.lastVisitedAt,
      nowIso,
    ]
  );
}

export async function updateClientWorkflow(
  clientId: string,
  tenderIds: string[],
  patch: Partial<TenderWorkflowMeta>
): Promise<Record<string, TenderWorkflowMeta>> {
  const nowIso = new Date().toISOString();
  const db = await getSqliteDb();
  for (const tenderId of tenderIds) {
    const existing = sqliteGet(
      db,
      'SELECT * FROM client_workflow WHERE client_id = ? AND tender_id = ? LIMIT 1',
      [clientId, tenderId]
    );
    const prev = existing
      ? {
          saved: Boolean(existing.saved),
          hidden: Boolean(existing.hidden),
          stage: (existing.stage || 'none') as TenderWorkflowMeta['stage'],
          updatedBy: String(existing.updated_by || 'Команда'),
        }
      : { saved: false, hidden: false, stage: 'none' as const, updatedBy: 'Команда' };

    const nextSaved = patch.saved ?? prev.saved;
    const nextHidden = patch.hidden ?? prev.hidden;
    const nextStage = patch.stage ?? prev.stage;
    const nextBy = patch.updatedBy ?? prev.updatedBy;

    sqliteRun(
      db,
      `INSERT INTO client_workflow (client_id, tender_id, saved, hidden, stage, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(client_id, tender_id) DO UPDATE SET
         saved = excluded.saved,
         hidden = excluded.hidden,
         stage = excluded.stage,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      [clientId, tenderId, nextSaved ? 1 : 0, nextHidden ? 1 : 0, nextStage, nextBy, nowIso],
      false
    );
  }
  persistSqliteDb(db);

  const ws = await loadClientWorkspace(clientId);
  return ws.workflow;
}

export async function addClientComment(
  clientId: string,
  tenderId: string,
  comment: TenderComment
): Promise<TenderComment[]> {
  const db = await getSqliteDb();
  sqliteRun(
    db,
    `INSERT INTO client_comments (id, client_id, tender_id, author_id, author_name, text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [comment.id, clientId, tenderId, comment.authorId, comment.authorName, comment.text, comment.createdAt]
  );
  const rows = sqliteAll(
    db,
    'SELECT * FROM client_comments WHERE client_id = ? AND tender_id = ? ORDER BY created_at DESC',
    [clientId, tenderId]
  );
  return rows.map((r) => ({
    id: String(r.id),
    tenderId: String(r.tender_id),
    authorId: String(r.author_id),
    authorName: String(r.author_name),
    text: String(r.text),
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));
}

export async function saveContactRequest(name: string, contact: string, message: string): Promise<void> {
  const db = await getSqliteDb();
  sqliteRun(
    db,
    'INSERT INTO contact_requests (name, contact, message, created_at) VALUES (?, ?, ?, ?)',
    [name.slice(0, 150), contact.slice(0, 190), message.slice(0, 2000), new Date().toISOString()]
  );
}

// --- Issue Reports ("Сообщить о проблеме") ---
export async function createIssueReport(input: {
  clientId?: string | null;
  unp?: string;
  companyName?: string;
  contact: string;
  section?: string;
  category?: string;
  priority?: IssuePriority;
  description: string;
}): Promise<IssueReport> {
  const nowIso = new Date().toISOString();
  const issue: IssueReport = {
    id: `ISS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    clientId: input.clientId || null,
    unp: (input.unp || '').slice(0, 20),
    companyName: (input.companyName || '').slice(0, 255),
    contact: input.contact.trim().slice(0, 190),
    section: (input.section || 'Общий раздел').trim().slice(0, 120),
    category: (input.category || 'Другое').trim().slice(0, 120),
    priority: input.priority === 'high' ? 'high' : 'normal',
    description: input.description.trim().slice(0, 4000),
    status: 'open',
    ownerNote: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const db = await getSqliteDb();
  sqliteRun(
    db,
    `INSERT INTO issue_reports (
      id, client_id, unp, company_name, contact, section, category, priority, description, status, owner_note, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)`,
    [
      issue.id,
      issue.clientId,
      issue.unp,
      issue.companyName,
      issue.contact,
      issue.section,
      issue.category,
      issue.priority,
      issue.description,
      nowIso,
      nowIso,
    ]
  );
  return issue;
}

function rowToIssueReport(r: Record<string, unknown>): IssueReport {
  return {
    id: String(r.id),
    clientId: r.client_id ? String(r.client_id) : null,
    unp: String(r.unp || ''),
    companyName: String(r.company_name || ''),
    contact: String(r.contact || ''),
    section: String(r.section || ''),
    category: String(r.category || ''),
    priority: r.priority === 'high' ? 'high' : 'normal',
    description: String(r.description || ''),
    status: (r.status || 'open') as IssueStatus,
    ownerNote: String(r.owner_note || ''),
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

export async function listIssueReports(): Promise<IssueReport[]> {
  const db = await getSqliteDb();
  const rows = sqliteAll(db, 'SELECT * FROM issue_reports ORDER BY created_at DESC LIMIT 300');
  return rows.map(rowToIssueReport);
}

export async function updateIssueReportStatus(
  issueId: string,
  status: IssueStatus,
  ownerNote?: string
): Promise<IssueReport | null> {
  const nowIso = new Date().toISOString();
  const db = await getSqliteDb();
  const existing = sqliteGet(db, 'SELECT * FROM issue_reports WHERE id = ? LIMIT 1', [issueId]);
  if (!existing) return null;
  const nextNote = ownerNote !== undefined ? ownerNote.slice(0, 2000) : String(existing.owner_note || '');
  sqliteRun(
    db,
    'UPDATE issue_reports SET status = ?, owner_note = ?, updated_at = ? WHERE id = ?',
    [status, nextNote, nowIso, issueId]
  );
  const updated = sqliteGet(db, 'SELECT * FROM issue_reports WHERE id = ? LIMIT 1', [issueId]);
  return updated ? rowToIssueReport(updated) : null;
}

export async function deleteResolvedIssueReport(issueId: string): Promise<'deleted' | 'not_found'> {
  const db = await getSqliteDb();
  const existing = sqliteGet(db, 'SELECT status FROM issue_reports WHERE id = ? LIMIT 1', [issueId]);
  if (!existing) return 'not_found';
  if (String(existing.status) !== 'resolved') {
    throw new Error('Удалять можно только решённые обращения');
  }
  sqliteRun(db, "DELETE FROM issue_reports WHERE id = ? AND status = 'resolved'", [issueId]);
  return 'deleted';
}

export async function deleteAllResolvedIssueReports(): Promise<number> {
  const db = await getSqliteDb();
  const countRow = sqliteGet(db, "SELECT COUNT(*) AS cnt FROM issue_reports WHERE status = 'resolved'");
  const count = Number(countRow?.cnt || 0);
  sqliteRun(db, "DELETE FROM issue_reports WHERE status = 'resolved'");
  return count;
}

// --- Owner Passcode Auth (Env or Stored in SQLite) ---
async function readStoredOwnerHash(): Promise<string | null> {
  const db = await getSqliteDb();
  const row = sqliteGet(db, 'SELECT admin_passcode_hash FROM owner_settings WHERE id = 1 LIMIT 1');
  return row?.admin_passcode_hash ? String(row.admin_passcode_hash) : null;
}

export async function getOwnerPasscodeStatus(): Promise<{
  configured: boolean;
  envManaged: boolean;
  mode: 'env' | 'custom' | 'default';
}> {
  if (process.env.ADMIN_PASSWORD?.trim() || process.env.OWNER_ADMIN_PASSCODE?.trim()) {
    return { configured: true, envManaged: true, mode: 'env' };
  }
  const stored = await readStoredOwnerHash();
  if (stored) return { configured: true, envManaged: false, mode: 'custom' };
  return { configured: true, envManaged: false, mode: 'default' };
}

export async function updateAdminPassword(newPassword: string): Promise<void> {
  if (process.env.ADMIN_PASSWORD?.trim() || process.env.OWNER_ADMIN_PASSCODE?.trim()) {
    throw new Error('Пароль администратора задаётся через переменные окружения (.env)');
  }
  const clean = newPassword.trim();
  if (clean.length < 8) {
    throw new Error('Новый пароль администратора должен быть не короче 8 символов');
  }
  const hash = hashPassword(clean);
  const db = await getSqliteDb();
  const nowIso = new Date().toISOString();
  sqliteRun(
    db,
    `INSERT INTO owner_settings (id, admin_passcode_hash, updated_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       admin_passcode_hash = excluded.admin_passcode_hash,
       updated_at = excluded.updated_at`,
    [hash, nowIso]
  );
}

export async function verifyOwnerPasscode(passcode: string, login = 'Admin'): Promise<boolean> {
  return verifyAdminLoginCredentials(login, passcode);
}

// --- Owner Subscription Activation & Full Cross-Section Analytics ---
export async function activateClientSubscription(
  clientId: string,
  planId: SubscriptionPlanId,
  customAmountByn?: number,
  note?: string
): Promise<ClientAccount | null> {
  const client = await getClientById(clientId);
  if (!client) return null;

  const amount =
    typeof customAmountByn === 'number' && Number.isFinite(customAmountByn) && customAmountByn >= 0
      ? Number(customAmountByn.toFixed(2))
      : planPriceByn(planId);
  const durationDays = planDurationDays(planId);
  const nowMs = Date.now();
  const currentEndMs = Math.max(
    nowMs,
    client.subscriptionEndsAt ? new Date(client.subscriptionEndsAt).getTime() : 0,
    new Date(client.trialEndsAt).getTime()
  );
  const startsIso = new Date(nowMs).toISOString();
  const endsIso = new Date(currentEndMs + durationDays * 86400000).toISOString();
  const noteText = (note || '').trim() || `Оплата тарифа «${planDurationLabel(planId)}» (${amount} BYN)`;

  const db = await getSqliteDb();
  sqliteRun(
    db,
    `UPDATE clients
     SET plan_id = ?, subscription_status = 'active', subscription_ends_at = ?, paid_total_byn = paid_total_byn + ?, updated_at = ?
     WHERE id = ?`,
    [planId, endsIso, amount, startsIso, clientId],
    false
  );
  sqliteRun(
    db,
    `INSERT INTO client_subscriptions (client_id, plan_id, payment_status, amount_byn, starts_at, ends_at, note, created_at)
     VALUES (?, ?, 'paid', ?, ?, ?, ?, ?)`,
    [clientId, planId, amount, startsIso, endsIso, noteText.slice(0, 255), startsIso],
    true
  );

  return getClientById(clientId);
}

function toSubscriptionReceipt(rec: StoredSubscriptionRecord): SubscriptionReceipt {
  const isTrial = rec.paymentStatus === 'trial';
  return {
    id: rec.id,
    receiptNumber: `ЧК-${String(rec.id).slice(-6).padStart(6, '0')}`,
    clientId: rec.clientId,
    planId: rec.planId,
    planLabel: isTrial ? 'Пробный период (7 дней)' : planDurationLabel(rec.planId),
    durationDays: isTrial ? 7 : planDurationDays(rec.planId),
    paymentStatus: rec.paymentStatus,
    amountByn: Number(rec.amountByn || 0),
    startsAt: rec.startsAt,
    endsAt: rec.endsAt,
    note: rec.note || '',
    cancelledAt: rec.cancelledAt ?? null,
    createdAt: rec.createdAt,
  };
}

function rowToStoredSubscription(r: Record<string, unknown>): StoredSubscriptionRecord {
  const rawStatus = String(r.payment_status || '');
  const paymentStatus: SubscriptionReceiptStatus =
    rawStatus === 'cancelled'
      ? 'cancelled'
      : rawStatus === 'paid' || !String(r.note || '').startsWith('Пробный')
        ? 'paid'
        : 'trial';
  return {
    id: Number(r.id),
    clientId: String(r.client_id),
    planId: r.plan_id as SubscriptionPlanId,
    paymentStatus,
    amountByn: Number(r.amount_byn || 0),
    startsAt: new Date(String(r.starts_at)).toISOString(),
    endsAt: new Date(String(r.ends_at)).toISOString(),
    note: String(r.note || ''),
    cancelledAt: r.cancelled_at ? new Date(String(r.cancelled_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

export async function getClientBilling(clientId: string): Promise<ClientBillingResponse | null> {
  const client = await getClientById(clientId);
  if (!client) return null;

  const db = await getSqliteDb();
  const sRows = sqliteAll(
    db,
    'SELECT * FROM client_subscriptions WHERE client_id = ? ORDER BY created_at DESC, id DESC',
    [clientId]
  );
  const recs = sRows.map(rowToStoredSubscription);

  const nowMs = Date.now();
  const effectiveEndsAt =
    client.subscriptionStatus === 'active' && client.subscriptionEndsAt
      ? client.subscriptionEndsAt
      : client.subscriptionEndsAt && client.subscriptionStatus === 'expired'
        ? client.subscriptionEndsAt
        : client.trialEndsAt;
  const diffMs = new Date(effectiveEndsAt).getTime() - nowMs;
  const effectiveStatus: ClientBillingResponse['effectiveStatus'] =
    diffMs <= 0 ? 'expired' : client.subscriptionStatus === 'active' ? 'active' : 'trial';

  return {
    ok: true,
    client,
    effectiveStatus,
    effectiveEndsAt,
    daysLeft: Math.max(0, Math.ceil(diffMs / 86400000)),
    hoursLeft: Math.max(0, Math.ceil(diffMs / 3600000)),
    receipts: recs.map(toSubscriptionReceipt),
  };
}

export async function cancelSubscriptionReceipt(receiptId: number): Promise<ClientAccount | null> {
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const db = await getSqliteDb();
  const row = sqliteGet(db, 'SELECT * FROM client_subscriptions WHERE id = ? LIMIT 1', [receiptId]);
  if (!row) return null;
  const target = rowToStoredSubscription(row);
  if (target.paymentStatus === 'cancelled') {
    return getClientById(target.clientId);
  }

  const cancelNote = target.note ? `${target.note} · Отменён` : 'Чек отменён администратором';
  sqliteRun(
    db,
    "UPDATE client_subscriptions SET payment_status = 'cancelled', cancelled_at = ?, note = ? WHERE id = ?",
    [nowIso, cancelNote.slice(0, 255), receiptId],
    false
  );

  const clientSubRows = sqliteAll(db, 'SELECT * FROM client_subscriptions WHERE client_id = ?', [target.clientId]);
  const remainingPaid = clientSubRows.map(rowToStoredSubscription).filter((s) => s.paymentStatus === 'paid');
  const newPaidTotal = Number(remainingPaid.reduce((sum, s) => sum + s.amountByn, 0).toFixed(2));
  const maxPaidEndMs = remainingPaid.reduce((max, s) => Math.max(max, new Date(s.endsAt).getTime()), 0);

  const client = await getClientById(target.clientId);
  if (!client) {
    persistSqliteDb(db);
    return null;
  }

  if (maxPaidEndMs > nowMs) {
    sqliteRun(
      db,
      "UPDATE clients SET subscription_status = 'active', subscription_ends_at = ?, paid_total_byn = ?, updated_at = ? WHERE id = ?",
      [new Date(maxPaidEndMs).toISOString(), newPaidTotal, nowIso, target.clientId],
      true
    );
  } else {
    const trialStillActive = new Date(client.trialEndsAt).getTime() > nowMs;
    sqliteRun(
      db,
      'UPDATE clients SET subscription_status = ?, subscription_ends_at = NULL, paid_total_byn = ?, updated_at = ? WHERE id = ?',
      [trialStillActive ? 'trial' : 'expired', newPaidTotal, nowIso, target.clientId],
      true
    );
  }

  return getClientById(target.clientId);
}

export async function cancelClientActiveSubscription(clientId: string): Promise<ClientAccount | null> {
  const client = await getClientById(clientId);
  if (!client) return null;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const cappedTrialIso = new Date(client.trialEndsAt).getTime() > nowMs ? nowIso : client.trialEndsAt;

  const db = await getSqliteDb();
  sqliteRun(
    db,
    "UPDATE client_subscriptions SET payment_status = 'cancelled', cancelled_at = ? WHERE client_id = ? AND payment_status = 'paid' AND ends_at > ?",
    [nowIso, clientId, nowIso],
    false
  );
  const clientSubRows = sqliteAll(db, 'SELECT * FROM client_subscriptions WHERE client_id = ?', [clientId]);
  const newPaidTotal = Number(
    clientSubRows
      .map(rowToStoredSubscription)
      .filter((s) => s.paymentStatus === 'paid')
      .reduce((sum, s) => sum + s.amountByn, 0)
      .toFixed(2)
  );
  sqliteRun(
    db,
    "UPDATE clients SET subscription_status = 'expired', trial_ends_at = ?, subscription_ends_at = ?, paid_total_byn = ?, updated_at = ? WHERE id = ?",
    [cappedTrialIso, nowIso, newPaidTotal, nowIso, clientId],
    true
  );
  return getClientById(clientId);
}

export async function getOwnerAnalytics(fromIso?: string, toIso?: string): Promise<OwnerAnalyticsResponse> {
  const fromMs = fromIso ? new Date(fromIso).getTime() : null;
  const toMs = toIso ? new Date(toIso).getTime() : null;
  const inPeriod = (iso: string): boolean => {
    const t = new Date(iso).getTime();
    if (Number.isNaN(t)) return false;
    if (fromMs !== null && !Number.isNaN(fromMs) && t < fromMs) return false;
    if (toMs !== null && !Number.isNaN(toMs) && t > toMs) return false;
    return true;
  };

  const db = await getSqliteDb();
  const clients = sqliteAll(db, 'SELECT * FROM clients ORDER BY created_at DESC').map(rowToClientAccount);
  const subscriptions = sqliteAll(
    db,
    'SELECT * FROM client_subscriptions ORDER BY created_at DESC, id DESC'
  ).map(rowToStoredSubscription);
  const allStaffRows: Array<OwnerStaffAccountRow & { clientId: string }> = sqliteAll(
    db,
    'SELECT id, client_id, login, name, position, role, created_at FROM company_staff ORDER BY created_at ASC'
  ).map((r) => ({
    id: String(r.id),
    clientId: String(r.client_id),
    login: String(r.login),
    name: String(r.name),
    position: String(r.position || ''),
    role: r.role === 'admin' ? 'admin' : 'manager',
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));
  const contactRequests: ContactRequestItem[] = sqliteAll(
    db,
    'SELECT * FROM contact_requests ORDER BY created_at DESC LIMIT 200'
  ).map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    contact: String(r.contact),
    message: String(r.message || ''),
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));

  const issues = await listIssueReports();

  let totalKeywordsEnabled = 0;
  let totalFilters = 0;
  let totalOkrb = 0;
  let totalSaved = 0;
  let totalHidden = 0;
  let totalWorkflowStageActive = 0;
  let totalWon = 0;
  let totalComments = 0;
  let totalTeamMembers = 0;
  let totalCachedTenders = 0;

  let clientsUsingFilters = 0;
  let clientsUsingSavedOrStages = 0;
  let clientsUsingHidden = 0;
  let clientsUsingTeam = 0;
  let clientsUsingSearch = 0;

  const platformCountMap = new Map<string, number>();
  for (const pid of ALL_PLATFORM_IDS_SERVER) {
    const cntRow = sqliteGet(db, `SELECT COUNT(*) AS cnt FROM ${PLATFORM_TABLE_MAP[pid]}`);
    const cnt = Number(cntRow?.cnt || 0);
    if (cnt > 0) platformCountMap.set(pid, cnt);
  }

  const clientRows: OwnerClientRow[] = [];
  const nowMs = Date.now();

  for (const c of clients) {
    const ws = await loadClientWorkspace(c.id);
    const enabledKwCount = ws.keywords.filter((k) => k.enabled).length;
    const filtersCount = ws.filters.length;
    const okrbCount = ws.myOkrbCodes.length;
    const wfEntries = Object.values(ws.workflow || {});
    const savedCount = wfEntries.filter((w) => w.saved && !w.hidden).length;
    const hiddenCount = wfEntries.filter((w) => w.hidden).length;
    const stageActiveCount = wfEntries.filter((w) => w.stage && w.stage !== 'none').length;
    const wonCount = wfEntries.filter((w) => w.stage === 'won').length;
    const commentsCount = Object.values(ws.comments || {}).reduce((acc, arr) => acc + arr.length, 0);
    const teamCount = ws.team.length;
    const cachedCount = ws.cachedTenders.length;

    totalKeywordsEnabled += enabledKwCount;
    totalFilters += filtersCount;
    totalOkrb += okrbCount;
    totalSaved += savedCount;
    totalHidden += hiddenCount;
    totalWorkflowStageActive += stageActiveCount;
    totalWon += wonCount;
    totalComments += commentsCount;
    totalTeamMembers += teamCount;
    totalCachedTenders += cachedCount;

    if (filtersCount > 0 || enabledKwCount > 0) clientsUsingFilters++;
    if (savedCount > 0 || stageActiveCount > 0) clientsUsingSavedOrStages++;
    if (hiddenCount > 0) clientsUsingHidden++;
    if (teamCount > 1) clientsUsingTeam++;
    if (cachedCount > 0) clientsUsingSearch++;

    const effectiveEndsAt =
      c.subscriptionStatus === 'active' && c.subscriptionEndsAt
        ? c.subscriptionEndsAt
        : c.trialEndsAt;
    const diffDays = Math.ceil((new Date(effectiveEndsAt).getTime() - nowMs) / 86400000);
    const effectiveStatus: OwnerClientRow['effectiveStatus'] =
      diffDays <= 0 ? 'expired' : c.subscriptionStatus === 'active' ? 'active' : 'trial';

    const price = planPriceByn(c.planId);
    const expectedValueByn = c.paidTotalByn > 0 ? c.paidTotalByn : price;

    const clientReceipts = subscriptions
      .filter((s) => s.clientId === c.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
      .map(toSubscriptionReceipt);

    const clientStaff: OwnerStaffAccountRow[] = allStaffRows
      .filter((s) => s.clientId === c.id)
      .map(({ clientId: _cid, ...rest }) => rest);

    clientRows.push({
      id: c.id,
      unp: c.unp,
      email: c.email,
      phone: c.phone,
      companyName: c.companyName,
      planId: c.planId,
      planLabel: planDurationLabel(c.planId),
      planPriceByn: price,
      subscriptionStatus: c.subscriptionStatus,
      effectiveStatus,
      trialEndsAt: c.trialEndsAt,
      subscriptionEndsAt: c.subscriptionEndsAt,
      effectiveEndsAt,
      daysLeft: Math.max(0, diffDays),
      paidTotalByn: c.paidTotalByn,
      expectedValueByn,
      createdAt: c.createdAt,
      lastVisitedAt: ws.lastVisitedAt,
      keywordsCount: enabledKwCount,
      filtersCount,
      savedCount,
      teamCount,
      receipts: clientReceipts,
      staffAccounts: clientStaff,
    });
  }

  const paidSubs = subscriptions.filter((s) => s.paymentStatus === 'paid');
  const earnedInPeriodByn = Number(
    paidSubs
      .filter((s) => inPeriod(s.createdAt))
      .reduce((sum, s) => sum + Number(s.amountByn || 0), 0)
      .toFixed(2)
  );
  const earnedAllTimeByn = Number(
    clients.reduce((sum, c) => sum + Number(c.paidTotalByn || 0), 0).toFixed(2)
  );

  const clientsInPeriod = clientRows.filter((c) => inPeriod(c.createdAt));
  const unpaidClientsInPeriod = clientsInPeriod.filter((c) => c.paidTotalByn === 0);
  const potentialInPeriodFromUnpaid = unpaidClientsInPeriod.reduce((sum, c) => sum + c.planPriceByn, 0);
  const projectedWithRegisteredInPeriodByn = Number(
    (earnedInPeriodByn + potentialInPeriodFromUnpaid).toFixed(2)
  );

  const trialClients = clientRows.filter((c) => c.effectiveStatus === 'trial').length;
  const activePaidClients = clientRows.filter((c) => c.effectiveStatus === 'active').length;
  const expiredClients = clientRows.filter((c) => c.effectiveStatus === 'expired').length;
  const expiringSoonCount = clientRows.filter(
    (c) => c.effectiveStatus !== 'expired' && c.daysLeft <= 3
  ).length;

  const potentialFromTrialsByn = Number(
    clientRows
      .filter((c) => c.paidTotalByn === 0 && c.effectiveStatus !== 'expired')
      .reduce((sum, c) => sum + c.planPriceByn, 0)
      .toFixed(2)
  );

  const totalWithRegisteredAllTimeByn = Number(
    (
      earnedAllTimeByn +
      clientRows.filter((c) => c.paidTotalByn === 0).reduce((sum, c) => sum + c.planPriceByn, 0)
    ).toFixed(2)
  );

  const planIds: SubscriptionPlanId[] = ['month_1', 'month_3', 'year_1'];
  const planBreakdown: OwnerPlanBreakdown[] = planIds.map((pid) => {
    const group = clientRows.filter((c) => c.planId === pid);
    return {
      planId: pid,
      durationLabel: planDurationLabel(pid),
      priceByn: planPriceByn(pid),
      totalClients: group.length,
      trialClients: group.filter((c) => c.effectiveStatus === 'trial').length,
      activePaidClients: group.filter((c) => c.effectiveStatus === 'active').length,
      expiredClients: group.filter((c) => c.effectiveStatus === 'expired').length,
      earnedByn: Number(group.reduce((s, c) => s + c.paidTotalByn, 0).toFixed(2)),
      potentialByn: Number(
        group.filter((c) => c.paidTotalByn === 0).reduce((s, c) => s + c.planPriceByn, 0).toFixed(2)
      ),
    };
  });

  const sections: OwnerSectionStat[] = [
    {
      id: 'queue',
      sectionName: 'Список закупок и поиск',
      primaryMetricLabel: 'Загружено закупок в кэш',
      primaryMetricValue: totalCachedTenders,
      secondaryMetricLabel: 'Подключено источников',
      secondaryMetricValue: ALL_PLATFORM_IDS_SERVER.length,
      activeClientsUsing: clientsUsingSearch,
    },
    {
      id: 'saved',
      sectionName: 'Сохранённые закупки и этапы',
      primaryMetricLabel: 'Сохранённых лотов',
      primaryMetricValue: totalSaved,
      secondaryMetricLabel: 'Лотов в этапах / Побед',
      secondaryMetricValue: totalWorkflowStageActive + totalWon,
      activeClientsUsing: clientsUsingSavedOrStages,
    },
    {
      id: 'filters',
      sectionName: 'Фильтры, коды ОКРБ и словарь слов',
      primaryMetricLabel: 'Активных ключевых слов',
      primaryMetricValue: totalKeywordsEnabled,
      secondaryMetricLabel: 'Сохранённых фильтров / ОКРБ',
      secondaryMetricValue: totalFilters + totalOkrb,
      activeClientsUsing: clientsUsingFilters,
    },
    {
      id: 'hidden',
      sectionName: 'Скрытые закупки (отсев нерелевантного)',
      primaryMetricLabel: 'Скрыто лотов',
      primaryMetricValue: totalHidden,
      secondaryMetricLabel: 'Комментариев команды',
      secondaryMetricValue: totalComments,
      activeClientsUsing: clientsUsingHidden,
    },
    {
      id: 'team',
      sectionName: 'Команда и роли',
      primaryMetricLabel: 'Пользователей во всех аккаунтах',
      primaryMetricValue: totalTeamMembers,
      secondaryMetricLabel: 'Команд с >1 сотрудником',
      secondaryMetricValue: clientsUsingTeam,
      activeClientsUsing: clientsUsingTeam,
    },
    {
      id: 'support',
      sectionName: 'Обращения о проблемах и заявки',
      primaryMetricLabel: 'Открытых проблем',
      primaryMetricValue: issues.filter((i) => i.status !== 'resolved').length,
      secondaryMetricLabel: 'Всего обращений и заявок',
      secondaryMetricValue: issues.length + contactRequests.length,
      activeClientsUsing: new Set(issues.map((i) => i.clientId).filter(Boolean)).size,
    },
  ];

  const platformCoverage = Array.from(platformCountMap.entries())
    .map(([platformId, count]) => ({ platformId, count }))
    .sort((a, b) => b.count - a.count);

  return {
    ok: true,
    summary: {
      periodFrom: fromIso || null,
      periodTo: toIso || null,
      totalClients: clientRows.length,
      newClientsInPeriod: clientsInPeriod.length,
      trialClients,
      activePaidClients,
      expiredClients,
      expiringSoonCount,
      earnedInPeriodByn,
      earnedAllTimeByn,
      potentialFromTrialsByn,
      projectedWithRegisteredInPeriodByn,
      totalWithRegisteredAllTimeByn,
      openIssuesCount: issues.filter((i) => i.status !== 'resolved').length,
      contactRequestsCount: contactRequests.length,
    },
    planBreakdown,
    sections,
    platformCoverage,
    clients: clientRows,
    issues,
    contactRequests,
  };
}

// --- Company Staff Accounts (Login/Password per employee) ---
export async function createStaffMemberAccount(
  clientId: string,
  input: {
    name: string;
    position?: string;
    login: string;
    password: string;
    role?: 'admin' | 'manager';
  }
): Promise<{ member: TeamMember; team: TeamMember[] }> {
  const cleanName = input.name.trim().slice(0, 150);
  const cleanLogin = input.login.trim().toLowerCase().slice(0, 190);
  const cleanPosition = (input.position || '').trim().slice(0, 150) || 'Специалист по закупкам';
  const role: 'admin' | 'manager' = input.role === 'admin' ? 'admin' : 'manager';
  const rawPassword = String(input.password || '');

  if (cleanName.length < 2) {
    throw new Error('Укажите имя сотрудника (минимум 2 символа)');
  }
  if (cleanLogin.length < 3 || /\s/.test(cleanLogin)) {
    throw new Error('Логин должен содержать минимум 3 символа без пробелов');
  }
  if (cleanLogin === 'admin') {
    throw new Error('Логин «Admin» зарезервирован системой');
  }
  if (rawPassword.length < 6) {
    throw new Error('Пароль сотрудника должен быть не короче 6 символов');
  }

  const memberId = `usr-${crypto.randomUUID().slice(0, 10)}`;
  const passwordHash = hashPassword(rawPassword);
  const nowIso = new Date().toISOString();
  const db = await getSqliteDb();

  const existingClient = sqliteGet(
    db,
    'SELECT id FROM clients WHERE LOWER(email) = ? OR unp = ? LIMIT 1',
    [cleanLogin, cleanLogin]
  );
  if (existingClient) {
    throw new Error('Этот логин уже используется аккаунтом компании');
  }
  const existingStaff = sqliteGet(db, 'SELECT id FROM company_staff WHERE LOWER(login) = ? LIMIT 1', [cleanLogin]);
  if (existingStaff) {
    throw new Error('Сотрудник с таким логином уже существует');
  }

  sqliteRun(
    db,
    `INSERT INTO company_staff (id, client_id, login, password_hash, name, position, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [memberId, clientId, cleanLogin, passwordHash, cleanName, cleanPosition, role, nowIso]
  );

  const ws = await loadClientWorkspace(clientId);
  const member: TeamMember = {
    id: memberId,
    name: cleanName,
    role,
    position: cleanPosition,
    email: cleanLogin,
    login: cleanLogin,
  };
  ws.team = [...ws.team, member];
  await saveClientWorkspace(clientId, ws);

  return { member, team: ws.team };
}

export async function deleteStaffMemberAccount(clientId: string, memberId: string): Promise<TeamMember[]> {
  if (memberId === 'usr-admin') {
    throw new Error('Нельзя удалить основного администратора компании');
  }

  const db = await getSqliteDb();
  sqliteRun(db, 'DELETE FROM company_staff WHERE client_id = ? AND id = ?', [clientId, memberId]);

  const ws = await loadClientWorkspace(clientId);
  ws.team = ws.team.filter((m) => m.id !== memberId);
  if (ws.activeUserId === memberId && ws.team.length > 0) {
    ws.activeUserId = ws.team[0].id;
  }
  await saveClientWorkspace(clientId, ws);
  return ws.team;
}

export async function authenticateStaffMember(
  identifier: string,
  password: string
): Promise<{
  client: ClientAccount;
  staff: { id: string; name: string; role: 'admin' | 'manager'; login: string; position: string };
} | null> {
  const clean = identifier.trim().toLowerCase();
  if (!clean || !password) return null;

  const db = await getSqliteDb();
  const row = sqliteGet(db, 'SELECT * FROM company_staff WHERE LOWER(login) = ? LIMIT 1', [clean]);
  if (!row || !verifyPassword(password, String(row.password_hash))) return null;

  const matched: StoredStaffRecord = {
    id: String(row.id),
    clientId: String(row.client_id),
    login: String(row.login),
    passwordHash: String(row.password_hash),
    name: String(row.name),
    position: String(row.position),
    role: row.role === 'admin' ? 'admin' : 'manager',
    createdAt: new Date(String(row.created_at)).toISOString(),
  };

  const client = await getClientById(matched.clientId);
  if (!client) return null;

  return {
    client,
    staff: {
      id: matched.id,
      name: matched.name,
      role: matched.role,
      login: matched.login,
      position: matched.position,
    },
  };
}

export async function getStaffMemberForSession(
  clientId: string,
  memberId: string
): Promise<{ id: string; name: string; role: 'admin' | 'manager' } | null> {
  if (!clientId || !memberId) return null;
  const db = await getSqliteDb();
  const row = sqliteGet(
    db,
    'SELECT id, name, role FROM company_staff WHERE client_id = ? AND id = ? LIMIT 1',
    [clientId, memberId]
  );
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    role: row.role === 'admin' ? 'admin' : 'manager',
  };
}

export async function updateClientCredentialsByOwner(
  clientId: string,
  input: {
    companyName?: string;
    unp?: string;
    email?: string;
    phone?: string;
    newPassword?: string;
  }
): Promise<ClientAccount | null> {
  const existing = await getClientById(clientId);
  if (!existing) return null;

  const nextCompanyName =
    typeof input.companyName === 'string' && input.companyName.trim()
      ? input.companyName.trim().slice(0, 255)
      : existing.companyName;
  const nextUnp =
    typeof input.unp === 'string' && input.unp.trim()
      ? input.unp.replace(/\s+/g, '')
      : existing.unp;
  const nextEmail =
    typeof input.email === 'string' && input.email.trim()
      ? input.email.trim().toLowerCase().slice(0, 190)
      : existing.email;
  const nextPhone =
    typeof input.phone === 'string' && input.phone.trim()
      ? input.phone.trim().slice(0, 64)
      : existing.phone;
  const rawPassword = typeof input.newPassword === 'string' ? input.newPassword.trim() : '';

  if (!/^\d{9,12}$/.test(nextUnp)) {
    throw new Error('УНП / ИНН должен содержать от 9 до 12 цифр');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    throw new Error('Укажите корректную электронную почту (логин)');
  }
  if (nextEmail === 'admin' || nextUnp === 'admin') {
    throw new Error('Логин «Admin» зарезервирован системой');
  }
  if (nextPhone.replace(/\D/g, '').length < 9) {
    throw new Error('Укажите корректный номер телефона');
  }
  if (rawPassword && rawPassword.length < 6) {
    throw new Error('Новый пароль должен быть не короче 6 символов');
  }

  const nextPasswordHash = rawPassword ? hashPassword(rawPassword) : null;
  const nowIso = new Date().toISOString();
  const db = await getSqliteDb();
  const dupClient = sqliteGet(
    db,
    'SELECT id FROM clients WHERE id != ? AND (LOWER(email) = ? OR unp = ?) LIMIT 1',
    [clientId, nextEmail, nextUnp]
  );
  if (dupClient) {
    throw new Error('Этот УНП или Email уже занят другой зарегистрированной компанией');
  }
  const dupStaff = sqliteGet(
    db,
    'SELECT id FROM company_staff WHERE LOWER(login) = ? OR LOWER(login) = ? LIMIT 1',
    [nextEmail, nextUnp]
  );
  if (dupStaff) {
    throw new Error('Указанный Email или УНП совпадает с логином сотрудника');
  }

  if (nextPasswordHash) {
    sqliteRun(
      db,
      'UPDATE clients SET company_name = ?, unp = ?, email = ?, phone = ?, password_hash = ?, updated_at = ? WHERE id = ?',
      [nextCompanyName, nextUnp, nextEmail, nextPhone, nextPasswordHash, nowIso, clientId]
    );
  } else {
    sqliteRun(
      db,
      'UPDATE clients SET company_name = ?, unp = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?',
      [nextCompanyName, nextUnp, nextEmail, nextPhone, nowIso, clientId]
    );
  }

  const ws = await loadClientWorkspace(clientId);
  let teamChanged = false;
  ws.team = ws.team.map((m) => {
    if (m.id === 'usr-admin') {
      teamChanged = true;
      return {
        ...m,
        name: nextCompanyName,
        email: nextEmail,
      };
    }
    return m;
  });
  if (teamChanged) {
    await saveClientWorkspace(clientId, ws);
  }

  return getClientById(clientId);
}

export async function updateStaffCredentialsByOwner(
  clientId: string,
  memberId: string,
  input: {
    login?: string;
    newPassword?: string;
    name?: string;
    position?: string;
  }
): Promise<OwnerStaffAccountRow | null> {
  const db = await getSqliteDb();
  const existingRow = sqliteGet(db, 'SELECT * FROM company_staff WHERE client_id = ? AND id = ? LIMIT 1', [
    clientId,
    memberId,
  ]);
  if (!existingRow) return null;

  const nextLogin =
    typeof input.login === 'string' && input.login.trim()
      ? input.login.trim().toLowerCase().slice(0, 190)
      : String(existingRow.login);
  const nextName =
    typeof input.name === 'string' && input.name.trim()
      ? input.name.trim().slice(0, 150)
      : String(existingRow.name);
  const nextPosition =
    typeof input.position === 'string' && input.position.trim()
      ? input.position.trim().slice(0, 150)
      : String(existingRow.position || 'Специалист по закупкам');
  const rawPassword = typeof input.newPassword === 'string' ? input.newPassword.trim() : '';

  if (nextLogin.length < 3 || /\s/.test(nextLogin)) {
    throw new Error('Логин сотрудника должен содержать минимум 3 символа без пробелов');
  }
  if (nextLogin === 'admin') {
    throw new Error('Логин «Admin» зарезервирован системой');
  }
  if (rawPassword && rawPassword.length < 6) {
    throw new Error('Новый пароль сотрудника должен быть не короче 6 символов');
  }

  const nextPasswordHash = rawPassword ? hashPassword(rawPassword) : null;
  const dupClient = sqliteGet(
    db,
    'SELECT id FROM clients WHERE LOWER(email) = ? OR unp = ? LIMIT 1',
    [nextLogin, nextLogin]
  );
  if (dupClient) {
    throw new Error('Этот логин уже используется аккаунтом компании');
  }
  const dupStaff = sqliteGet(
    db,
    'SELECT id FROM company_staff WHERE id != ? AND LOWER(login) = ? LIMIT 1',
    [memberId, nextLogin]
  );
  if (dupStaff) {
    throw new Error('Этот логин уже используется другим сотрудником');
  }

  if (nextPasswordHash) {
    sqliteRun(
      db,
      'UPDATE company_staff SET login = ?, name = ?, position = ?, password_hash = ? WHERE client_id = ? AND id = ?',
      [nextLogin, nextName, nextPosition, nextPasswordHash, clientId, memberId]
    );
  } else {
    sqliteRun(
      db,
      'UPDATE company_staff SET login = ?, name = ?, position = ? WHERE client_id = ? AND id = ?',
      [nextLogin, nextName, nextPosition, clientId, memberId]
    );
  }

  const ws = await loadClientWorkspace(clientId);
  let changed = false;
  ws.team = ws.team.map((m) => {
    if (m.id === memberId) {
      changed = true;
      return {
        ...m,
        name: nextName,
        position: nextPosition,
        email: nextLogin,
        login: nextLogin,
      };
    }
    return m;
  });
  if (changed) {
    await saveClientWorkspace(clientId, ws);
  }

  return {
    id: memberId,
    login: nextLogin,
    name: nextName,
    position: nextPosition,
    role: existingRow.role === 'admin' ? 'admin' : 'manager',
    createdAt: new Date(String(existingRow.created_at)).toISOString(),
  };
}

// --- Shared Cross-User Server Cache (SQLite L2 Storage) ---

export interface SharedCacheEntryRecord<T = unknown> {
  cacheKey: string;
  source: string;
  meta: Record<string, unknown>;
  payload: T;
  fetchedAtMs: number;
  expiresAtMs: number;
}

export async function getSharedCacheEntry<T = unknown>(
  cacheKey: string
): Promise<SharedCacheEntryRecord<T> | null> {
  const db = await getSqliteDb();
  const row = sqliteGet<{
    cache_key: string;
    source: string;
    meta_json: string;
    payload_json: string;
    fetched_at: string;
    expires_at: string;
  }>(
    db,
    'SELECT cache_key, source, meta_json, payload_json, fetched_at, expires_at FROM shared_tender_cache WHERE cache_key = ? LIMIT 1',
    [cacheKey]
  );
  if (!row) return null;
  try {
    return {
      cacheKey: String(row.cache_key),
      source: String(row.source),
      meta: JSON.parse(String(row.meta_json || '{}')) as Record<string, unknown>,
      payload: JSON.parse(String(row.payload_json)) as T,
      fetchedAtMs: new Date(String(row.fetched_at)).getTime(),
      expiresAtMs: new Date(String(row.expires_at)).getTime(),
    };
  } catch {
    return null;
  }
}

export async function setSharedCacheEntry<T = unknown>(
  cacheKey: string,
  source: string,
  payload: T,
  ttlMs: number,
  meta: Record<string, unknown> = {}
): Promise<void> {
  const nowMs = Date.now();
  const fetchedIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + Math.max(1000, ttlMs)).toISOString();
  const metaJson = JSON.stringify(meta);
  const payloadJson = JSON.stringify(payload);
  const safeKey = cacheKey.slice(0, 250);

  const db = await getSqliteDb();
  sqliteRun(
    db,
    `INSERT INTO shared_tender_cache (cache_key, source, meta_json, payload_json, fetched_at, expires_at, last_accessed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       source = excluded.source,
       meta_json = excluded.meta_json,
       payload_json = excluded.payload_json,
       fetched_at = excluded.fetched_at,
       expires_at = excluded.expires_at,
       last_accessed_at = excluded.last_accessed_at`,
    [safeKey, source.slice(0, 64), metaJson, payloadJson, fetchedIso, expiresIso, fetchedIso]
  );
}

export async function listRecentSharedCacheEntries(
  maxAgeMs: number
): Promise<Array<{ cacheKey: string; source: string; meta: Record<string, unknown>; fetchedAtMs: number }>> {
  const cutoffIso = new Date(Date.now() - Math.max(60_000, maxAgeMs)).toISOString();
  const db = await getSqliteDb();
  const rows = sqliteAll<{
    cache_key: string;
    source: string;
    meta_json: string;
    fetched_at: string;
  }>(
    db,
    'SELECT cache_key, source, meta_json, fetched_at FROM shared_tender_cache WHERE fetched_at >= ? ORDER BY fetched_at DESC LIMIT 200',
    [cutoffIso]
  );
  return rows.map((r) => {
    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(String(r.meta_json || '{}')) as Record<string, unknown>;
    } catch {
      meta = {};
    }
    return {
      cacheKey: String(r.cache_key),
      source: String(r.source),
      meta,
      fetchedAtMs: new Date(String(r.fetched_at)).getTime(),
    };
  });
}

export async function pruneExpiredSharedCache(maxStaleAgeMs = 24 * 60 * 60 * 1000): Promise<void> {
  const cutoffIso = new Date(Date.now() - Math.max(60_000, maxStaleAgeMs)).toISOString();
  const db = await getSqliteDb();
  sqliteRun(db, 'DELETE FROM shared_tender_cache WHERE fetched_at < ?', [cutoffIso]);
}

export async function getAllActiveWorkspaceKeywords(): Promise<string[]> {
  const seen = new Set<string>();
  const list: string[] = [];

  const collect = (rawJson: string) => {
    try {
      const parsed = JSON.parse(rawJson) as Array<{ word?: unknown; enabled?: unknown }>;
      if (!Array.isArray(parsed)) return;
      for (const entry of parsed) {
        if (!entry || entry.enabled === false || typeof entry.word !== 'string') continue;
        const clean = entry.word.trim();
        if (clean.length < 2) continue;
        const key = clean.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          list.push(clean);
        }
      }
    } catch {
      // ignore malformed workspace keywords JSON
    }
  };

  const db = await getSqliteDb();
  const rows = sqliteAll<{ keywords_json: string }>(db, 'SELECT keywords_json FROM client_workspaces');
  for (const r of rows) {
    collect(String(r.keywords_json || '[]'));
  }
  return list;
}

// =========================================================================
// 5-Platform Dedicated SQLite Tender Storage & `has_price` Marking System
// =========================================================================

export function computeTenderHasPrice(item: Pick<TenderItem, 'budgetAmount'>): boolean {
  return (
    typeof item.budgetAmount === 'number' &&
    Number.isFinite(item.budgetAmount) &&
    item.budgetAmount > 0
  );
}

export function stampTenderPriceMark(item: TenderItem): TenderItem {
  const hasPrice = computeTenderHasPrice(item);
  return {
    ...item,
    hasPrice,
  };
}

function buildSearchText(item: TenderItem): string {
  const parts = [
    item.externalId,
    item.title,
    item.description,
    item.buyer,
    item.buyerUnp,
    item.region,
    item.country,
    item.industry,
    item.procedureType,
    item.statusLabel,
    ...(item.okrbCodes || []),
    item.butbMeta?.producer,
    item.butbMeta?.tnvedCode,
    item.butbMeta?.brandName,
    ...(item.detailColumns || []).map((c) => `${c.label} ${c.value}`),
    ...(item.detailFields || []).map((f) => `${f.label} ${f.value}`),
  ];
  return parts
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ')
    .toLowerCase()
    .replace(/ё/g, 'е');
}

function parseFilterDateMs(raw?: string, endOfDay = false): number | null {
  if (!raw || !raw.trim()) return null;
  const clean = raw.trim();
  const ru = clean.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (ru) {
    const [, dd, mm, yyyy] = ru;
    const d = new Date(`${yyyy}-${mm}-${dd}T${endOfDay ? '23:59:59' : '00:00:00'}+03:00`);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const d = new Date(`${clean}T${endOfDay ? '23:59:59' : '00:00:00'}+03:00`);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  const d = new Date(clean);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function matchesSearchParams(item: TenderItem, params?: TenderSearchParams): boolean {
  if (!params) return true;
  const hay = buildSearchText(item);

  const checkContains = (val?: string, target?: string) => {
    const clean = (val || '').trim().toLowerCase().replace(/ё/g, 'е');
    if (!clean) return true;
    const src = (target ?? hay).toLowerCase().replace(/ё/g, 'е');
    return src.includes(clean);
  };

  if (params.num?.trim()) {
    const numQ = params.num.trim().toLowerCase();
    const idHay = `${item.externalId} ${item.id} ${item.url}`.toLowerCase();
    if (!idHay.includes(numQ)) return false;
  }

  if (params.iceGiasNum?.trim()) {
    if (!checkContains(params.iceGiasNum)) return false;
  }

  if (params.text?.trim()) {
    const tokens = params.text
      .trim()
      .toLowerCase()
      .replace(/ё/g, 'е')
      .split(/\s+/)
      .filter(Boolean);
    for (const tok of tokens) {
      if (!hay.includes(tok)) return false;
    }
  }

  if (params.unp?.trim()) {
    const u = params.unp.trim().toLowerCase();
    if (!`${item.buyerUnp} ${hay}`.toLowerCase().includes(u)) return false;
  }

  if (params.customer_text?.trim()) {
    if (!checkContains(params.customer_text, `${item.buyer} ${item.description} ${hay}`)) return false;
  }

  if (params.unpParticipant?.trim() && !checkContains(params.unpParticipant)) return false;
  if (params.participant_text?.trim() && !checkContains(params.participant_text)) return false;

  if (params.price_from?.trim()) {
    const minP = Number(params.price_from.replace(/\s+/g, '').replace(',', '.'));
    if (Number.isFinite(minP) && minP > 0) {
      if (!computeTenderHasPrice(item) || item.budgetAmount! < minP) return false;
    }
  }
  if (params.price_to?.trim()) {
    const maxP = Number(params.price_to.replace(/\s+/g, '').replace(',', '.'));
    if (Number.isFinite(maxP) && maxP > 0) {
      if (!computeTenderHasPrice(item) || item.budgetAmount! > maxP) return false;
    }
  }

  const createdFromMs = parseFilterDateMs(params.created_from, false);
  const createdToMs = parseFilterDateMs(params.created_to, true);
  if (createdFromMs !== null || createdToMs !== null) {
    const pubMs = item.publishedAt ? new Date(item.publishedAt).getTime() : NaN;
    if (Number.isNaN(pubMs)) return false;
    if (createdFromMs !== null && pubMs < createdFromMs) return false;
    if (createdToMs !== null && pubMs > createdToMs) return false;
  }

  const endFromMs = parseFilterDateMs(params.request_end_from, false);
  const endToMs = parseFilterDateMs(params.request_end_to, true);
  if (endFromMs !== null || endToMs !== null) {
    const deadMs = item.deadlineAt ? new Date(item.deadlineAt).getTime() : NaN;
    if (Number.isNaN(deadMs)) return false;
    if (endFromMs !== null && deadMs < endFromMs) return false;
    if (endToMs !== null && deadMs > endToMs) return false;
  }

  if (params.okrb?.trim()) {
    const okrbQ = params.okrb.trim().toLowerCase();
    const okrbHay = `${item.okrbCodes.join(' ')} ${item.butbMeta?.tnvedCode || ''} ${hay}`.toLowerCase();
    if (!okrbHay.includes(okrbQ)) return false;
  }

  if (params.industry?.trim() && !checkContains(params.industry)) return false;
  if (params.type?.trim() && !checkContains(params.type, `${item.procedureType} ${hay}`)) return false;
  if (params.status?.trim()) {
    const st = params.status.trim().toLowerCase();
    if (st === 'open' || st === 'active') {
      if (item.status !== 'active') return false;
    } else if (!checkContains(params.status, `${item.status} ${item.statusLabel} ${hay}`)) {
      return false;
    }
  }
  if (params.region?.trim()) {
    if (!checkContains(params.region, `${item.region} ${item.butbMeta?.location || ''} ${hay}`)) return false;
  }
  if (params.appeal?.trim() && !checkContains(params.appeal)) return false;
  if (params.funds?.trim() && !checkContains(params.funds)) return false;
  if (params.period?.trim() && !checkContains(params.period)) return false;

  // БУТБ (ppt.butb.by) multi-param fields
  if (params.tnved?.trim()) {
    const tn = params.tnved.trim().toLowerCase();
    const tnHay = `${item.butbMeta?.tnvedCode || ''} ${item.okrbCodes.join(' ')} ${hay}`.toLowerCase();
    if (!tnHay.includes(tn)) return false;
  }
  if (params.fabricator?.trim()) {
    if (!checkContains(params.fabricator, `${item.butbMeta?.producer || ''} ${item.buyer} ${hay}`)) return false;
  }
  if (params.description?.trim()) {
    if (!checkContains(params.description, `${item.description} ${item.title} ${hay}`)) return false;
  }
  if (params.country?.trim()) {
    if (!checkContains(params.country, `${item.country} ${item.butbMeta?.originCountry || ''} ${hay}`)) {
      return false;
    }
  }
  if (params.currency?.trim()) {
    const curQ = params.currency.trim().toUpperCase();
    if ((item.budgetCurrency || '').toUpperCase() !== curQ) return false;
  }
  if (params.isProducer === 'true') {
    if (!item.butbMeta?.isProducer) return false;
  } else if (params.isProducer === 'false') {
    if (item.butbMeta?.isProducer) return false;
  }
  if (params.statusOffer === 'open') {
    if (item.status !== 'active') return false;
  } else if (params.statusOffer === 'close') {
    if (item.status === 'active') return false;
  }

  return true;
}

export async function upsertPlatformTenders(
  platformId: PlatformId,
  items: TenderItem[]
): Promise<{ upserted: number; storedCount: number; pricedCount: number }> {
  const tableName = PLATFORM_TABLE_MAP[platformId];
  if (!tableName) {
    throw new Error(`Неизвестная площадка: ${platformId}`);
  }
  const db = await getSqliteDb();
  const nowIso = new Date().toISOString();
  const minDeadlineYmd = getCurrentMinDeadlineYmd();
  const minUtcIso = minskStartIsoFromYmd(minDeadlineYmd);

  // Purge rows whose submission deadline ended strictly before today (in Europe/Minsk)
  sqliteRun(
    db,
    `DELETE FROM ${tableName} WHERE deadline_at IS NOT NULL AND deadline_at != '' AND deadline_at < ?`,
    [minUtcIso],
    false
  );

  let upserted = 0;
  for (const rawItem of items) {
    if (!rawItem || !rawItem.id) continue;
    if (!isTenderDeadlineActive(rawItem, minDeadlineYmd)) continue;
    const existingRow = sqliteGet<{
      budget_amount: number | null;
      budget_currency: string | null;
      payload_json: string;
    }>(db, `SELECT budget_amount, budget_currency, payload_json FROM ${tableName} WHERE id = ? LIMIT 1`, [
      rawItem.id,
    ]);

    let merged: TenderItem = { ...rawItem };
    if (existingRow) {
      const prev = safeJsonParse<TenderItem | null>(existingRow.payload_json, null);
      if (prev) {
        // Keep enriched price/detail if newly fetched list summary doesn't carry one
        if (!computeTenderHasPrice(merged) && computeTenderHasPrice(prev)) {
          merged.budgetAmount = prev.budgetAmount;
          merged.budgetCurrency = prev.budgetCurrency;
        }
        if ((!merged.detailFields || merged.detailFields.length === 0) && prev.detailFields?.length) {
          merged.detailFields = prev.detailFields;
        }
        if ((!merged.files || merged.files.length === 0) && prev.files?.length) {
          merged.files = prev.files;
        }
        if ((!merged.lots || merged.lots.length <= 1) && prev.lots?.length > 1) {
          merged.lots = prev.lots;
        }
        if (!merged.butbMeta?.producer && prev.butbMeta?.producer) {
          merged.butbMeta = { ...prev.butbMeta, ...merged.butbMeta, producer: prev.butbMeta.producer };
        }
      }
    }

    const stamped = stampTenderPriceMark(merged);
    const hasPriceInt = stamped.hasPrice ? 1 : 0;
    const budgetVal = computeTenderHasPrice(stamped) ? stamped.budgetAmount! : null;
    const searchText = buildSearchText(stamped);

    sqliteRun(
      db,
      `INSERT INTO ${tableName} (
        id, external_id, title, buyer, buyer_unp, region, country,
        budget_amount, budget_currency, has_price,
        published_at, deadline_at, status, okrb_json, search_text, payload_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        external_id = excluded.external_id,
        title = excluded.title,
        buyer = excluded.buyer,
        buyer_unp = excluded.buyer_unp,
        region = excluded.region,
        country = excluded.country,
        budget_amount = excluded.budget_amount,
        budget_currency = excluded.budget_currency,
        has_price = excluded.has_price,
        published_at = excluded.published_at,
        deadline_at = excluded.deadline_at,
        status = excluded.status,
        okrb_json = excluded.okrb_json,
        search_text = excluded.search_text,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at`,
      [
        stamped.id,
        stamped.externalId || '',
        stamped.title || '',
        stamped.buyer || '',
        stamped.buyerUnp || '',
        stamped.region || '',
        stamped.country || '',
        budgetVal,
        stamped.budgetCurrency || null,
        hasPriceInt,
        stamped.publishedAt || null,
        stamped.deadlineAt || null,
        stamped.status || 'active',
        JSON.stringify(stamped.okrbCodes || []),
        searchText,
        JSON.stringify(stamped),
        nowIso,
      ],
      false
    );
    upserted += 1;
  }

  sqliteRun(
    db,
    `DELETE FROM ${tableName} WHERE id NOT IN (
      SELECT id FROM ${tableName} ORDER BY updated_at DESC, COALESCE(published_at, '') DESC LIMIT ${MAX_ROWS_PER_PLATFORM_TABLE}
    )`,
    [],
    false
  );

  const countRow = sqliteGet<{ total_cnt: number; priced_cnt: number }>(
    db,
    `SELECT COUNT(*) AS total_cnt, COALESCE(SUM(CASE WHEN has_price = 1 THEN 1 ELSE 0 END), 0) AS priced_cnt FROM ${tableName}`
  );
  const storedCount = Number(countRow?.total_cnt || 0);
  const pricedCount = Number(countRow?.priced_cnt || 0);

  sqliteRun(
    db,
    `UPDATE platform_sync_state SET stored_count = ?, priced_count = ?, updated_at = ? WHERE platform_id = ?`,
    [storedCount, pricedCount, nowIso, platformId],
    true
  );

  return { upserted, storedCount, pricedCount };
}

export async function updatePlatformTenderEnrichment(
  platformId: PlatformId,
  urlOrId: string,
  patch: Partial<TenderItem>
): Promise<void> {
  const tableName = PLATFORM_TABLE_MAP[platformId];
  if (!tableName) return;
  const db = await getSqliteDb();

  let row = sqliteGet<{ id: string; payload_json: string }>(
    db,
    `SELECT id, payload_json FROM ${tableName} WHERE id = ? OR external_id = ? LIMIT 1`,
    [urlOrId, urlOrId]
  );

  if (!row && urlOrId.startsWith('http')) {
    const allRows = sqliteAll<{ id: string; payload_json: string }>(
      db,
      `SELECT id, payload_json FROM ${tableName} ORDER BY updated_at DESC LIMIT 500`
    );
    for (const candidate of allRows) {
      const parsed = safeJsonParse<TenderItem | null>(candidate.payload_json, null);
      if (parsed && parsed.url === urlOrId) {
        row = candidate;
        break;
      }
    }
  }

  if (!row) return;
  const existing = safeJsonParse<TenderItem | null>(row.payload_json, null);
  if (!existing) return;

  const merged: TenderItem = stampTenderPriceMark({
    ...existing,
    ...patch,
    butbMeta:
      existing.butbMeta || patch.butbMeta
        ? {
            ...existing.butbMeta,
            ...patch.butbMeta,
            orderType:
              patch.butbMeta?.orderType || existing.butbMeta?.orderType || 'offers_substitution',
          }
        : undefined,
    budgetAmount:
      typeof patch.budgetAmount === 'number' && Number.isFinite(patch.budgetAmount) && patch.budgetAmount > 0
        ? patch.budgetAmount
        : existing.budgetAmount,
    budgetCurrency: patch.budgetCurrency || existing.budgetCurrency,
  });

  const hasPriceInt = merged.hasPrice ? 1 : 0;
  const budgetVal = computeTenderHasPrice(merged) ? merged.budgetAmount! : null;
  const nowIso = new Date().toISOString();

  const minDeadlineYmd = getCurrentMinDeadlineYmd();
  if (!isTenderDeadlineActive(merged, minDeadlineYmd)) {
    sqliteRun(db, `DELETE FROM ${tableName} WHERE id = ?`, [row.id], false);
    const countRow = sqliteGet<{ total_cnt: number; priced_cnt: number }>(
      db,
      `SELECT COUNT(*) AS total_cnt, COALESCE(SUM(CASE WHEN has_price = 1 THEN 1 ELSE 0 END), 0) AS priced_cnt FROM ${tableName}`
    );
    sqliteRun(
      db,
      `UPDATE platform_sync_state SET stored_count = ?, priced_count = ?, updated_at = ? WHERE platform_id = ?`,
      [Number(countRow?.total_cnt || 0), Number(countRow?.priced_cnt || 0), nowIso, platformId],
      true
    );
    return;
  }

  sqliteRun(
    db,
    `UPDATE ${tableName}
     SET budget_amount = ?, budget_currency = ?, has_price = ?, buyer = ?, buyer_unp = ?,
         region = ?, country = ?, published_at = ?, deadline_at = ?, search_text = ?, payload_json = ?, updated_at = ?
     WHERE id = ?`,
    [
      budgetVal,
      merged.budgetCurrency || null,
      hasPriceInt,
      merged.buyer || '',
      merged.buyerUnp || '',
      merged.region || '',
      merged.country || '',
      merged.publishedAt || null,
      merged.deadlineAt || null,
      buildSearchText(merged),
      JSON.stringify(merged),
      nowIso,
      row.id,
    ],
    false
  );

  const countRow = sqliteGet<{ total_cnt: number; priced_cnt: number }>(
    db,
    `SELECT COUNT(*) AS total_cnt, COALESCE(SUM(CASE WHEN has_price = 1 THEN 1 ELSE 0 END), 0) AS priced_cnt FROM ${tableName}`
  );
  sqliteRun(
    db,
    `UPDATE platform_sync_state SET stored_count = ?, priced_count = ?, updated_at = ? WHERE platform_id = ?`,
    [Number(countRow?.total_cnt || 0), Number(countRow?.priced_cnt || 0), nowIso, platformId],
    true
  );
}

export async function updatePlatformSyncState(
  platformId: PlatformId,
  update: {
    status: 'ok' | 'error' | 'idle';
    error?: string | null;
    latencyMs?: number;
  }
): Promise<void> {
  const tableName = PLATFORM_TABLE_MAP[platformId];
  if (!tableName) return;
  const db = await getSqliteDb();
  const nowIso = new Date().toISOString();
  const countRow = sqliteGet<{ total_cnt: number; priced_cnt: number }>(
    db,
    `SELECT COUNT(*) AS total_cnt, COALESCE(SUM(CASE WHEN has_price = 1 THEN 1 ELSE 0 END), 0) AS priced_cnt FROM ${tableName}`
  );
  const storedCount = Number(countRow?.total_cnt || 0);
  const pricedCount = Number(countRow?.priced_cnt || 0);

  sqliteRun(
    db,
    `INSERT INTO platform_sync_state (
      platform_id, table_name, stored_count, priced_count, last_polled_at, last_success_at,
      last_status, last_error, latency_ms, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform_id) DO UPDATE SET
      stored_count = excluded.stored_count,
      priced_count = excluded.priced_count,
      last_polled_at = excluded.last_polled_at,
      last_success_at = CASE WHEN excluded.last_status = 'ok' THEN excluded.last_success_at ELSE platform_sync_state.last_success_at END,
      last_status = excluded.last_status,
      last_error = excluded.last_error,
      latency_ms = excluded.latency_ms,
      updated_at = excluded.updated_at`,
    [
      platformId,
      tableName,
      storedCount,
      pricedCount,
      nowIso,
      update.status === 'ok' ? nowIso : null,
      update.status,
      update.error ? update.error.slice(0, 500) : null,
      Math.max(0, Math.round(update.latencyMs || 0)),
      nowIso,
    ]
  );
}

export async function getAllPlatformSyncStates(): Promise<PlatformSyncStatus[]> {
  const db = await getSqliteDb();
  const states = sqliteAll<{
    platform_id: string;
    table_name: string;
    last_polled_at: string | null;
    last_success_at: string | null;
    last_status: string;
    last_error: string | null;
    latency_ms: number;
  }>(db, 'SELECT * FROM platform_sync_state');

  const byId = new Map(states.map((s) => [s.platform_id, s]));
  const result: PlatformSyncStatus[] = [];

  for (const pid of ALL_PLATFORM_IDS_SERVER) {
    const tableName = PLATFORM_TABLE_MAP[pid];
    const counts = sqliteGet<{ total_cnt: number; priced_cnt: number }>(
      db,
      `SELECT COUNT(*) AS total_cnt, COALESCE(SUM(CASE WHEN has_price = 1 THEN 1 ELSE 0 END), 0) AS priced_cnt FROM ${tableName}`
    );
    const s = byId.get(pid);
    result.push({
      platformId: pid,
      tableName,
      storedCount: Number(counts?.total_cnt || 0),
      pricedCount: Number(counts?.priced_cnt || 0),
      lastPolledAt: s?.last_polled_at || null,
      lastSuccessAt: s?.last_success_at || null,
      lastStatus: (s?.last_status === 'ok' || s?.last_status === 'error' ? s.last_status : 'idle'),
      lastError: s?.last_error || null,
      latencyMs: Number(s?.latency_ms || 0),
    });
  }

  return result;
}

export async function queryPlatformTendersFromDb(options: {
  platformId: PlatformId;
  includeWithoutPrice?: boolean;
  minBudget?: number | null;
  maxBudget?: number | null;
  searchParams?: TenderSearchParams;
  limit?: number;
}): Promise<TenderItem[]> {
  const tableName = PLATFORM_TABLE_MAP[options.platformId];
  if (!tableName) return [];
  const db = await getSqliteDb();
  const limit = Math.min(MAX_ROWS_PER_PLATFORM_TABLE, Math.max(1, options.limit ?? 50000));
  const minDeadlineYmd = getCurrentMinDeadlineYmd();
  const minUtcIso = minskStartIsoFromYmd(minDeadlineYmd);

  const conditions: string[] = [
    `(deadline_at IS NULL OR deadline_at = '' OR deadline_at >= ?)`,
  ];
  const sqlParams: SqlValue[] = [minUtcIso];

  if (options.includeWithoutPrice === false) {
    conditions.push('has_price = 1');
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const rows = sqliteAll<{ payload_json: string; has_price: number; budget_amount: number | null }>(
    db,
    `SELECT payload_json, has_price, budget_amount FROM ${tableName} ${whereClause} ORDER BY COALESCE(published_at, updated_at) DESC LIMIT ?`,
    [...sqlParams, limit]
  );

  const items: TenderItem[] = [];
  for (const r of rows) {
    const parsed = safeJsonParse<TenderItem | null>(r.payload_json, null);
    if (!parsed) continue;
    const stamped = stampTenderPriceMark(parsed);
    if (!isTenderDeadlineActive(stamped, minDeadlineYmd)) continue;
    if (options.includeWithoutPrice === false && !stamped.hasPrice) continue;
    if (computeTenderHasPrice(stamped)) {
      if (typeof options.minBudget === 'number' && stamped.budgetAmount! < options.minBudget) continue;
      if (typeof options.maxBudget === 'number' && stamped.budgetAmount! > options.maxBudget) continue;
    } else if (
      (typeof options.minBudget === 'number' && options.minBudget > 0) ||
      (typeof options.maxBudget === 'number' && options.maxBudget > 0)
    ) {
      if (options.includeWithoutPrice === false) continue;
    }
    if (options.searchParams && !matchesSearchParams(stamped, options.searchParams)) continue;
    items.push(stamped);
  }
  return items;
}

export async function computePlatformPriceBoundsFromDb(
  platformIds: PlatformId[],
  searchParams?: TenderSearchParams,
  q?: string,
  keywords?: string[]
): Promise<{ min: number; max: number; pricedCount: number } | null> {
  const db = await getSqliteDb();
  let min = Infinity;
  let max = -Infinity;
  let pricedCount = 0;

  const cleanQ = (q || searchParams?.text || '').trim();
  const effectiveParams: TenderSearchParams = {
    ...(searchParams || {}),
    ...(cleanQ && !searchParams?.text ? { text: cleanQ } : {}),
  };
  const hasEffectiveParams = Object.values(effectiveParams).some(
    (v) => typeof v === 'string' && v.trim().length > 0
  );
  const cleanKeywords = !cleanQ
    ? (keywords || []).map((k) => k.trim()).filter((k) => k.length >= 2)
    : [];
  const needsItemInspection = hasEffectiveParams || cleanKeywords.length > 0;

  const minDeadlineYmd = getCurrentMinDeadlineYmd();
  const minUtcIso = minskStartIsoFromYmd(minDeadlineYmd);

  for (const pid of platformIds) {
    const tableName = PLATFORM_TABLE_MAP[pid];
    if (!tableName) continue;
    const rows = sqliteAll<{ payload_json: string; budget_amount: number }>(
      db,
      `SELECT payload_json, budget_amount FROM ${tableName} WHERE has_price = 1 AND budget_amount > 0 AND (deadline_at IS NULL OR deadline_at = '' OR deadline_at >= ?)`,
      [minUtcIso]
    );
    for (const r of rows) {
      const price = Number(r.budget_amount);
      if (!Number.isFinite(price) || price <= 0) continue;
      const parsed = safeJsonParse<TenderItem | null>(r.payload_json, null);
      if (!parsed) continue;
      const stamped = stampTenderPriceMark(parsed);
      if (!isTenderDeadlineActive(stamped, minDeadlineYmd)) continue;
      if (needsItemInspection) {
        if (hasEffectiveParams && !matchesSearchParams(stamped, effectiveParams)) continue;
        if (cleanKeywords.length > 0) {
          const hay = buildSearchText(stamped);
          if (!cleanKeywords.some((kw) => matchesPhrase(hay, kw))) continue;
        }
      }
      if (price < min) min = price;
      if (price > max) max = price;
      pricedCount += 1;
    }
  }

  if (pricedCount === 0 || !Number.isFinite(min) || !Number.isFinite(max)) {
    return null;
  }
  return {
    min: Math.floor(min),
    max: Math.ceil(max),
    pricedCount,
  };
}

export async function countPlatformTendersInDb(options: {
  platformIds: PlatformId[];
  q?: string;
  keywords?: string[];
  includeWithoutPrice?: boolean;
  minBudget?: number | null;
  maxBudget?: number | null;
  searchParams?: TenderSearchParams;
}): Promise<Partial<Record<PlatformId, number>>> {
  const counts: Partial<Record<PlatformId, number>> = {};
  const cleanQ = (options.q || '').trim();
  const cleanKeywords = !cleanQ
    ? (options.keywords || []).map((k) => k.trim()).filter((k) => k.length >= 2)
    : [];
  const effectiveParams: TenderSearchParams = {
    ...(options.searchParams || {}),
    ...(cleanQ && !options.searchParams?.text ? { text: cleanQ } : {}),
  };

  for (const pid of options.platformIds) {
    const items = await queryPlatformTendersFromDb({
      platformId: pid,
      includeWithoutPrice: options.includeWithoutPrice,
      minBudget: options.minBudget,
      maxBudget: options.maxBudget,
      searchParams: effectiveParams,
      limit: MAX_ROWS_PER_PLATFORM_TABLE,
    }).catch(() => [] as TenderItem[]);

    if (cleanKeywords.length === 0) {
      counts[pid] = items.length;
      continue;
    }

    let matched = 0;
    for (const item of items) {
      const hay = buildSearchText(item);
      if (cleanKeywords.some((kw) => matchesPhrase(hay, kw))) {
        matched += 1;
      }
    }
    counts[pid] = matched;
  }

  return counts;
}
