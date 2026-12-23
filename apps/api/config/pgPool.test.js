'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { createPool } = require('./pgPool');

/** Stands in for a PostgreSQL connection. The pool under test is the real one. */
class FakeClient extends EventEmitter {
  _queryable = true;
  connect(done) {
    setImmediate(done);
  }
  end(done) {
    if (done) setImmediate(done);
  }
}

const lost = () => new Error('terminating connection due to administrator command');

test('a connection that the database closes does not stop the process', async (t) => {
  const log = t.mock.method(console, 'error', () => {});

  await t.test('while it waits in the pool', async () => {
    const pool = createPool({ Client: FakeClient });
    const client = await pool.connect();
    client.release();
    assert.doesNotThrow(() => client.emit('error', lost()));
    assert.match(log.mock.calls[0].arguments.join(' '), /lost a connection: terminating/);
    assert.notEqual(await pool.connect(), client, 'the next caller gets a new connection');
  });

  await t.test('while a transaction uses it', async () => {
    const client = await createPool({ Client: FakeClient }).connect();
    assert.doesNotThrow(() => client.emit('error', lost()));
  });
});
