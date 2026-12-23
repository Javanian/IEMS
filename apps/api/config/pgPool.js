const { Pool } = require('pg');

/**
 * When the database closes a connection (restart, failover, PgBouncer reload), node-postgres emits an
 * 'error' event, and without a listener Node stops the whole process. The pool recovers by itself: it
 * drops the connection and opens a new one for the next query.
 */
function createPool(config) {
  const pool = new Pool(config);
  pool.on('error', (err) => console.error('[db] lost a connection:', err.message));
  // A connection that is in use reports the loss through its running or next query.
  pool.on('connect', (client) => client.on('error', () => {}));
  return pool;
}

module.exports = { createPool };
