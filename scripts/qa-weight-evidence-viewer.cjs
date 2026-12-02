// Supply explicit QA_ADMIN_URL and QA_CLIENT_URL targets.
// Frontend checks use intercepted API fixtures.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const panel of ['admin', 'seller']) {
      const origin = panel === 'admin' ? process.env.QA_ADMIN_URL : process.env.QA_CLIENT_URL;
      if (!origin) throw new Error('QA_ADMIN_URL and QA_CLIENT_URL are required');
      const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      const errors = [], imageRequests = [], writes = [];
      page.on('pageerror', error => errors.push(error.message));
      const row = { id: '00000000-0000-4000-8000-000000000001', awb: 'QA123456', orderNumber: 'QA-ORDER', productId: 'QA-ORDER', productName: 'QA Product', status: 'request_raised', orderCount: 1, currentWeight: '0.5', evidenceKeys: ['qa-good', 'qa-retry', 'qa-missing', 'qa-denied', 'qa-invalid', 'qa-expired'], metadata: {}, createdAt: new Date().toISOString() };
      let retryReady = false;
      await page.route('**/api/**', async route => {
        const request = route.request(), url = new URL(request.url()), path = url.pathname;
        if (request.method() !== 'GET' && !path.includes('/auth/')) writes.push(path);
        if (path.endsWith('/weight-management/evidence')) {
          assert.equal(request.headers().authorization, 'Bearer qa-placeholder', 'Evidence must use authenticated API adapter');
          imageRequests.push(url.searchParams.get('key'));
          switch (url.searchParams.get('key')) {
            case 'qa-retry': if (!retryReady) return route.fulfill({ status: 500, json: { error: 'Temporary storage outage' } }); break;
            case 'qa-missing': return route.fulfill({ status: 404, json: { error: 'Evidence not found' } });
            case 'qa-denied': return route.fulfill({ status: 403, json: { error: 'Insufficient permissions' } });
            case 'qa-invalid': return route.fulfill({ status: 200, json: { error: 'Not an image' } });
            case 'qa-expired': return route.fulfill({ status: 401, json: { error: 'Authentication required' } });
          }
          return route.fulfill({ status: 200, contentType: 'image/png', body: png });
        }
        let data = { notifications: [], unreadCount: 0, balance: 100, wallet: { balance: '100' }, data: [] };
        if (path.endsWith('/auth/refresh')) data = { accessToken: 'qa-placeholder' };
        else if (path.endsWith('/auth/me')) data = { user: { id: 'qa', name: 'QA', role: panel === 'admin' ? 'superadmin' : 'user', teamRole: 'owner', permissions: [], assignedSellerIds: [], isVerified: true, onboardingComplete: true, hasPassword: true } };
        else if (path.endsWith('/freezes')) data = { freezes: [row], channels: [], pagination: { total: 1, page: 1, pages: 1 } };
        else if (path.endsWith('/discrepancies')) data = { discrepancies: [{ ...row, status: 'new', appliedWeight: '0.3', courierChargedWeight: '0.5', excessCharge: '20' }], pagination: { total: 1, page: 1, pages: 1 } };
        await route.fulfill({ status: 200, json: data });
      });
      for (const section of ['weight-freezes', 'weight-discrepancies']) {
        console.log(`Checking ${panel} ${section}`);
        await page.goto(`${origin}/${section}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.getByRole('button', { name: 'Evidence', exact: true }).first().click();
        await page.locator('.we-dialog').waitFor();
        assert.equal(await page.locator('.we-history').evaluate(el => el.open), true, 'Existing evidence should be visible immediately');
        await page.getByRole('button', { name: 'View Earlier evidence 1', exact: true }).waitFor();
        await page.getByRole('button', { name: 'View Earlier evidence 1', exact: true }).click();
        const preview = page.getByRole('region', { name: 'Enlarged evidence image' });
        await preview.waitFor();
        await page.waitForFunction(() => { const img = document.querySelector('.we-expanded-image img'); return img?.complete && img.naturalWidth > 0; });
        assert.equal(context.pages().length, 1, 'Preview must not open an unauthenticated tab');
        assert.equal(await page.locator('.we-dialog a[href*="/weight-management/evidence"]').count(), 0);
        await page.keyboard.press('Escape');
        await preview.waitFor({ state: 'detached' });
        assert.equal(await page.locator('.we-dialog').count(), 1, 'Escape returns to evidence, not the table');
        await page.getByRole('button', { name: 'View Earlier evidence 1', exact: true }).click();
        await page.getByRole('button', { name: 'Back to evidence', exact: true }).click();
        await page.getByText('This evidence image is no longer available.', { exact: true }).waitFor();
        await page.getByText('You do not have permission to view this evidence.', { exact: true }).waitFor();
        await page.getByText('Your session has expired. Sign in again to view this evidence.', { exact: true }).waitFor();
        assert.ok(await page.getByText('Image could not be loaded. Please retry.', { exact: true }).count() >= 1);
        if (section === 'weight-freezes') {
          retryReady = true;
          await page.getByRole('button', { name: 'Retry Earlier evidence 2', exact: true }).click();
          await page.getByRole('button', { name: 'View Earlier evidence 2', exact: true }).waitFor();
          await page.setViewportSize({ width: 390, height: 844 });
          await page.getByRole('button', { name: 'View Earlier evidence 1', exact: true }).click();
          await preview.waitFor();
          assert.ok(await preview.locator('img').evaluate(el => el.getBoundingClientRect().right <= innerWidth));
          await page.screenshot({ path: `.qa-evidence-viewer-${panel}-mobile.png`, fullPage: true });
          await page.getByRole('button', { name: 'Close image preview', exact: true }).click();
          await page.setViewportSize({ width: 1400, height: 1000 });
        }
        await page.getByRole('button', { name: 'Close evidence', exact: true }).click();
        await page.locator('.we-dialog').waitFor({ state: 'detached' });
      }
      if (panel === 'admin') {
        await page.goto(`${origin}/weight-freezes`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.getByRole('button', { name: 'View Claim', exact: true }).click();
        await page.getByRole('button', { name: 'View Evidence', exact: true }).click();
        await page.getByRole('button', { name: 'View Earlier evidence 1', exact: true }).click();
        await page.keyboard.press('Escape');
        await page.locator('.we-dialog').waitFor();
        await page.getByRole('button', { name: 'Close evidence', exact: true }).click();
        await page.getByRole('dialog').filter({ hasText: 'Review Weight Freeze Claim' }).waitFor();
      }
      assert.ok(imageRequests.length >= 10); assert.deepEqual(writes, []); assert.deepEqual(errors, []);
      await context.close();
      console.log(`PASS ${panel}: authenticated images, inline enlargement, Escape/back/cross, mobile, retry, 403/404/invalid payload messages; no evidence or wallet writes`);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
