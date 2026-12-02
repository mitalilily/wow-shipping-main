import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(new URL('../src/lib/ordersView.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { readOrdersView, writeOrderFilters, withOrdersReturnTo, ordersReturnTo, EMPTY_ORDER_FILTERS } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
test('URL restores page, limit, every filter and sorting after refresh', () => {
  const query = 'page=3&limit=50&status=confirmed&payment=cod&courier=QA+Courier&search=Buyer&date=custom&from=2026-11-01&to=2026-11-28&sortField=orderAmount&sortOrder=asc';
  const view = readOrdersView(query);
  assert.equal(view.page, 3); assert.equal(view.pageSize, 50); assert.equal(view.sortOrder, 'asc');
  assert.deepEqual(view.filters, { search: 'Buyer', status: 'confirmed', payment: 'cod', courier: 'QA Courier', datePreset: 'custom', dateFrom: '2026-11-01', dateTo: '2026-11-28' });
  assert.deepEqual(readOrdersView(new URLSearchParams(query).toString()), view);
});
test('filter change resets page but retains limit and sorting; clear removes filters', () => {
  const params = new URLSearchParams('page=3&limit=50&sortField=orderAmount&sortOrder=asc&courier=Old');
  const next = writeOrderFilters(params, { ...EMPTY_ORDER_FILTERS, status: 'confirmed', courier: 'New' });
  assert.equal(readOrdersView(next.toString()).page, 1); assert.equal(next.get('limit'), '50'); assert.equal(next.get('sortOrder'), 'asc');
  assert.equal(next.get('courier'), 'New');
  assert.equal(writeOrderFilters(next, EMPTY_ORDER_FILTERS).has('status'), false);
});
test('edit, ship, detail and bulk return destinations preserve exact list context safely', () => {
  const original = '/orders/b2c?page=3&status=confirmed&courier=QA';
  for (const target of ['/orders/create?draft=QA', '/orders/create?draft=QA&step=3', '/orders/QA', '/orders/ship-drafts']) {
    assert.equal(new URL(withOrdersReturnTo(target, original), 'https://qa.test').searchParams.get('returnTo'), original);
  }
  for (const invalid of ['https://evil.test', '//evil.test', '/orders/create', '/orders/../admin', '/orders#bad']) assert.equal(ordersReturnTo(invalid), '/orders');
});
test('invalid pagination and sorting normalize to safe defaults', () => {
  for (const page of ['0', '-1', 'Infinity', '1.5', 'NaN', '999999999999999999']) assert.equal(readOrdersView('page=' + page).page, 1);
  assert.equal(readOrdersView('limit=999&sortField=invalid&sortOrder=invalid').pageSize, 20);
  assert.equal(readOrdersView('sortField=invalid&sortOrder=invalid').sortField, undefined);
});
