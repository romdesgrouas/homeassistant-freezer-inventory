import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';

test('live freezer/mode changes, fallback duration, filters and language stay coherent',async(t)=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto('about:blank');await page.addScriptTag({path:'custom_components/freezer_inventory/frontend/freezer-inventory-card.js'});
 const result=await page.evaluate(async()=>{
  const c=document.createElement('freezer-inventory-card');c._initStarted=true;c._loaded=true;c._integration={old_months:6};
  const item={id:'a',product_name:'Même nom',category_id:'a',year:2026,month:12,day:1,pieces:2,weight:1234};
  const stats={current:{item_count:1,total_weight:1234,total_pieces:2,avg_age_months:1,oldest_item:null,categories:[]},monthly:[]};
  const requests=[];c.hass={locale:{language:'fr-FR'},user:{is_admin:true},callWS:async data=>{requests.push(data);return data.type.endsWith('get_items')?{items:[{...item,id:data.freezer_id}]}:stats;}};
  c._categories=[{id:'a',name:'A',enabled:true,max_months:3},{id:'b',name:'B',enabled:false,max_months:2}];
  c._products=[];c._items=[item,{...item,id:'b',category_id:'b',storage_months:1},{...item,id:'c',category_id:null,product_name:'Libre',day:null}];
  c._config={display_mode:'list',group_by:'products',old_months:9};document.body.append(c);await c.updateComplete;
  let v=c.shadowRoot.querySelector('fi-list-view');await v.updateComplete;
  const checks={language:v.language==='fr',title:c._friendlyName()==='Congélateur',groups:v._productGroups.length===3,disabledCategory:v._filterChips.some(chip=>chip.id==='b'),durations:[v._expiry(item).getMonth(),v._expiry(c._items[1]).getMonth(),v._expiry(c._items[2]).getMonth()],quantity:c.shadowRoot.querySelector('.tile-count').textContent.includes('6 pièces')};
  v._filter='a';await v.updateComplete;v.items=[c._items[1]];await v.updateComplete;checks.resetFilter=v._filter===null&&v._visibleItems.length===1;
  let leaked=0;document.addEventListener('keydown',()=>leaked++);v.shadowRoot.querySelector('input').dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true,composed:true}));checks.keyboard=leaked===0;
  c.setConfig({display_mode:'list',freezer_id:'second'});await new Promise(r=>setTimeout(r,0));await c.updateComplete;checks.freezer=c._items[0]?.id==='second';
  c.setConfig({display_mode:'stats',freezer_id:'second'});await new Promise(r=>setTimeout(r,0));await c.updateComplete;checks.stats=!!c.shadowRoot.querySelector('fi-stats-view')&&c._stats===stats;
  const before=requests.length;await c._handleUpdate({type:'items',freezer_id:'other',items:[]});checks.unrelated=requests.length===before;
  c.setConfig({display_mode:'list',freezer_id:'second',auto_close:0.02});await c.updateComplete;c._openDialog('picker');c._backToList();checks.close=!c._dialogOpen&&!c._historyPushed&&document.body.style.overscrollBehaviorY!== 'none';
  c.setConfig({display_mode:'popup',freezer_id:'second',auto_close:0.02});c._openDialog('list');await new Promise(r=>setTimeout(r,50));checks.timer=!c._dialogOpen;
  c.remove();return checks;
 });
 assert.deepEqual(result.durations,[2,0,8]);
 for(const [key,value]of Object.entries(result))if(key!=='durations')assert.equal(value,true,key);
});
