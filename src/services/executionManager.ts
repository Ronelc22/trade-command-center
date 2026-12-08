import crypto from 'crypto';
import {eq} from 'drizzle-orm';
import {db} from '../db/index.ts';
import {
  auditLogs,
  executionEvents,
  executionLeases,
  mt5Accounts,
  notifications,
} from '../db/schema.ts';

const LEASE_TTL_MS = 90_000;

export async function ensureLeaseForAccount(userId: number, accountId: number, env: 'PC' | 'VPS') {
  const existing = await db
    .select()
    .from(executionLeases)
    .where(eq(executionLeases.accountId, accountId));

  if (existing.length > 0) return existing[0];

  const [created] = await db
    .insert(executionLeases)
    .values({
      userId,
      accountId,
      activeEnv: env,
      executorId: `${env.toLowerCase()}-exec-${crypto.randomBytes(4).toString('hex')}`,
      fencingToken: 1,
      leaseExpiresAt: new Date(Date.now() + LEASE_TTL_MS),
      pcStatus: env === 'PC' ? 'STANDBY' : 'OFFLINE',
      vpsStatus: env === 'VPS' ? 'STANDBY' : 'OFFLINE',
    })
    .returning();

  return created;
}

export async function assertLeaseAuthority(
  accountId: number,
  claimedEnv: 'PC' | 'VPS',
  claimedFencingToken: number,
): Promise<{authorized: boolean; reason?: string}> {
  const [lease] = await db
    .select()
    .from(executionLeases)
    .where(eq(executionLeases.accountId, accountId));

  if (!lease) {
    return {
      authorized: false,
      reason: 'Sin lease de ejecución activo; transferencia bloqueada por seguridad.',
    };
  }

  if (lease.activeEnv !== claimedEnv) {
    return {
      authorized: false,
      reason: `Ejecución rechazada: autoridad activa pertenece a ${lease.activeEnv}, no a ${claimedEnv}.`,
    };
  }

  if (claimedFencingToken < lease.fencingToken) {
    return {
      authorized: false,
      reason: `Fencing token obsoleto (${claimedFencingToken} < ${lease.fencingToken}); split-brain bloqueado.`,
    };
  }

  return {authorized: true};
}

export async function transferExecutionEnv(params: {
  userId: number;
  accountId: number;
  targetEnv: 'PC' | 'VPS';
  actorEmail: string;
  deviceLabel: string;
}) {
  const {userId, accountId, targetEnv, actorEmail, deviceLabel} = params;
  const lease = await ensureLeaseForAccount(userId, accountId, targetEnv);
  const previousEnv = lease.activeEnv;
  const nextToken = lease.fencingToken + 1;
  const nextExecutorId = `${targetEnv.toLowerCase()}-exec-${crypto.randomBytes(4).toString('hex')}`;

  const [updatedLease] = await db
    .update(executionLeases)
    .set({
      activeEnv: targetEnv,
      executorId: nextExecutorId,
      fencingToken: nextToken,
      leaseExpiresAt: new Date(Date.now() + LEASE_TTL_MS),
      lastSyncAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(executionLeases.accountId, accountId))
    .returning();

  await db
    .update(mt5Accounts)
    .set({
      executionEnv: targetEnv,
      updatedAt: new Date(),
    })
    .where(eq(mt5Accounts.id, accountId));

  await db.insert(executionEvents).values({
    userId,
    traceId: `handover_${crypto.randomBytes(6).toString('hex')}`,
    eventType: 'ENV_HANDOVER',
    sourceAccountId: accountId,
    status: 'ACCEPTED',
    details: `Autoridad transferida de ${previousEnv} a ${targetEnv} (Fencing Token #${nextToken}).`,
  });

  await db.insert(notifications).values({
    userId,
    category: 'EXECUTION',
    severity: 'INFO',
    title: `Transferencia de ejecución a ${targetEnv}`,
    message: `Cuenta #${accountId} ahora bajo Single Active Executor ${targetEnv} (Token #${nextToken}).`,
    channels: 'IN_APP,PUSH',
  });

  await db.insert(auditLogs).values({
    userId,
    actorEmail,
    deviceLabel,
    action: 'TRANSFER_EXECUTION_ENV',
    resourceType: 'EXECUTION_LEASE',
    resourceId: String(accountId),
    previousState: JSON.stringify({activeEnv: previousEnv, fencingToken: lease.fencingToken}),
    newState: JSON.stringify({activeEnv: targetEnv, fencingToken: nextToken}),
  });

  return updatedLease;
}
