import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
test('narrow dashboard columns and mobile keep quantities and actions within rows',async(t)=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1200,height:1000}});await page.goto('about:blank');await page.addStyleTag({content:'ha-card { display:block; }'});await page.addScriptTag({path:'custom_components/freezer_inventory/frontend/freezer-inventory-card.js'});
 const result=await page.evaluate(async()=>{
  const failures=[];let checked=0;const card=document.createElement('freezer-inventory-card');card._initStarted=true;card._loaded=true;card._categories=[];card._products=[];card.hass={user:{is_admin:true}};
  card.style.display='block';card._items=[{id:'one',product_name:'Un produit avec un nom long pour vérifier le mobile',year:2026,month:12,day:31,pieces:12,weight:1234,note:'Une note longue qui doit revenir à la ligne',storage_months:6}];document.body.append(card);
  for(const width of [280,340,390,800])for(const language of ['fr','en','cs','de','de_at'])for(const touch_mode of [false,true])for(const group_by of ['items','products']){
   card.style.width=width+'px';card.setConfig({display_mode:'list',group_by,language,touch_mode});await card.updateComplete;
   const view=card.shadowRoot.querySelector('fi-list-view');await view.updateComplete;view._expanded=new Set(view._productGroups.map(g=>g.key));await view.updateComplete;
   const row=view.shadowRoot.querySelector('.item-row:not(.group-row)');
   const actions=row.querySelector('.item-actions').getBoundingClientRect();const badge=row.querySelector('.age-badge').getBoundingClientRect();const box=row.getBoundingClientRect();
   const sameLine=Math.abs(actions.y+actions.height/2-badge.y-badge.height/2)<3;
   if(row.scrollWidth>row.clientWidth+1||actions.right>box.right+1||sameLine&&badge.right>actions.left+1)failures.push({width,language,touch_mode,group_by,scroll:row.scrollWidth,client:row.clientWidth});
   checked++;
  }
  card.remove();return {checked,failures};
 });
 assert.deepEqual(result.failures,[]);console.log('Verified '+result.checked+' narrow-column/language/grouping combinations');
});
