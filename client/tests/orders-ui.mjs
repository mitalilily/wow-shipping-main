// Headless browser against the actual production build. ALL APIs are synthetic
// fixtures, intercepted before network; no seller/customer credentials or writes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
const require = createRequire(new URL('../../tmp/orders-ui-qa/package.json', import.meta.url));
const { chromium } = require('playwright');
const output = fileURLToPath(new URL('../../tmp/orders-ui-qa/', import.meta.url));
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 1050 }, acceptDownloads: true });
const page = await context.newPage();
const errors = []; page.on('pageerror', err => errors.push(err.message));
const fixtureCreatedAt=new Date(Date.now()-86400000).toISOString();
const orders = Array.from({ length: 65 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  orderId: `QA-ORDER-${String(index + 1).padStart(3, '0')}`, userId: 'qa-seller', status: 'ready_to_ship', orderType: 'B2C',
  sellerConfirmed: false, labelGenerated: false, labelDownloaded: false, paymentType: 'cod', awb: null,
  deliveryAddress: { contactName: 'QA Buyer', phone: index === 1 ? '' : '9999999998', addressLine1: 'QA address', city: 'Delhi', state: 'Delhi', pincode: '110001', country: 'India' },
  products: [{ name: 'QA Product', quantity: 1, unitPrice: 899, sku: 'QA-SKU' }], orderAmount: 899, codAmount: 850, weight: 240,
  chargeableWeight: 0.24, length: 10, breadth: 10, height: 10, rate: null, createdAt: fixtureCreatedAt, updatedAt: fixtureCreatedAt,
  orderDate: '2026-11-27', metadata: { financialSnapshot: { total: 899, cod: 850, paid: 49 } }, pickupAddressId: 'qa-pickup',
}));
const user = { id: 'qa-seller', role: 'user', teamRole: 'owner', name: 'QA Seller', sellerCode: 'QA-ONLY', isVerified: true, onboardingComplete: true, permissions: [] };
let confirmations = 0;
const receipts = new Map();
let downloadAckFails = 0, failNextLabel = false;
const apiQueries = [], reportRequests = [];
const day = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(value));
await context.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (!url.pathname.startsWith('/api/')) {
    if (url.origin === 'http://127.0.0.1:4179') return route.continue();
    return route.abort();
  }
  const path = url.pathname.slice(4), method = request.method();
  let result = {};
  if (path === '/auth/refresh') result = { accessToken: 'qa-fixture-only' };
  else if (path === '/auth/me') result = { user };
  else if (path === '/kyc') result = { kyc: { status: 'approved' } };
  else if (path === '/orders' && method === 'GET') {
    apiQueries.push(url.searchParams);
    const status = url.searchParams.get('status'), courier = url.searchParams.get('courier');
    const search = url.searchParams.get('search');
    const from = url.searchParams.get('dateFrom'), to = url.searchParams.get('dateTo');
    const base=orders.filter(o=>(!courier||o.courierName===courier)&&(!search||o.orderId.includes(search)));
    const matching=(o,s)=>{
      const dated=from&&to;
      const member=!s || (s==='confirmed'?o.sellerConfirmed&&!o.awb:s==='pending_label'?o.labelDownloadStatus==='pending':s==='ready_to_ship'?!o.sellerConfirmed&&!o.awb:s==='booked'&&dated?!!o.awb:dated?!!o.eventDates?.[s]:o.status===s);
      const at=['booked','pending_label'].includes(s)?o.awbAssignedAt:s==='confirmed'?o.confirmedAt:!s||s==='ready_to_ship'?o.createdAt:o.eventDates?.[s];
      return member&&(!dated||(at&&day(at)>=from&&day(at)<=to));
    };
    const filtered=base.filter(o=>matching(o,status));
    const current = Number(url.searchParams.get('page') || 1), limit = Number(url.searchParams.get('limit') || 20);
    result = { orders: filtered.slice((current - 1) * limit, current * limit), pagination: { page: current, limit, total: filtered.length, totalPages: Math.ceil(filtered.length / limit) },
      stats: { ...Object.fromEntries(['created','processing','pickup_initiated','shipped','out_for_delivery','ndr','rto_initiated','rto_in_transit','rto_delivered','cancelled','lost'].map(key => [key, 0])),
        ...Object.fromEntries(['','ready_to_ship','confirmed','pending_label','booked','pickup_initiated','in_transit','out_for_delivery','delivered','ndr','rto','cancelled'].map(s=>[s||'total',base.filter(o=>matching(o,s)).length])),
        selectedTotal:filtered.length,selectedInTransit:filtered.filter(o=>['in_transit','out_for_delivery'].includes(o.status)).length,selectedDelivered:filtered.filter(o=>o.status==='delivered').length,selectedRto:0,
        orderValue: filtered.reduce((s,o)=>s+o.orderAmount,0), shippingSpend: 0 },
      courierOptions: ['QA Target', 'QA Other'] };
  } else if (/^\/orders\/[^/]+\/confirm$/.test(path)) {
    const order = orders.find(o => o.id === path.split('/')[2]); order.sellerConfirmed = true; order.confirmedAt=new Date().toISOString(); confirmations++; result = { success: true, order };
  } else if (/^\/orders\/[^/]+\/unconfirm$/.test(path)) {
    const order=orders.find(o=>o.id===path.split('/')[2]);order.sellerConfirmed=false;result={success:true,order};
  } else if (/^\/orders\/[^/]+\/label$/.test(path)) {
    if (failNextLabel) { failNextLabel = false; return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'QA label unavailable' }) }); }
    const order = orders.find(o => o.id === path.split('/')[2]); order.labelGenerated = true;
    const receipt = randomUUID(); receipts.set(receipt, [order.id]);
    return route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'X-Label-Download-Receipt': receipt }, body: '%PDF-1.4\nQA fixture' });
  } else if (path === '/orders/labels') {
    const ids = request.postDataJSON().orderIds;
    const included = orders.filter(o => ids.includes(o.id) && o.awb && o.awb !== 'QA-AWB-2');
    const skipped = orders.filter(o => ids.includes(o.id) && !included.includes(o)).map(o => o.orderId);
    const receipt = randomUUID(); receipts.set(receipt, included.map(o => o.id));
    return route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'X-Label-Download-Receipt': receipt, 'X-Label-Count': String(included.length), 'X-Skipped-Orders': skipped.join(',') }, body: '%PDF-1.4\nQA fixture' });
  } else if (/^\/orders\/label-downloads\/[^/]+\/ack$/.test(path)) {
    if (downloadAckFails > 0) { downloadAckFails--; return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'QA status unavailable' }) }); }
    for (const id of receipts.get(path.split('/')[3]) ?? []) {
      const o = orders.find(o => o.id === id); o.labelDownloaded = true; o.labelDownloadStatus = 'downloaded';
    }
    result = { success: true, recorded: true };
  } else if (path === '/reports/generate') {
    reportRequests.push(request.postDataJSON());
    return route.fulfill({ status: 200, contentType: 'text/csv', body: 'Order\nQA fixture\n' });
  } else if (/^\/orders\/[^/]+$/.test(path) && !['/orders/draft-rates', '/orders/draft-priority-selection', '/orders/ship-drafts'].includes(path)) {
    result = { order: orders.find(o => o.id === path.split('/')[2]) };
  } else if (path.startsWith('/orders/draft/') && method === 'PATCH') {
    const order = orders.find(o => o.id === path.split('/')[3]); const data = request.postDataJSON();
    order.products = data.products; result = { order };
  } else if (path === '/orders/draft-rates') {
    result = { results: (request.postDataJSON().orderIds ?? []).map(orderId => ({ orderId, couriers: [], error: 'QA fixture — booking not performed', pickupSource: 'order' })) };
  } else if (path.includes('pickup-address')) result = { addresses: [], pickupAddresses: [] };
  else if (path.includes('integration')) result = { integrations: [] };
  else if (path.includes('notifications')) result = { notifications: [], unreadCount: 0, pagination: { total: 0 } };
  else if (path.includes('wallet')) result = { balance: 10000, wallet: { balance: 10000 }, creditLimit: 0, availableCredit: 0 };
  else result = { data: [], couriers: [], addresses: [], integrations: [], notifications: [], packages: [], products: [] };
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
});
try {
  const start = 'http://127.0.0.1:4179/orders/b2c?page=3&sortField=orderAmount&sortOrder=asc';
  await page.goto(start);
  await page.getByRole('link', { name: 'QA-ORDER-041', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('page'), '3');
  assert.equal(await page.getByRole('columnheader', { name: 'Buyer Phone' }).count(), 1);
  assert.equal(await page.getByRole('columnheader', { name: 'Label', exact: true }).count(), 1);
  await page.waitForFunction(() => {
    const row = document.querySelector('.ant-table-tbody tr[data-row-key]');
    if (!row || row.children.length !== 11) return false;
    const amount = row.children[9].getBoundingClientRect(), actions = row.children[10].getBoundingClientRect();
    return amount.right <= actions.left + 1;
  });
  await page.reload(); await page.getByRole('link', { name: 'QA-ORDER-041', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('page'), '3');
  await page.getByRole('link', { name: 'QA-ORDER-041', exact: true }).click();
  assert.equal(new URL(page.url()).searchParams.get('returnTo'), new URL(start).pathname + new URL(start).search);
  await page.getByRole('button', { name: /^Save as Draft/ }).first().click();
  await page.waitForURL('**/orders/b2c?*');
  assert.equal(new URL(page.url()).searchParams.get('page'), '3');
  await page.getByRole('button', { name: 'Confirm', exact: true }).first().click();
  await page.waitForFunction(() => document.body.innerText.includes('Order confirmed'));
  assert.equal(new URL(page.url()).searchParams.get('page'), '3'); assert.equal(confirmations, 1);
  await page.getByRole('button', { name: /^Confirmed/ }).click();
  await page.getByRole('link', { name: 'QA-ORDER-041', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('status'), 'confirmed');
  assert.notEqual(new URL(page.url()).searchParams.get('page'), '3');
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'QA-ORDER-041', exact: true }) });
  assert.equal(await row.getByRole('button', { name: 'Ship', exact: true }).count(), 1);
  await row.getByRole('checkbox').check();
  await page.getByRole('button', { name: /Book.*Ship/ }).click();
  await page.getByRole('button', { name: 'Back to drafts' }).waitFor();
  await page.getByRole('button', { name: 'Back to drafts' }).click();
  assert.equal(new URL(page.url()).searchParams.get('status'), 'confirmed');
  await page.waitForFunction(() => !document.querySelector('.ant-spin-spinning'));
  await page.screenshot({ path: output + '/confirmed-desktop.png', fullPage: true });
  const undoStyle = await page.getByRole('button',{name:'Undo Confirm',exact:true}).evaluate(button => {
    const css = getComputedStyle(button);
    return { background: css.backgroundColor, color: css.color, border: css.borderColor };
  });
  assert.equal(undoStyle.background, 'rgb(254, 243, 199)');
  assert.equal(undoStyle.color, 'rgb(120, 53, 15)');
  assert.equal(undoStyle.border, 'rgb(252, 211, 77)');
  await page.getByRole('button',{name:'Undo Confirm',exact:true}).click();
  await page.getByText('Confirmation undone',{exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('.ant-table-tbody tr[data-row-key]'));
  await page.getByRole('button',{name:/^New\s*\d/}).click();
  await page.goto('http://127.0.0.1:4179/orders/b2c?status=ready_to_ship&search=QA-ORDER-041');
  await page.getByRole('link',{name:'QA-ORDER-041',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Confirm',exact:true}).count(),1);
  assert.equal(orders.find(o=>o.orderId==='QA-ORDER-041').sellerConfirmed,false);
  // Three courier-matched booked orders among 15, across a real paginated UI.
  orders.splice(0, orders.length, ...orders.slice(0, 15).map((o, i) => ({ ...o, sellerConfirmed: false, labelGenerated: true, labelDownloaded: false, labelDownloadStatus: i === 3 ? null : 'pending', awbAssignedAt: new Date().toISOString(), status: 'booked', awb: 'QA-AWB-' + i, courierName: i < 3 ? 'QA Target' : 'QA Other' })));
  await page.goto('http://127.0.0.1:4179/orders/b2c?courier=QA+Target&date=yesterday');
  await page.locator('span:visible').filter({ hasText: /^3 orders$/ }).waitFor();
  await page.getByText('1–3 of 3', { exact: true }).waitFor();
  assert.equal(await page.getByRole('row').count(), 4);
  await page.getByRole('row').nth(1).getByText('Pending label', { exact: true }).waitFor();
  await page.getByRole('row').nth(1).getByRole('button', { name: 'Download documents' }).click();
  const download = page.waitForEvent('download');
  await page.getByText('Shipping Label', { exact: true }).click(); await download;
  await page.getByRole('row').nth(1).getByText('Downloaded', { exact: true }).waitFor();
  await page.reload(); await page.getByRole('row').nth(1).getByText('Downloaded', { exact: true }).waitFor();
  failNextLabel = true;
  await page.getByRole('row').nth(2).getByRole('button', { name: 'Download documents' }).click();
  await page.getByText('Shipping Label', { exact: true }).click();
  await page.getByText('QA label unavailable', { exact: true }).waitFor();
  assert.equal(orders[1].labelDownloaded, false);
  downloadAckFails = 2;
  await page.getByRole('row').nth(2).getByRole('button', { name: 'Download documents' }).click();
  const unrecordedDownload = page.waitForEvent('download');
  await page.getByText('Shipping Label', { exact: true }).click(); await unrecordedDownload;
  await page.getByText('Label downloaded, but its status could not be saved', { exact: true }).waitFor();
  await page.getByRole('row').nth(2).getByText('Pending label', { exact: true }).waitFor();
  await page.getByRole('row').nth(0).getByRole('checkbox').check();
  const bulkDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download Labels/ }).click(); await bulkDownload;
  await page.getByRole('row').nth(2).getByText('Downloaded', { exact: true }).waitFor();
  await page.getByRole('row').nth(3).getByText('Pending label', { exact: true }).waitFor();
  await page.goto('http://127.0.0.1:4179/orders/b2c?courier=QA+Target&status=pending_label&date=today');
  await page.getByRole('link', { name: 'QA-ORDER-003', exact: true }).waitFor();
  assert.equal(await page.getByRole('row').count(), 2);
  assert.equal(orders[2].status, 'booked');
  await page.goto('http://127.0.0.1:4179/orders/b2c?search=QA-ORDER-004');
  await page.getByRole('link', { name: 'QA-ORDER-004', exact: true }).waitFor();
  assert.equal(await page.getByRole('row').nth(1).getByText('Pending label', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('row').nth(1).getByText('Downloaded', { exact: true }).count(), 0);
  await page.goto('http://127.0.0.1:4179/orders/b2c?courier=QA+Target&status=pending_label&date=today');
  await page.getByRole('link', { name: 'QA-ORDER-003', exact: true }).waitFor();
  assert.equal(await page.getByRole('row').count(), 2);
  assert.ok(apiQueries.some(q => q.get('status') === 'pending_label' && q.get('datePreset') === 'today' && q.get('dateFrom') === day(new Date())));
  const csv = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download CSV', exact: true }).click(); await csv;
  assert.equal(reportRequests.at(-1).filters.dateField, 'awbAssignedAt');
  assert.equal(reportRequests.at(-1).filters.labelDownload, 'pending');
  assert.equal(reportRequests.at(-1).from, day(new Date()));
  await page.goto('http://127.0.0.1:4179/orders/b2c?courier=QA+Target&date=today');
  await page.getByText('No matching orders', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button',{name:/^Booked\s*3$/}).count(),1);
  assert.equal(await page.getByRole('button',{name:/^Pending label\s*1$/}).count(),1);
  orders[0].status='pickup_initiated'; orders[0].eventDates={pickup_initiated:new Date().toISOString()};
  await page.getByRole('button',{name:/^Booked\s*3$/}).click();
  await page.getByRole('link',{name:'QA-ORDER-001',exact:true}).waitFor();
  assert.equal(await page.getByRole('row').count(),4);
  const bookingCsv=page.waitForEvent('download');await page.getByRole('button',{name:'Download CSV',exact:true}).click();await bookingCsv;
  assert.equal(reportRequests.at(-1).filters.orderViewStatus,'booked');
  assert.equal(reportRequests.at(-1).from,day(new Date()));
  await page.goto('http://127.0.0.1:4179/orders/b2c?courier=QA+Target&date=yesterday');
  await page.getByRole('row').nth(2).getByText('Downloaded', { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const row = document.querySelector('.ant-table-tbody tr[data-row-key]');
    if (!row || row.children.length !== 11) return false;
    return row.children[9].getBoundingClientRect().right <= row.children[10].getBoundingClientRect().left + 1;
  });
  await page.screenshot({ path: output + '/filtered-label-desktop.png', fullPage: true });
  orders[0].courierException = { label:'SHIPMENT SHORTAGE',statusText:'UNTRACEABLE',activity:'SHIPMENT SHORTAGE',location:'JAIPUR HUB',at:new Date().toISOString() };
  await page.reload();
  await page.getByText('SHIPMENT SHORTAGE',{exact:true}).waitFor();
  const exceptionRow = page.getByRole('row').filter({has:page.getByText('SHIPMENT SHORTAGE',{exact:true})});
  assert.ok(!(await exceptionRow.innerText()).includes('RTO Initiated'));
  await page.screenshot({path:output+'/courier-exception.png',fullPage:true});
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText('9999999998', { exact: true }).first().waitFor();
  await page.getByText('Downloaded', { exact: true }).first().waitFor();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'Mobile page must not overflow horizontally');
  await page.screenshot({ path: output + '/filtered-mobile.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log('PASS: real production UI, page 3 navigation, Confirm/Undo Confirm return to New, 3-of-15 counts, historical blank tags, status-date tab counts even when All empty, progressed Booked/date/CSV, acknowledged single/bulk downloads, failed PDF/ack/skipped exclusions, desktop/mobile and zero runtime errors');
} catch (error) {
  console.error('QA URL:', page.url());
  console.error('QA fixture UI:', (await page.locator('body').innerText()).slice(-6500));
  await page.screenshot({ path: output + '/failure.png', fullPage: true });
  throw error;
} finally { await browser.close(); }
