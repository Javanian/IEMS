'use strict';

process.env.TZ = 'Asia/Makassar';

const test = require('node:test');
const assert = require('node:assert/strict');

let queries;
const db = {
  async query(sql, params) {
    queries.push(params);
    return { rows: [] };
  },
};
for (const name of ['../db', '../dbStaging']) {
  const file = require.resolve(name);
  require.cache[file] = { id: file, filename: file, loaded: true, exports: db };
}
const timesheets = require('./timesheet_transactionController');
const machineHours = require('./machineHoursValidationController');
const dashboard = require('./dashboardController');

async function dates(handler, query = {}) {
  queries = [];
  const answer = { status: 200 };
  const res = {
    status(code) {
      answer.status = code;
      return res;
    },
    json() {},
  };
  await handler({ query, params: { serialnumber: '1001', machineno: '7' } }, res);
  assert.equal(answer.status, 200);
  assert.ok(queries.length > 0, 'the handler reached the database');
  return queries[0].filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value));
}

test.beforeEach((t) => {
  // 02:00 on 24 December in Makassar, still 23 December in UTC.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 23, 18) });
});

test('without dates in the request, the last day is today at the plant', async () => {
  const month = ['2026-11-24', '2026-12-24'];
  const week = ['2026-12-17', '2026-12-24'];
  assert.deepEqual(await dates(timesheets.validationStats), month);
  assert.deepEqual(await dates(timesheets.validationGroupRecords), month);
  assert.deepEqual(await dates(machineHours.validationStats), week);
  assert.deepEqual(await dates(machineHours.validationGroupRecords), week);
  assert.deepEqual(await dates(dashboard.getMachineHoursMatrix), ['2026-12-18', '2026-12-24']);
});

test('dates in the request are used as they are', async () => {
  const query = { from: '2026-12-01', to: '2026-12-03', start: '2026-12-01', end: '2026-12-03' };
  const asked = ['2026-12-01', '2026-12-03'];
  assert.deepEqual(await dates(timesheets.validationStats, query), asked);
  assert.deepEqual(await dates(machineHours.validationStats, query), asked);
  assert.deepEqual(await dates(dashboard.getMachineHoursMatrix, query), asked);
});
