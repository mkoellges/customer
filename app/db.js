// The only file that knows about pg. Routes use q() and tx().
import pg from 'pg';

// In the cluster the connection goes to postgresql-01-rw, whose certificate is
// signed by the cluster's own CA. The app does not carry that CA, so the
// certificate is not verified while the connection stays encrypted. Locally
// PGSSLMODE=disable turns TLS off completely, because the test container serves
// none at all.
export const pool = new pg.Pool({
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 5432),
  database: process.env.PGDATABASE ?? 'example-app-test',
  user: process.env.PGUSER ?? 'example_app',
  password: process.env.PGPASSWORD,
  ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

// A pooled client that is sitting idle when the connection dies emits 'error' on
// the pool. Without a listener Node treats it as an unhandled error event and
// kills the process: a database restart or failover would crash-loop every pod
// instead of the app answering 503 and reconnecting on the next request.
//
// Nothing to do here but log it. pg discards the broken client itself and opens
// a fresh one when the next query comes in.
pool.on('error', (err) => {
  console.error('idle database client dropped its connection:', err.message);
});

// One-off query. Returns the rows, because no caller has needed more.
export async function q(text, params = []) {
  const res = await pool.query(text, params);
  return res.rows;
}

// Runs fn inside a transaction and hands it a client. Commits on return, rolls
// back on throw. Callers that touch two tables must use this.
export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
