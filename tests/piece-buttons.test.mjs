import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
test('piece shortcuts adjust proportional weight, support undo and remove last piece',async(t)=>{
 const b=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',headless:true});t.after(()=>b.close());
 const p=await b.newPage({viewport:{width:390,height:850}});await p.goto('about:blank');await p.addScriptTag({path:'custom_components/freezer_inventory/frontend/freezer-inventory-card.js'});
 const r=await p.evaluate(async()=>{
 const c=document.createElement('freezer-inventory-card');c._config={language:'fr',group_by:'items'};c._initStarted=true;c._loaded=true;c._dialogOpen=true;c._view='list';c._categories=[];c._products=[];
 const calls=[];c.hass={callService:async(...a)=>calls.push(a),user:{is_admin:true}};
 const item={id:'one',product_name:'Test',year:2026,month:12,day:10,pieces:2,weight:500};c._items=[item];document.body.append(c);await c.updateComplete;const v=c.shadowRoot.querySelector('fi-list-view');await v.updateComplete;
 let selected=0;v.addEventListener('fi-select-item',()=>selected++);
 v.shadowRoot.querySelectorAll('.piece-step-btn')[0].click();await new Promise(r=>setTimeout(r,0));
 const undo=c._toast?.undo;await c._onStepPiece(new CustomEvent('x',{detail:{item,delta:1}}));
 c._busy=true;await c._onStepPiece(new CustomEvent('x',{detail:{item,delta:1}}));c._busy=false;
 c._items=[{...item,weight:null}];await c._onStepPiece(new CustomEvent('x',{detail:{item,delta:1}}));
 let removed=false;c._onRemoveAll=async()=>removed=c._selectedItem.id==='one';c._items=[{...item,pieces:1}];await c._onStepPiece(new CustomEvent('x',{detail:{item,delta:-1}}));
 return {calls,selected,removed,undoWeight:undo?.previousWeight,undoPieces:undo?.previousPieces};});
 assert.equal(r.calls.length,3);assert.equal(r.calls[0][2].pieces,1);assert.equal(r.calls[0][2].amount,250);assert.equal(r.calls[1][2].pieces,3);assert.equal(r.calls[1][2].weight,750);assert.equal(r.calls[2][2].pieces,3);assert.equal(r.calls[2][2].weight,undefined);assert.equal(r.selected,0);assert(r.removed);assert.equal(r.undoWeight,500);assert.equal(r.undoPieces,2);
});