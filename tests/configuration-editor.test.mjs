import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
test('visual editor round-trips all selectable options without dropping YAML settings',async(t)=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto('about:blank');await page.addScriptTag({path:'custom_components/freezer_inventory/frontend/freezer-inventory-card.js'});
 const result=await page.evaluate(async()=>{
  const editor=customElements.get('freezer-inventory-card').getConfigElement();await customElements.whenDefined('freezer-inventory-card-editor');
  editor.hass={locale:{language:'fr'},callWS:async()=>({freezers:[{id:'one',name:'One'},{id:'two',name:'Two'}]})};
  document.body.append(editor);await new Promise(r=>setTimeout(r,0));
  let checked=0;const failures=[];
  for(const display_mode of ['popup','list','stats'])for(const label_format of ['a4','40x30-text','50x30','40x30','40x12','30x15'])for(const label_action of ['print','image','niimbot']){
   const config={type:'custom:freezer-inventory-card',freezer_id:'two',display_mode,label_format,label_action,sort:'expiry_first',group_by:'products',language:'de_at',qr_content:'app',qr_link_base:'/lovelace/test',old_months:8,auto_close:30,label_font:'TestFont',label_printer:'Device',show_weight:false,show_note:false,show_count:false,touch_mode:false};
   editor.setConfig(config);await editor.updateComplete;
   const selected=[...editor.shadowRoot.querySelectorAll('select')].map(e=>e.value);
   if(JSON.stringify(selected)!==JSON.stringify(['two',display_mode,'expiry_first','products',label_format,label_action,'app','de_at']))failures.push({config,selected});
   let emitted;editor.addEventListener('config-changed',e=>emitted=e.detail.config,{once:true});
   const input=editor.shadowRoot.querySelector('input[type=text]');input.value='New title';input.dispatchEvent(new Event('input',{bubbles:true}));
   if(emitted?.label_font!=='TestFont'||emitted?.qr_link_base!=='/lovelace/test'||emitted?.show_weight!==false)failures.push('lost unrelated options');checked++;
  }
  editor.remove();return {checked,failures};
 });
 assert.deepEqual(result.failures,[]);console.log('Verified '+result.checked+' editor combinations');
});
