import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { installTorinoControlMotion } from '../client/src/lib/torinoControlMotion';

function rig(opts: { rtl?: boolean; reduced?: boolean; protected?: boolean; sameLine?: boolean; scope?: boolean } = {}) {
  const dom = new JSDOM(`<body class="${opts.scope === false ? '' : 'milon-counter-active milon-workspace-active milon-unified-screen'}"><section class="${opts.protected ? 'milon-pos' : ''}"><div class="pearl-08-tabs"><button aria-pressed="true">All</button><button aria-pressed="false">In</button><button aria-pressed="false">Out</button></div></section></body>`);
  const w = dom.window, doc = w.document, media = {matches:!!opts.reduced,addEventListener:vi.fn(),removeEventListener:vi.fn()};
  let seq = 0; const frames = new Map<number,FrameRequestCallback>();
  const cancels: ReturnType<typeof vi.fn>[] = [];
  const anim = vi.fn(() => {const cancel=vi.fn();cancels.push(cancel);return {cancel,onfinish:null};});
  Object.assign(w,{ matchMedia:() => media,CSS:{registerProperty:vi.fn()}, requestAnimationFrame:(cb:FrameRequestCallback) => (frames.set(++seq,cb),seq), cancelAnimationFrame:(id:number) => frames.delete(id) });
  w.Element.prototype.animate = anim as any;
  const keys = [...doc.querySelectorAll('button')]; keys.forEach((b,i)=> {
    b.style.direction=opts.rtl?'rtl':'ltr';const left=opts.rtl?(2-i)*90:i*90;
    b.getBoundingClientRect=()=>({left,right:left+90,top:opts.sameLine===false?i*35:0,width:90} as DOMRect);
  });
  const cleanup=installTorinoControlMotion(doc as unknown as Document);
  const fire=(key:number,type:string,k='')=>{const e= type==='keydown'?new w.KeyboardEvent(type,{bubbles:true,cancelable:true,key:k}):new w.MouseEvent(type,{bubbles:true,cancelable:true});keys[key].dispatchEvent(e); expect(e.defaultPrevented).toBe(false);};
  const select=(key:number)=>keys.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===key)));
  const paint=()=>{const q=[...frames.values()];frames.clear();q.forEach(cb=>cb(1));};
  return {keys,fire,select,paint,anim,cleanup,cancels,media,frames};
}
describe('Torino accessory feedback',()=>{
  it.each([false,true])('animates only after a real selection; honors physical RTL=%s without hijacking input',rtl=>{
    const r=rig({rtl}); r.fire(1,'pointerdown');r.fire(1,'mousedown');r.select(1);r.fire(1,'click');r.paint();
    expect(r.anim).toHaveBeenCalledTimes(1);
    expect(r.anim).toHaveBeenCalledWith([{'--xm-torino-edge-x':rtl?'22px':'-22px'},{'--xm-torino-edge-x':'0px'}],expect.objectContaining({duration:135}));r.cleanup();
  });
  it('does not propose or change a selection, even if a control only receives focus',()=>{
    const r=rig(); r.fire(1,'click');r.paint();r.fire(1,'keydown','Tab');r.paint();expect(r.anim).not.toHaveBeenCalled();expect(r.keys[0].getAttribute('aria-pressed')).toBe('true');r.cleanup();
  });
  it.each([{protected:true},{reduced:true},{sameLine:false},{scope:false}])('skips excluded geometry/context: %o',opts=>{
    const r=rig(opts);r.fire(1,'click');r.select(1);r.paint();expect(r.anim).not.toHaveBeenCalled();r.cleanup();
  });
  it('cancels stale visual motion for rapid navigation and disposes listeners/frames',()=>{
    const r=rig(); r.fire(0,'keydown','End');r.select(2);r.paint();r.fire(2,'keydown','Home');r.select(0);r.paint();expect(r.cancels[0]).toHaveBeenCalledTimes(1);r.fire(0,'keydown','End');r.cleanup();expect(r.frames.size).toBe(0);r.fire(0,'keydown','End');expect(r.frames.size).toBe(0);
  });
});
