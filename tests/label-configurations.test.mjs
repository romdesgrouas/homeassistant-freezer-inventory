import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
test('all label formats, output actions and QR modes route consistently',async(t)=>{
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto('about:blank');await page.addScriptTag({path:'custom_components/freezer_inventory/frontend/freezer-inventory-card.js'});
 const result=await page.evaluate(async()=>{
  const errors=[];const check=(condition,message)=>{if(!condition)errors.push(message);};
  const c=document.createElement('freezer-inventory-card');c._initStarted=true;c._loaded=true;let service;
  c.hass={callService:async(...args)=>{service=args;}};
  const downloads=[];HTMLAnchorElement.prototype.click=function(){downloads.push(this.href);};
  const nativeAppend=Node.prototype.appendChild;let prints=0;
  Node.prototype.appendChild=function(node){const result=nativeAppend.call(this,node);if(node instanceof HTMLIFrameElement){node.contentWindow.print=()=>prints++;node.contentWindow.focus=()=>{};}return result;};
  const item={id:'label-demo',product_name:'Aiguillettes de poulet',weight:500,pieces:2,year:2026,month:12,day:1,note:'Test'};
  let checked=0;
  for(const label_format of ['a4','40x30-text','50x30','40x30','40x12','30x15'])for(const label_action of ['print','image','niimbot'])for(const qr_content of ['id','link','app']){
   c._config={language:'fr',label_format,label_action,qr_content,qr_link_base:qr_content==='app'?'/lovelace/freezer':'https://example.test/lovelace/freezer',label_font:'TestFont',label_printer:'printer-device'};
   const config=JSON.stringify(c._config);const dl=downloads.length;const pr=prints;
   await c._print([item]);checked++;
   check(c._toast?.text!=='Une erreur est survenue.',config+' error');
   if(label_action==='image')check(downloads.length===dl+1&&downloads.at(-1).startsWith('data:image/png'),config+' PNG');
   if(label_action==='print'){
    const frame=document.querySelector('iframe');const doc=frame?.contentDocument;
    check(prints===pr+1,config+' print');
    check(label_format==='40x30-text'?!!doc?.querySelector('.label-image'):!!doc?.querySelector('svg'),config+' layout');
    frame?.remove();
   }
   if(label_action==='niimbot'){
    check(service?.[0]==='niimbot'&&service[1]==='print',config+' service');check(service?.[3]?.device_id==='printer-device',config+' device');
    const payload=service?.[2]?.payload??[];const qr=payload.find(e=>e.type==='qrcode');
    check(label_format==='40x30-text'?!qr:!!qr,config+' QR presence');
    if(qr)check(qr.data===(qr_content==='id'?'fi:label-demo':qr_content==='app'?'homeassistant://navigate/lovelace/freezer?fi_item=label-demo':'https://example.test/lovelace/freezer?fi_item=label-demo'),config+' QR content');
    check(payload.filter(e=>e.type==='text').every(e=>e.font==='TestFont'),config+' font');
   }
  }
  Node.prototype.appendChild=nativeAppend;return {checked,errors};
 });
 assert.deepEqual(result.errors,[]);console.log('Verified '+result.checked+' label combinations (outputs intercepted, no printer used)');
});
