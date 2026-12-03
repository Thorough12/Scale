// Tamper-evident audit trail. Each row stores SHA-256(row + previous hash); a Postgres advisory lock
// serialises writers so the chain stays linear across API and worker processes.
import type { Request } from 'express';
import { desc, asc, gt, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { sha256 } from './crypto.js';
import { logger } from './logger.js';

const AUDIT_LOCK = 774_211;
type Opts = { resource?: string; resourceId?: string | number | null; outcome?: 'success' | 'failure' | 'denied' | 'error'; detail?: unknown; userId?: number | null; agencyId?: number | null };

const digest = (r: Record<string, unknown>) => sha256(JSON.stringify([r.ts, r.agencyId, r.userId, r.action, r.resource, r.resourceId, r.outcome, r.ip, r.detail, r.prevHash]));

export async function audit(req: Request | null, action: string, o: Opts = {}) {
  const u = req?.user;
  const row = {
    ts: new Date(),
    agencyId: o.agencyId ?? u?.agencyId ?? null,
    userId: o.userId ?? u?.id ?? null,
    action,
    resource: o.resource ?? null,
    resourceId: o.resourceId == null ? null : String(o.resourceId),
    outcome: o.outcome ?? 'success',
    ip: req?.ip ?? null,
    detail: o.detail === undefined ? null : JSON.stringify(o.detail),
    prevHash: '',
    hash: '',
  };
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${AUDIT_LOCK})`);
      const [prev] = await tx.select({ hash: schema.auditLog.hash }).from(schema.auditLog).orderBy(desc(schema.auditLog.id)).limit(1);
      row.prevHash = prev?.hash ?? 'GENESIS';
      row.hash = digest({ ...row, ts: row.ts.toISOString() });
      await tx.insert(schema.auditLog).values(row);
    });
  } catch (err) {
    // Never drop an audit event silently: surface it to operations.
    logger.error({ err, action }, 'AUDIT WRITE FAILED');
  }
}

export async function verifyChain(): Promise<{ ok: true; entries: number } | { ok: false; brokenAt: number }> {
  let prev = 'GENESIS', lastId = 0, n = 0;
  for (;;) {
    const rows = await db.select().from(schema.auditLog).where(gt(schema.auditLog.id, lastId)).orderBy(asc(schema.auditLog.id)).limit(2000);
    if (!rows.length) return { ok: true, entries: n };
    for (const r of rows) {
      if (r.prevHash !== prev || digest({ ...r, ts: r.ts.toISOString() }) !== r.hash) return { ok: false, brokenAt: r.id };
      prev = r.hash; lastId = r.id; n++;
    }
  }
}
