import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
test('product groups follow freezing-date and expiry sort modes',async(t)=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto('about:blank');await page.addScriptTag({path:'custom_components/freezer_inventory/frontend/freezer-inventory-card.js'});
 const result=await page.evaluate(async()=>{
  const view=document.createElement('fi-list-view');view.localize=k=>k;view.defaultGrouped=true;
  const base={year:2026,day:1,pieces:1};
  view.items=[{...base,id:'a',product_name:'Alpha',month:5,storage_months:1},{...base,id:'z1',product_name:'Zulu',month:1,storage_months:12},{...base,id:'z2',product_name:'Zulu',month:12,storage_months:12},{...base,id:'b',product_name:'Beta',month:6,storage_months:2}];
  document.body.append(view);await view.updateComplete;
  const order=()=>view._productGroups.map(g=>g.name);
  view.sort='oldest_first';const oldest=order();view.sort='newest_first';const newest=order();view.sort='expiry_first';const expiry=order();
  view._search='Zulu';const filtered=order();return {oldest,newest,expiry,filtered};
 });
 assert.deepEqual(result.oldest,['Zulu','Alpha','Beta']);
 assert.deepEqual(result.newest,['Zulu','Beta','Alpha']);
 assert.deepEqual(result.expiry,['Alpha','Beta','Zulu']);
 assert.deepEqual(result.filtered,['Zulu']);
});
