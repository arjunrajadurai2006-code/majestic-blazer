import { pool } from '../config/db.js';

function formatSafeRollbackError(rollbackErr) {
  if (!rollbackErr) return 'unknown rollback error';
  const code = rollbackErr.code ? `[${rollbackErr.code}] ` : '';
  const raw = String(rollbackErr.message || 'rollback failed')
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[REDACTED_DSN]')
    .slice(0, 160);
  return `${code}${raw}`;
}

/**
 * Executes work safely inside a PostgreSQL transaction.
 * If externalClient is supplied, reuses that active transaction client without starting
 * or finishing a nested transaction. Otherwise acquires a pooled client, guarantees
 * single-attempt rollback on failure, logs rollback failures without leaking secrets,
 * preserves the root error, and evicts tainted connections via client.release(err).
 */
export const runInTransaction = async (label, work, externalClient = null) => {
  const isExternalClient = Boolean(externalClient && typeof externalClient.query === 'function');
  if (isExternalClient) {
    return work(externalClient, { rollback: async () => {}, isNested: true });
  }

  const client = await pool.connect();
  let inTransaction = false;
  let releaseError;

  const rollbackOnce = async () => {
    if (!inTransaction) return;
    inTransaction = false;
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error(`[${label}] Transaction rollback failed: ${formatSafeRollbackError(rollbackErr)}`);
      releaseError = rollbackErr instanceof Error ? rollbackErr : new Error('Transaction rollback failed');
    }
  };

  try {
    await client.query('BEGIN');
    inTransaction = true;

    const result = await work(client, { rollback: rollbackOnce, isNested: false });

    if (inTransaction) {
      await client.query('COMMIT');
      inTransaction = false;
    }
    return result;
  } catch (err) {
    if (inTransaction) {
      await rollbackOnce();
    } else {
      releaseError = releaseError || (err instanceof Error ? err : new Error('Transaction failed'));
    }
    throw err;
  } finally {
    client.release(releaseError);
  }
};
