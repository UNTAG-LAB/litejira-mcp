'use strict';

// 工單網址（webUrl）：格式、附在哪些回應、哪些回應刻意不附。

const test = require('node:test');
const assert = require('node:assert');

const { callTool, handleJsonRpcRequest } = require('../litejira-mcp-server');
const { ticketWebUrl } = require('../litejira-v1-transport');

const BASE = 'https://litejira.example.com';
const UUID = '3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f607';
const UUID2 = '4f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f608';
const KEY = 'ticket-web-url-key-0001';
const WEB_URL = BASE + '/#/t/%232333';

function cfg(extra) {
  return Object.assign({ apiUrl: BASE, token: 'ltj_pat_test_abcdefgh', project: 'LTJ', enableWrites: true }, extra || {});
}

function okFetch(data) {
  return function () {
    return Promise.resolve({
      status: 200,
      text: function () { return Promise.resolve(JSON.stringify({ data: data })); }
    });
  };
}

function detail() {
  return { id: UUID, key: '2333', title: '子單', parent: { id: UUID2, key: '2300' }, mrLinks: [] };
}

test('網址格式：純數字編號帶 %23，舊單編號原樣', function () {
  assert.strictEqual(ticketWebUrl('https://litejira.untaglab.com', '2333'), 'https://litejira.untaglab.com/#/t/%232333');
  assert.strictEqual(ticketWebUrl('https://litejira.untaglab.com', 'BUG-1205'), 'https://litejira.untaglab.com/#/t/BUG-1205');
});

test('站台網址：去掉結尾的 /api/v1 與斜線，保留子路徑，本機站可用', function () {
  assert.strictEqual(ticketWebUrl(BASE + '/api/v1', '2333'), WEB_URL);
  assert.strictEqual(ticketWebUrl(BASE + '/', '2333'), WEB_URL);
  assert.strictEqual(ticketWebUrl(BASE + '/litejira', '2333'), BASE + '/litejira/#/t/%232333');
  assert.strictEqual(ticketWebUrl(BASE + '/litejira/api/v1/', '2333'), BASE + '/litejira/#/t/%232333');
  assert.strictEqual(ticketWebUrl('http://localhost:5199', '2333'), 'http://localhost:5199/#/t/%232333');
});

test('讀單張工單附 webUrl；母單不附，其餘內容相同', async function () {
  const res = await handleJsonRpcRequest(
    { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'litejira://ticket/2333' } }, cfg(), okFetch(detail()));
  assert.deepStrictEqual(JSON.parse(res.result.contents[0].text), Object.assign(detail(), { webUrl: WEB_URL }));
});

test('完整與精簡清單的每一筆都附 webUrl，母單不附', async function () {
  for (const view of [undefined, 'compact']) {
    const result = await callTool('litejira.searchTickets', view ? { view: view } : {}, cfg(),
      okFetch({ items: [detail(), { id: UUID2, key: 'BUG-1205', parent: null }], nextCursor: null }));
    assert.deepStrictEqual(result.structuredContent, {
      items: [
        Object.assign(detail(), { webUrl: WEB_URL }),
        { id: UUID2, key: 'BUG-1205', parent: null, webUrl: BASE + '/#/t/BUG-1205' }
      ],
      nextCursor: null
    });
    assert.deepStrictEqual(JSON.parse(result.content[0].text), result.structuredContent);
  }
});

const SINGLE_WRITES = [
  ['litejira.createTicket', { type: 'BUG', title: 't', priority: 'P1-高' }],
  ['litejira.updateField', { ticketId: '2333', field: 'title', value: 'x' }],
  ['litejira.updateField', { ticketId: '2333', field: 'targetVersion', value: UUID2 }],
  ['litejira.updateField', { ticketId: '2333', field: 'assigneeId', value: UUID2, reason: 'r' }],
  ['litejira.updateField', { ticketId: '2333', field: 'parentId', value: UUID2 }],
  ['litejira.updateField', { ticketId: '2333', field: 'status', value: '開發中', force: true, reason: 'r' }],
  ['litejira.transitionTicket', { ticketId: '2333', action: '開始開發' }],
  ['litejira.reassignTicket', { ticketId: '2333', assigneeId: UUID2, reason: 'r' }],
  ['litejira.convertTicketType', { ticketId: '2333', type: 'REQ' }],
  ['litejira.linkTickets', { childId: '2333', parentId: UUID2 }]
];

test('建單與每一種單張修改都附 webUrl', async function () {
  for (const pair of SINGLE_WRITES) {
    const label = pair[0] + ' ' + (pair[1].field || '');
    const result = await callTool(pair[0], Object.assign({ idempotencyKey: KEY }, pair[1]), cfg(), okFetch(detail()));
    assert.ok(!result.isError, label + JSON.stringify(result));
    assert.deepStrictEqual(result.structuredContent, Object.assign(detail(), { webUrl: WEB_URL }), label);
  }
});

const BATCH_WRITES = [
  ['litejira.batchTransition', { action: '開始開發' }],
  ['litejira.batchReassign', { assigneeId: UUID2, reason: 'r' }],
  ['litejira.batchSetField', { field: 'priority', value: 'P1-高' }],
  ['litejira.batchSetField', { field: 'targetVersion', value: UUID2 }]
];

test('批次：成功清單用回應的 key 組網址（不用呼叫端送的 UUID），失敗清單不附', async function () {
  for (const pair of BATCH_WRITES) {
    const ok = { ticket: UUID, id: UUID, key: '2333', status: '開發中', assignee: null };
    const bad = { ticket: '777', error: { code: 'permission_denied', message: '權限不足' } };
    const result = await callTool(pair[0], Object.assign({ tickets: [UUID, '777'], idempotencyKey: KEY }, pair[1]),
      cfg(), okFetch({ succeeded: [ok], failed: [bad] }));
    assert.deepStrictEqual(result.structuredContent,
      { succeeded: [Object.assign({}, ok, { webUrl: WEB_URL })], failed: [bad] }, pair[0]);
  }
});

test('replyFeedback、關聯單不附 webUrl', async function () {
  const reply = await callTool('litejira.replyFeedback',
    { ticketId: '2333', content: '已修正', transition: { action: '開始開發' }, idempotencyKey: KEY }, cfg(), okFetch(detail()));
  assert.ok(!reply.isError);
  assert.ok(!JSON.stringify(reply).includes('webUrl'));

  const relations = { items: [{ kind: 'relates', ticket: { id: UUID2, key: '2300' } }] };
  const result = await callTool('litejira.listTicketRelations', { ticketId: '2333' }, cfg(), okFetch(relations));
  assert.deepStrictEqual(result.structuredContent, relations);
});

test('回應沒有 key 時不附，不拿呼叫端的參照代替', async function () {
  const result = await callTool('litejira.updateField',
    { ticketId: '2333', field: 'title', value: 'x', idempotencyKey: KEY }, cfg(), okFetch({ id: UUID }));
  assert.deepStrictEqual(result.structuredContent, { id: UUID });
});

test('啟動說明講明用 webUrl、直接寫出、不自己組，且維持 1000 字上限', async function () {
  const res = await handleJsonRpcRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, cfg(), null);
  const text = res.result.instructions;
  assert.ok(text.includes('工單網址用回應的 webUrl 原字串，直接寫出不自己組；沒有就先查該單。'));
  assert.ok(text.length <= 1000, String(text.length));
});
