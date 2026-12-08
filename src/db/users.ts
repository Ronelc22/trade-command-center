import {eq} from 'drizzle-orm';
import {db} from './index.ts';
import {copierGlobalState, notificationPreferences, users} from './schema.ts';

const DEFAULT_ALERT_TYPES = [
  'ORDER_OPEN',
  'ORDER_CLOSE',
  'COPY_ERROR',
  'EXECUTION_SLIPPAGE',
  'ACCOUNT_DISCONNECTED',
  'AGENT_DISCONNECTED',
  'VPS_DISCONNECTED',
  'DAILY_LIMIT_REACHED',
  'HIGH_DRAWDOWN',
  'EXCESSIVE_RISK',
  'SL_MODIFIED',
  'DUPLICATE_DETECTED',
  'EXECUTION_TRANSFER',
  'SYNC_FAILURE',
];

export async function getOrCreateUser(uid: string, email: string) {
  try {
    const result = await db
      .insert(users)
      .values({uid, email})
      .onConflictDoUpdate({
        target: users.uid,
        set: {email},
      })
      .returning();

    const user = result[0];

    await db
      .insert(copierGlobalState)
      .values({userId: user.id, isPaused: false, emergencyStopped: false})
      .onConflictDoNothing();

    const existingPrefs = await db
      .select()
      .from(notificationPreferences)
      .where(eq(notificationPreferences.userId, user.id));

    if (existingPrefs.length === 0) {
      await db.insert(notificationPreferences).values(
        DEFAULT_ALERT_TYPES.map((alertType) => ({
          userId: user.id,
          alertType,
          inAppEnabled: true,
          pushEnabled: true,
          emailEnabled: false,
        })),
      );
    }

    return user;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Failed to synchronize user account.', {cause: error});
  }
}
