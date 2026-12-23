'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const CARDS = [
  { nfcid: '1112223', full_name: 'Operator One', roles: 'OPERATOR' },
  { nfcid: '4445556', full_name: 'Foreman One', roles: 'FOREMAN' },
];
let writes;

const dbPath = require.resolve('../db');
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(sql, params) {
      if (/FROM usernfc/.test(sql)) {
        return { rows: CARDS.filter((card) => params[0].includes(card.nfcid)) };
      }
      writes.push({ sql, params });
      return { rows: [{ validation_status: params[0], validation_by: params[1] }] };
    },
  },
};
const { controls } = require('./processControlController');

async function call(handler, body) {
  writes = [];
  const answer = { status: 200 };
  const res = {
    status(code) {
      answer.status = code;
      return res;
    },
    json(payload) {
      answer.body = payload;
    },
  };
  await handler({ params: { id: '7' }, body }, res);
  return answer;
}

test('a parameter record is approved under the name on the foreman card', async () => {
  const answer = await call(controls.validate, {
    nfcid: '0004445556',
    validation_status: 'Accept',
    validation_by: 'Somebody Else',
  });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, { validation_status: 'Accept', validation_by: 'Foreman One' });
});

test('without a foreman card nothing is approved', async () => {
  for (const nfcid of ['0001112223', '999', '', undefined]) {
    const answer = await call(controls.validate, {
      nfcid,
      validation_status: 'Accept',
      validation_by: 'Foreman One',
    });
    assert.equal(answer.status, 403, `card ${nfcid}`);
    assert.deepEqual(writes, []);
  }
});

test('a new record cannot arrive already approved', async () => {
  await call(controls.create, {
    emp_sn: '1001',
    validation_status: 'Accept',
    validation_by: 'Foreman One',
    validation_date: '2026-01-01',
  });
  assert.equal(writes.length, 1);
  assert.ok(!writes[0].params.includes('Accept') && !writes[0].params.includes('Foreman One'));
});
