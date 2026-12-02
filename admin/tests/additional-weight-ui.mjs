// Actual built UIs with intercepted synthetic API fixtures. No production writes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
const require=createRequire(new URL('../../tmp/orders-ui-qa/package.json',import.meta.url));
const {chromium}=require('playwright');
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
await mkdir('tmp/orders-ui-qa',{recursive:true});
const courier={id:'00000000-0000-4000-8000-000000000001',name:'QA Courier',serviceProvider:'shiprocket',serviceProviderDisplayName:'Shiprocket',businessType:['b2c'],isEnabled:true};
const zones=['Within City','Rest of India'].map((name,i)=>({id:`00000000-0000-4000-8000-00000000000${i+2}`,name,code:i?'ROI':'WITHIN_CITY',isActive:true}));
const plan={id:'00000000-0000-4000-8000-000000000004',name:'Basic',slug:'basic',isActive:true};
const card={id:'00000000-0000-4000-8000-000000000005',courier,plan:'basic',mode:'surface',otherCharges:5,
  weightSlabs:[{minWeight:0,maxWeight:500},{minWeight:500,maxWeight:2000}],
  zoneRates:zones.map(zone=>({zone,slabRates:[{forward:50,rto:30,codCharges:0,codPercent:0},{forward:100,rto:60,codCharges:0,codPercent:0}],additionalWeight:500,additionalRate:20,additionalRtoRate:12}))};
try {
  for(const mobile of [false,true]) {
    const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1600,height:1000}});
    const page=await context.newPage(),errors=[];let saves=0;
    const saved=structuredClone(card);
    const expectedOtherCharges=mobile?5.25:0;
    saved.otherCharges=expectedOtherCharges.toFixed(2); // Real legacy API/PG numeric wire type.
    page.on('pageerror',e=>errors.push(e.message));
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(!url.pathname.startsWith('/api/'))return url.hostname==='127.0.0.1'?route.continue():route.abort();
      let data={data:[],notifications:[],unreadCount:0,pagination:{page:1,limit:50,total:0,totalPages:1}};
      const path=url.pathname;
      if(path.endsWith('/auth/refresh'))data={accessToken:'synthetic-only'};
      else if(path.endsWith('/auth/me'))data={user:{id:'qa',role:url.port==='4180'?'superadmin':'user',teamRole:'owner',name:'QA',isActive:true,isVerified:true,onboardingComplete:true,permissions:[]}};
      else if(path.endsWith('/kyc'))data={kyc:{status:'approved'}};
      else if(path.endsWith('/b2c-pricing/batch')) {
        const body=req.postDataJSON();saves++;
        assert.equal(typeof body.otherCharges,'number','Editing a saved card must send numeric Other Charges without retyping it');
        assert.equal(body.otherCharges,expectedOtherCharges);
        saved.otherCharges=body.otherCharges.toFixed(2);
        saved.weightSlabs=body.weightSlabs;saved.zoneRates=body.planRates.basic.map(z=>({...z,zone:zones.find(v=>v.id===z.zone)}));
        data={message:'Saved',saved:1};
      }
      else if(path.includes('/b2c-pricing/courier/'))data={pricing:[saved]};
      else if(path.endsWith('/b2c-pricing'))data={pricing:[saved],pagination:{page:1,limit:50,total:1,totalPages:1}};
      else if(path.endsWith('/b2c-zones'))data={zones,pagination:{page:1,limit:50,total:2,totalPages:1}};
      else if(path.endsWith('/couriers'))data={couriers:[courier],stats:{total:1,enabled:1},pagination:{page:1,limit:50,total:1,totalPages:1}};
      else if(path.endsWith('/plans'))data={plans:[plan]};
      else if(path.endsWith('/service-providers'))data={providers:[{id:'qa',serviceProvider:'shiprocket',displayName:'Shiprocket'}]};
      else if(path.endsWith('/rates/rate-card'))data={plan:'basic',pricing:[saved]};
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    });
    await page.goto('http://127.0.0.1:4180/pricing/b2c');
    await page.getByRole('tab',{name:'Pricing',exact:true}).click();
    if(mobile)await page.getByRole('button',{name:'View zone rates (2)'}).click();
    else await page.locator('.ant-table-row-expand-icon').first().click();
    await page.getByText(mobile?'Additional: every 500 g after 2 kg':'Additional Weight',{exact:!mobile}).first().waitFor();
    await page.locator('button:has(svg.lucide-pencil):visible').first().click();
    const modal=page.getByRole('dialog');await modal.getByLabel('Additional weight Within City',{exact:true}).waitFor();
    assert.equal(Number(await modal.getByLabel('Other Charges',{exact:true}).inputValue()),expectedOtherCharges);
    await modal.getByLabel('Additional weight Within City',{exact:true}).fill('250');
    await modal.getByLabel('Additional Fwd rate Within City',{exact:true}).fill('7.25');
    await modal.getByLabel('Additional RTO rate Within City',{exact:true}).fill('3.15');
    await modal.getByRole('button',{name:'Save Changes',exact:true}).click();
    await modal.waitFor({state:'hidden'});assert.equal(saves,1);
    assert.equal(saved.zoneRates[0].additionalWeight,250);assert.equal(saved.zoneRates[0].additionalRate,7.25);assert.equal(saved.zoneRates[0].additionalRtoRate,3.15);
    assert.equal(saved.zoneRates[1].additionalRate,20,'Editing one zone must not alter another');
    await page.locator('button:has(svg.lucide-pencil):visible').first().click();
    await modal.getByLabel('Additional weight Within City',{exact:true}).waitFor();
    assert.equal(await modal.getByLabel('Additional weight Within City',{exact:true}).inputValue(),'250');
    assert.equal(await modal.getByLabel('Additional Fwd rate Within City',{exact:true}).inputValue(),'7.25');
    assert.equal(Number(await modal.getByLabel('Other Charges',{exact:true}).inputValue()),expectedOtherCharges);
    // Incomplete terms must not reach the API.
    await modal.getByLabel('Additional RTO rate Within City',{exact:true}).fill('');
    await modal.getByRole('button',{name:'Save Changes',exact:true}).click();
    await page.getByText(/enter additional weight and both Forward/).waitFor();assert.equal(saves,1);
    await modal.getByLabel('Additional RTO rate Within City',{exact:true}).fill('3.15');
    await page.screenshot({path:`tmp/orders-ui-qa/additional-weight-admin-${mobile?'mobile':'desktop'}.png`,fullPage:true});
    await modal.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.goto('http://127.0.0.1:4179/tools/rate-card');
    await page.getByText(/Additional Weight/).first().waitFor();
    await page.getByText(/7.25/).first().waitFor();
    assert.ok((await page.locator('body').innerText()).includes('250 g'));
    assert.deepEqual(errors,[]);
    await page.screenshot({path:`tmp/orders-ui-qa/additional-weight-seller-${mobile?'mobile':'desktop'}.png`,fullPage:true});
    console.log(`PASS: ${mobile?'mobile':'desktop'} saved decimal-string Other Charges ${expectedOtherCharges} edited without retyping, numeric save/reopen with original amount; admin zone isolation/validation, seller additional terms and no runtime errors`);
    await context.close();
  }
} finally {await browser.close();}
