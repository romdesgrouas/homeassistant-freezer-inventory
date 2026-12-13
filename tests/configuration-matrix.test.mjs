import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';

const languages=['fr','en','cs','de','de_at'];
test('inventory configuration matrix: rendering, ordering, visibility and live settings',async(t)=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1100,height:1000}});await page.goto('about:blank');await page.addScriptTag({path:'custom_components/freezer_inventory/frontend/freezer-inventory-card.js'});
 const result=await page.evaluate(async(languages)=>{
  const failures=[];let checked=0;const check=(condition,message,config)=>{if(!condition&&failures.length<40)failures.push({message,config});};
  const card=document.createElement('freezer-inventory-card');card._initStarted=true;card._loaded=true;card.hass={locale:{language:'fr-FR'},user:{is_admin:true}};
  card._categories=[{id:'p',name:'Porc',icon:'🐷',enabled:true,max_months:6}];card._products=[];
  const base={year:2026,month:12,day:1,category_id:'p',note:'NOTE_VISIBLE',weight:1234,pieces:3};
  const items=[{...base,id:'a',product_name:'Alpha',month:5,storage_months:1},{...base,id:'z1',product_name:'Zulu',month:1,storage_months:12},{...base,id:'z2',product_name:'Zulu',month:12,storage_months:12},{...base,id:'b',product_name:'Beta',month:6,storage_months:2}];
  card._items=items;document.body.append(card);
  for(const display_mode of ['popup','list'])for(const sort of ['oldest_first','newest_first','expiry_first'])for(const group_by of ['items','products'])for(const language of languages)for(const touch_mode of [false,true])for(const show_weight of [false,true])for(const show_note of [false,true])for(const show_count of [false,true]){
   const config={type:'custom:freezer-inventory-card',display_mode,sort,group_by,language,touch_mode,show_weight,show_note,show_count};
   card.setConfig(config);card._dialogOpen=display_mode==='popup';await card.updateComplete;
   const view=card.shadowRoot.querySelector('fi-list-view');await view.updateComplete;checked++;
   check(view._grouped===(group_by==='products'),'live grouping',config);
   check(view.language===language,'language',config);check(view.hasAttribute('touch')===touch_mode,'touch',config);
   check(!!card.shadowRoot.querySelector('.tile-count')===show_count,'count option',config);
   const expected=sort==='oldest_first'?['Zulu','Alpha','Beta']:sort==='newest_first'?['Zulu','Beta','Alpha']:['Alpha','Beta','Zulu'];
   if(group_by==='products'){
    const groups=[...view.shadowRoot.querySelectorAll('.group-row')];
    check(groups.map(r=>r.querySelector('.item-name').textContent).join('|')===expected.join('|'),'group sorting',config);
    check(groups.every(r=>r.querySelector('.item-sub').textContent.includes('kg')===show_weight),'group weight visibility',config);
    view._expanded=new Set(view._productGroups.map(g=>g.key));await view.updateComplete;
   }
   const rows=[...view.shadowRoot.querySelectorAll('.row-select')];
   check(rows.length===4,'row count',config);
   check(rows.every(r=>r.querySelector('.item-details').textContent.includes('1234 g')===show_weight),'row weight visibility',config);
   check(rows.every(r=>r.querySelector('.item-details').textContent.includes('NOTE_VISIBLE')===show_note),'note visibility',config);
   check(rows.every(r=>r.querySelector('.item-details').textContent.includes('3 ')),'pieces survive hidden weight',config);
   if(group_by==='items'){
    const expectedRows=sort==='oldest_first'?['z1','a','b','z2']:sort==='newest_first'?['z2','b','a','z1']:['a','b','z1','z2'];
    check(view.items.map(i=>i.id).join('|')===expectedRows.join('|'),'individual sorting',config);
   }
  }
  card.remove();return {checked,failures};
 },languages);
 assert.deepEqual(result.failures,[],JSON.stringify(result,null,2));console.log('Verified '+result.checked+' configurations');
});
