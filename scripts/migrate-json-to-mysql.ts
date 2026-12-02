import 'dotenv/config';
import fs from 'fs';
import mysql from 'mysql2/promise';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getOrCreateAdminWorkspaceClient,
  isMysqlConfigured,
  loadClientWorkspace,
  saveClientWorkspace,
} from '../server/database.ts';
import type {
  ClientAccount,
  ContactRequestItem,
  IssueReport,
  SubscriptionPlanId,
  SubscriptionReceiptStatus,
  WorkspaceState,
} from '../src/types/tender.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DB_DIR = path.join(DATA_DIR, 'db');

function toMysqlDate(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  return safe.toISOString().slice(0, 19).replace('T', ' ');
}

function readJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

interface StoredClient extends ClientAccount {
  passwordHash: string;
}

interface StoredStaff {
  id: string;
  clientId: string;
  login: string;
  passwordHash: string;
  name: string;
  position: string;
  role: 'admin' | 'manager';
  createdAt: string;
}

interface StoredSub {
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

async function main() {
  if (!isMysqlConfigured()) {
    console.error('Ошибка: заполните MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER и MYSQL_PASSWORD в .env');
    process.exit(1);
  }

  const args = process.argv.slice(2);
  const targetEmailArg = args.find((a) => a.startsWith('--target-email='))?.split('=')[1]?.trim().toLowerCase();
  const forceLegacy = args.includes('--force-legacy');

  // Ensure schema & admin workspace via database helper
  const adminClient = await getOrCreateAdminWorkspaceClient();

  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST!.trim(),
    port: Number(process.env.MYSQL_PORT || 3306),
    database: process.env.MYSQL_DATABASE!.trim(),
    user: process.env.MYSQL_USER!.trim(),
    password: process.env.MYSQL_PASSWORD || '',
    waitForConnections: true,
    connectionLimit: 5,
    charset: 'utf8mb4',
  });

  try {
    const clients = readJson<StoredClient[]>(path.join(DB_DIR, 'clients.json'), []).filter(
      (c) => c.email.toLowerCase() !== 'demo@tenderone.by'
    );
    let importedClients = 0;

    for (const c of clients) {
      await pool.execute(
        `INSERT INTO clients (
          id, unp, email, phone, company_name, password_hash, plan_id,
          subscription_status, trial_ends_at, subscription_ends_at, paid_total_byn, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          phone = VALUES(phone),
          company_name = VALUES(company_name),
          plan_id = VALUES(plan_id),
          subscription_status = VALUES(subscription_status),
          trial_ends_at = VALUES(trial_ends_at),
          subscription_ends_at = VALUES(subscription_ends_at),
          paid_total_byn = VALUES(paid_total_byn)`,
        [
          c.id,
          c.unp,
          c.email.toLowerCase(),
          c.phone,
          c.companyName,
          c.passwordHash,
          c.planId,
          c.subscriptionStatus,
          toMysqlDate(c.trialEndsAt),
          c.subscriptionEndsAt ? toMysqlDate(c.subscriptionEndsAt) : null,
          Number(c.paidTotalByn || 0),
          toMysqlDate(c.createdAt),
        ]
      );
      importedClients++;

      const wsFile = path.join(DB_DIR, 'workspaces', `${c.id}.json`);
      if (fs.existsSync(wsFile)) {
        const ws = readJson<WorkspaceState | null>(wsFile, null);
        if (ws) {
          await saveClientWorkspace(c.id, ws);

          for (const [tenderId, wf] of Object.entries(ws.workflow || {})) {
            await pool.execute(
              `INSERT INTO client_workflow (client_id, tender_id, saved, hidden, stage, updated_by, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE
                 saved = VALUES(saved),
                 hidden = VALUES(hidden),
                 stage = VALUES(stage),
                 updated_by = VALUES(updated_by),
                 updated_at = VALUES(updated_at)`,
              [
                c.id,
                tenderId.slice(0, 120),
                wf.saved ? 1 : 0,
                wf.hidden ? 1 : 0,
                wf.stage || 'none',
                (wf.updatedBy || '').slice(0, 120),
                toMysqlDate(wf.updatedAt),
              ]
            );
          }

          for (const list of Object.values(ws.comments || {})) {
            for (const cmt of list) {
              await pool.execute(
                `INSERT IGNORE INTO client_comments (id, client_id, tender_id, author_id, author_name, text, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                  cmt.id,
                  c.id,
                  cmt.tenderId.slice(0, 128),
                  cmt.authorId,
                  cmt.authorName.slice(0, 120),
                  cmt.text,
                  toMysqlDate(cmt.createdAt),
                ]
              );
            }
          }
        }
      }
    }

    // Legacy single-tenant data/workspace.json migration
    const legacyFile = path.join(DATA_DIR, 'workspace.json');
    let legacyMigrated = false;
    if (fs.existsSync(legacyFile)) {
      const legacyWs = readJson<Partial<WorkspaceState> | null>(legacyFile, null);
      if (legacyWs) {
        let targetClientId = adminClient.id;
        if (targetEmailArg) {
          const found = clients.find((c) => c.email.toLowerCase() === targetEmailArg);
          if (found) targetClientId = found.id;
        }
        const currentWs = await loadClientWorkspace(targetClientId);
        const shouldApply = forceLegacy || (currentWs.filters.length <= 3 && currentWs.cachedTenders.length === 0);
        if (shouldApply) {
          const merged: WorkspaceState = {
            ...currentWs,
            keywords: Array.isArray(legacyWs.keywords) && legacyWs.keywords.length > 0 ? legacyWs.keywords : currentWs.keywords,
            filters: Array.isArray(legacyWs.filters) && legacyWs.filters.length > 0 ? legacyWs.filters : currentWs.filters,
            myOkrbCodes:
              Array.isArray(legacyWs.myOkrbCodes) && legacyWs.myOkrbCodes.length > 0
                ? legacyWs.myOkrbCodes
                : currentWs.myOkrbCodes,
            disabledPlatforms: Array.isArray(legacyWs.disabledPlatforms)
              ? legacyWs.disabledPlatforms
              : currentWs.disabledPlatforms,
            team: Array.isArray(legacyWs.team) && legacyWs.team.length > 0 ? legacyWs.team : currentWs.team,
            seenTenderIds:
              Array.isArray(legacyWs.seenTenderIds) && legacyWs.seenTenderIds.length > 0
                ? legacyWs.seenTenderIds
                : currentWs.seenTenderIds,
            cachedTenders:
              Array.isArray(legacyWs.cachedTenders) && legacyWs.cachedTenders.length > 0
                ? legacyWs.cachedTenders
                : currentWs.cachedTenders,
          };
          await saveClientWorkspace(targetClientId, merged);

          for (const [tenderId, wf] of Object.entries(legacyWs.workflow || {})) {
            await pool.execute(
              `INSERT IGNORE INTO client_workflow (client_id, tender_id, saved, hidden, stage, updated_by, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [
                targetClientId,
                tenderId.slice(0, 120),
                wf.saved ? 1 : 0,
                wf.hidden ? 1 : 0,
                wf.stage || 'none',
                (wf.updatedBy || '').slice(0, 120),
                toMysqlDate(wf.updatedAt),
              ]
            );
          }

          for (const list of Object.values(legacyWs.comments || {})) {
            for (const cmt of list) {
              await pool.execute(
                `INSERT IGNORE INTO client_comments (id, client_id, tender_id, author_id, author_name, text, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                  cmt.id,
                  targetClientId,
                  cmt.tenderId.slice(0, 128),
                  cmt.authorId,
                  cmt.authorName.slice(0, 120),
                  cmt.text,
                  toMysqlDate(cmt.createdAt),
                ]
              );
            }
          }
          legacyMigrated = true;
        }
      }
    }

    // Migrate subscriptions
    const subs = readJson<StoredSub[]>(path.join(DB_DIR, 'subscriptions.json'), []);
    for (const s of subs) {
      if (!clients.some((c) => c.id === s.clientId)) continue;
      await pool.execute(
        `INSERT IGNORE INTO client_subscriptions (
          id, client_id, plan_id, payment_status, amount_byn, starts_at, ends_at, note, cancelled_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          s.id,
          s.clientId,
          s.planId,
          s.paymentStatus || 'trial',
          Number(s.amountByn || 0),
          toMysqlDate(s.startsAt),
          toMysqlDate(s.endsAt),
          (s.note || '').slice(0, 255),
          s.cancelledAt ? toMysqlDate(s.cancelledAt) : null,
          toMysqlDate(s.createdAt),
        ]
      );
    }

    // Migrate company staff
    const staffList = readJson<StoredStaff[]>(path.join(DB_DIR, 'staff_users.json'), []);
    for (const st of staffList) {
      if (!clients.some((c) => c.id === st.clientId)) continue;
      await pool.execute(
        `INSERT IGNORE INTO company_staff (id, client_id, login, password_hash, name, position, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          st.id,
          st.clientId,
          st.login.toLowerCase(),
          st.passwordHash,
          st.name.slice(0, 150),
          (st.position || 'Специалист по закупкам').slice(0, 150),
          st.role === 'admin' ? 'admin' : 'manager',
          toMysqlDate(st.createdAt),
        ]
      );
    }

    // Migrate issues
    const issues = readJson<IssueReport[]>(path.join(DB_DIR, 'issues.json'), []);
    for (const iss of issues) {
      await pool.execute(
        `INSERT IGNORE INTO issue_reports (
          id, client_id, unp, company_name, contact, section, category, priority, description, status, owner_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          iss.id,
          iss.clientId || null,
          (iss.unp || '').slice(0, 20),
          (iss.companyName || '').slice(0, 255),
          iss.contact.slice(0, 190),
          (iss.section || 'Общий раздел').slice(0, 120),
          (iss.category || 'Другое').slice(0, 120),
          iss.priority === 'high' ? 'high' : 'normal',
          iss.description,
          iss.status || 'open',
          iss.ownerNote || '',
          toMysqlDate(iss.createdAt),
          toMysqlDate(iss.updatedAt),
        ]
      );
    }

    // Migrate contact requests
    const contacts = readJson<ContactRequestItem[]>(path.join(DB_DIR, 'contacts.json'), []);
    for (const cr of contacts) {
      await pool.execute(
        `INSERT IGNORE INTO contact_requests (id, name, contact, message, created_at) VALUES (?, ?, ?, ?, ?)`,
        [cr.id, cr.name.slice(0, 150), cr.contact.slice(0, 190), cr.message || '', toMysqlDate(cr.createdAt)]
      );
    }

    // Migrate owner password hash if saved locally
    const ownerJson = readJson<{ adminPasscodeHash?: string } | null>(path.join(DB_DIR, 'owner.json'), null);
    if (ownerJson?.adminPasscodeHash) {
      await pool.execute(
        `INSERT IGNORE INTO owner_settings (id, admin_passcode_hash) VALUES (1, ?)`,
        [ownerJson.adminPasscodeHash]
      );
    }

    console.log(
      `Миграция завершена успешно: клиентов=${importedClients}, сотрудников=${staffList.length}, подписок=${subs.length}, обращений=${issues.length}, legacy workspace=${legacyMigrated ? 'перенесён' : 'не требовался/пропущен'}.`
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Ошибка миграции:', err);
  process.exit(1);
});
