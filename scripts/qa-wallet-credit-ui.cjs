// Uses intercepted fixtures only. Does not submit any live wallet adjustment.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const context=await browser.newContext({viewport:{width:1400,height:1000}}),page=await context.newPage();page.setDefaultTimeout(25000);
  const origin=process.env.QA_ADMIN_URL; if(!origin)throw new Error('QA_ADMIN_URL is required');
  const errors=[],adjustments=[];let used=0;
  page.on('pageerror',e=>errors.push(e.message));
  const wallet={id:'00000000-0000-4000-8000-000000000001',userId:'00000000-0000-4000-8000-000000000002',userName:'QA Seller',userEmail:'qa@example.test',balance:-21342,currency:'INR',plan:'basic',isActive:true};
  await page.route('**/api/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   let data={notifications:[],unreadCount:0,data:[],balance:0};
   if(path.endsWith('/auth/refresh'))data={accessToken:'qa-placeholder'};
   else if(path.endsWith('/auth/me'))data={user:{id:'qa',name:'QA Admin',role:'superadmin',teamRole:'owner',permissions:[],assignedSellerIds:[],isVerified:true,onboardingComplete:true,hasPassword:true}};
   else if(path.endsWith('/adjust')){
    assert.equal(request.headers().authorization,'Bearer qa-placeholder');adjustments.push(request.postDataJSON());
    if(adjustments.length===1)return route.fulfill({status:500,json:{error:'QA temporary failure'}});
    const payload=request.postDataJSON();wallet.balance+=payload.type==='debit'?-payload.amount:payload.amount;data={message:`Wallet ${payload.type}ed`,wallet,transaction:{id:'qa-transaction'}};
   }
   else if(path.endsWith('/wallets'))data={wallets:[wallet],stats:{totalWallets:1,totalBalance:wallet.balance,walletsEmpty:0,walletsWithBalance:0},pagination:{total:1,page:1,limit:20,pages:1}};
   else if(path.endsWith('/recharge-settings'))data={minimumAmount:100,maximumAmount:500000,settings:{minimumAmount:100,maximumAmount:500000}};
   else if(path.endsWith('/credit-billing/accounts'))data={accounts:[{id:'qa-account',userId:wallet.userId,sellerName:'QA Seller',sellerCode:'QA-10001',creditLimit:100000,usedCredit:used,availableCredit:Math.max(0,100000-used),isActive:true}]};
   else if(path.endsWith('/credit-billing/transactions'))data={transactions:[{id:'qa-audit',type:'historical_reconciliation',amount:0,balanceBefore:0,balanceAfter:0,referenceId:'qa-original-wallet-transaction',reason:'Historical audit: original repayment Rs. 21342.00. No new wallet credit or current usage change.',createdAt:new Date().toISOString()}]};
   else if(path.endsWith('/users'))data={users:[],pagination:{total:0,page:1,pages:1}};
   await route.fulfill({status:200,json:data});
  });
  await page.goto(`${origin}/wallet`,{waitUntil:'domcontentloaded'});
  const open=()=>page.locator('td button').filter({has:page.locator('svg.lucide-circle-arrow-up, svg.lucide-arrow-up-circle')}).first().click();await open();
  const modal=page.getByRole('dialog',{name:'Adjust Wallet'});await modal.waitFor();
  await modal.getByRole('spinbutton').fill('21342');await modal.getByPlaceholder('e.g. Promotional credit, Refund for order #123').fill('QA repayment');
  let submit=modal.getByRole('button',{name:/^Credit ₹/});await submit.evaluate(el=>{el.click();el.click();});
  await page.getByText('QA temporary failure',{exact:true}).first().waitFor();assert.equal(adjustments.length,1,'Double click must submit once');
  await submit.click();await modal.waitFor({state:'hidden'});assert.equal(adjustments.length,2);assert.match(adjustments[0].idempotencyKey,/^[a-f0-9-]{36}$/i);assert.equal(adjustments[0].idempotencyKey,adjustments[1].idempotencyKey,'Retry must retain key');
  await open();await modal.getByRole('spinbutton').fill('100');await modal.getByPlaceholder('e.g. Promotional credit, Refund for order #123').fill('QA new operation');await modal.getByRole('button',{name:/^Credit ₹/}).click();await modal.waitFor({state:'hidden'});assert.notEqual(adjustments[2].idempotencyKey,adjustments[0].idempotencyKey,'New operation must get a new key');
  for(const [balance,amount] of [[-21342,2016],[-100000,10000],[0,1]]){
   wallet.balance=balance;await page.reload({waitUntil:'domcontentloaded'});await open();await modal.getByRole('button',{name:'Debit',exact:true}).click();
   await modal.getByRole('spinbutton').fill(String(amount));await modal.getByPlaceholder('e.g. Promotional credit, Refund for order #123').fill('QA assessed weight charge');
   assert.equal(await modal.getByText('Insufficient balance for this debit',{exact:true}).count(),0);await modal.getByText('Admin debits may exceed the assigned credit limit.',{exact:false}).waitFor();
   const debit=modal.getByRole('button',{name:/^Debit ₹/});assert.equal(await debit.isEnabled(),true);await page.screenshot({path:`.qa-admin-debit-${Math.abs(balance)}.png`,fullPage:true});await debit.click();await modal.waitFor({state:'hidden'});assert.equal(wallet.balance,balance-amount);assert.equal(adjustments.at(-1).type,'debit');
  }
  await page.goto(`${origin}/credit-billing`,{waitUntil:'domcontentloaded'});await page.getByText('QA Seller',{exact:true}).waitFor();
  used=101;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.locator('tbody').getByText('₹99,899.00',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Activity',exact:true}).click();await page.getByText('Historical adjustment audit — no new money movement',{exact:true}).waitFor();await page.getByText('Historical audit: original repayment Rs. 21342.00. No new wallet credit or current usage change.',{exact:true}).waitFor();
  await page.screenshot({path:'.qa-wallet-credit-activity.png',fullPage:true});assert.deepEqual(errors,[]);
  await context.close();console.log('PASS admin UI: screenshot scenario negative-wallet debit, beyond-limit/zero-wallet debit enabled with warning, accurate negative balance, double-click/retry keys, credit refresh and historical audit; all financial requests intercepted');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
