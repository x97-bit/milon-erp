import imagetab from './tab.webp';
import imagedesk from './desk.webp';
import imagesales from './sales.webp';
import imagephone from './phone.webp';
import imageicon1 from './icon1.webp';
import React,{useEffect,useState,lazy,Suspense} from 'react';
import {createRoot} from 'react-dom/client';
import {motion} from 'framer-motion';
import {ArrowDown,ArrowUp,ArrowUpLeft,ChevronDown,ChevronUp,Mouse} from 'lucide-react';
import gsap from 'gsap';
import ScrollTrigger from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import {chapters,ease,clamp,times,end} from './story';
import Visuals from './Visuals';
import DuoLift from './DuoLift';
import {pose} from './pose';
import {mark} from './inlay.mjs';
const Phone=lazy(()=>import('./Phone.jsx'));
const still=false,reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine=matchMedia('(hover:hover) and (pointer:fine)').matches;
const S={p:0,x:0,y:0,origin:{x:.2,y:.5,h:.3},invalidate:null,update:null};
const shouldRender=()=>!reduced&&typeof DecompressionStream==='function'&&!navigator.connection?.saveData&&!(navigator.deviceMemory<3)&&!!window.WebGL2RenderingContext&&!!document.createElement('canvas').getContext('webgl2');
const factor=(p,a,b,c,d)=>ease(a,b,p)*(1-ease(c,d,p));
const blend=(k,p)=>({opacity:k,visibility:k>.001?'visible':'hidden',pointerEvents:k>.55?'auto':'none',...p});
function Tour({jump,lang}){
 const [p,setP]=useState(S.p),[loaded,loadedSet]=useState(false),[gpu,setGpu]=useState(false),[failed,setFailed]=useState(false);
 const l=lang==='en'?1:lang==='ckb'?2:0,tr=(...s)=>s[l];
 useEffect(()=>{
  // A deep link may scroll before the initial React effect subscribes.
  S.update=setP;setP(S.p);
  const timer=setTimeout(()=>{if(shouldRender())setGpu(true)},still?0:240);
  return()=>{clearTimeout(timer);if(S.update===setP)S.update=null};
 },[]);
 const index=Math.floor(p-2.5),t=p-2.5-index,chapter=chapters[index];
 const current=p<.46?0:p<1.99?1:p<2.5?2:p>=8.5?9:index+3;
 const show=ease(.15,.47,p),phone=factor(p,.178,.23,1.98,2.16),panel=factor(p,1.98,2.16,2.32,2.69),float=factor(p,1.11,1.4,1.57,1.82),ending=ease(8.4,8.86,p);
 const phase=clamp((p-8.45)/1),a=ease(0,.75,phase);
 const names=[tr('البداية','Start','سەرەتا'),tr('الآيفون دو','iPhone Duo','ئایفۆن دوو'),tr('مساحة العمل','Workspace','شوێنی کار'),...chapters.map(c=>c[1][l]),tr('الأجهزة','Devices','ئامێرەکان')];
 const shot=pose(p,S.aspect||1,S.origin,0,0,reduced);const fallback=!(loaded&&!failed);
 return <div className="xc" lang={lang} dir={l===1?'ltr':'rtl'} data-render={failed?'fallback':loaded?'gl':'light'} data-step={current}>
  <div className="xc-veil" style={{opacity:show}}/>
  <div className="xc-light" style={{opacity:show*(1-panel),transform:`translate3d(${Math.sin(p*1.3)*8}%,${6*Math.cos(p*2)}%,0) scale(${1.03+.1*Math.sin(p)})`}}/>
  <div className="xc-stage" style={{...blend(phone),pointerEvents:'none'}}>
   {gpu&&!failed&&<div className="xc-canvas" style={{opacity:loaded?1:0}}><Suspense fallback={null}><Phone state={S} onReady={()=>loadedSet(true)} onFail={()=>setFailed(true)}/></Suspense></div>}
   <div className="xc-mock" aria-hidden="true" style={{opacity:fallback?1:0,transition:'opacity .23s',left:`${100*(.5+shot.x)}%`,top:`${100*(.5+shot.y)}%`,height:`${100*shot.h}%`,transform:`translate(-50%,-50%) rotateZ(${-shot.az}rad) rotateX(${-shot.ax}rad) rotateY(${shot.ay}rad)`}}>
    {[-1,1].map(side=><div key={side} className={`xc-leaf ${side===1?'xc-right':'xc-left'}`} style={{transform:`rotateY(${-side*shot.hinge}rad)`}}>
     <div className="xc-front"><img src={imagetab} alt=""/></div>
     <div className="xc-rear">{side===1&&<><img src={mark} alt=""/><div className="xc-cluster"><i/><i/><i/><b/><b/></div></>}</div>
    </div>)}
   </div>
  </div>
  {!reduced&&<DuoLift p={p} origin={S.origin} shot={shot}/>}
  <div className="xc-phone-copy" style={blend(float)}>{tr('مساحة العمل','Workspace','شوێنی کار')}</div>
  <div className="xc-panel" style={blend(panel,{transform:`scale(${1+.15*ease(2.3,2.7,p)})`})}>
   <picture><source media="(max-width:650px)" srcSet={imagephone}/><img src={imagedesk} alt={names[2]}/></picture>
  </div>
  {[-1,0,1].map(delta=>{const j=index+delta;const c=chapters[j],v=t-delta;if(!c||v<-.18||v>1.18)return null;
    const enter=ease(-.16,.21,v),exit=ease(.83,1.17,v),o=enter*(1-exit);
    return <article key={j} className="xc-scene" style={blend(o,{transform:reduced?'none':`translate3d(0,${(1-enter-exit)*6}%,0) scale(${.89+.11*enter+.16*exit})`})}>
     <div className="xc-copy"><div className="xc-eyebrow"><span dir="ltr">0{j+1} / 06</span><i/>{c[1][l]}</div><h2>{c[2][l]}</h2><p>{c[3][l]}</p>
     <a className="xc-open" href={c[0]}>{tr('افتح الصفحة','Open page','پەڕەکە بکەرەوە')} <ArrowUpLeft size={18}/></a></div>
     <div className="xc-art" aria-hidden="true"><Visuals i={j} gpu={gpu&&!failed} lang={lang} t={reduced?.62:clamp(v)}/></div>
    </article>})}
  {ending>0&&<div className="xc-last" style={blend(ending)}>
    <div className="xc-devices" dir="ltr" style={{transform:reduced?'none':`rotateY(${12*(a-1)}deg) scale(${.75+.25*a})`}}>
     <div className="xc-laptop"><img src={imagesales} alt={names[3]}/></div>
     <div className="xc-tablet" style={{transform:`translate3d(${12*(1-a)}%,0,60px) rotateY(${18-9*a}deg)`}}><img src={imagetab} alt={names[2]}/></div>
     <div className="xc-mobile" style={{transform:`translate3d(${-30*(1-a)}%,0,95px) rotateY(${-20+6*a}deg)`}}><img src={imagephone} alt={names[2]}/></div>
     <div className="xc-stat" dir={l===1?'ltr':'rtl'} style={{opacity:ease(.28,.68,phase),transform:`translateY(${30*(1-a)}%) translateZ(120px)`}}><img src={imageicon1} alt=""/>{tr('المبيعات','Sales','فرۆشتن')}<b dir="ltr">{Math.round(55000*ease(.28,.82,phase)).toLocaleString('en-US')} IQD</b></div>
    </div>
  </div>}
  <div className="xc-intro" style={blend(1-ease(.02,.25,p))}><motion.button type="button" onClick={()=>jump(times[1])} whileTap={{scale:.95}}><Mouse size={17}/>{tr('مرّر لاستكشاف النظام','Scroll to explore','بۆ بینین بڕۆ خوارەوە')}<ChevronDown size={15}/></motion.button></div>
  <nav className="xc-nav" aria-label={tr('مشاهد الجولة','Tour scenes','دیمەنەکان')} style={blend(ease(.26,.55,p))}>
   <button type="button" aria-label={tr('السابق','Previous','پێشوو')} onClick={()=>jump(times[Math.max(0,current-1)])}><ChevronUp size={19}/></button>
   <div dir="ltr" className="xc-dots">{times.map((v,n)=><button type="button" key={v} title={names[n]} aria-label={names[n]} aria-current={current===n?'step':undefined} onClick={()=>jump(v)}><i/></button>)}</div>
   <button type="button" aria-label={tr('التالي','Next','دواتر')} onClick={()=>jump(current===9?end+1:times[current+1])}><ChevronDown size={19}/></button>
  </nav>
  <button type="button" className="xc-skip" style={blend(ease(.26,.55,p))} onClick={()=>jump(current===9?0:end+1)}>{current===9?<ArrowUp size={15}/>:<ArrowDown size={15}/>}{current===9?tr('البداية','Start','سەرەتا'):tr('تخطّي الجولة','Skip tour','تێپەڕاندن')}</button>
 </div>
}
export function mount(hero,wrap){
 Object.assign(S,{p:0,x:0,y:0,update:null,invalidate:null});
 const pin=hero.parentElement,host=pin.querySelector('[data-tour-host]'),wash=pin.firstElementChild;
 const main=wrap.parentElement,shell=hero.closest('.public-shell'),header=shell.querySelector('.landing-header'),fold=hero.querySelector('.xm-fold'),line=hero.querySelector('.xm-lineup'),bloom=hero.querySelector('.xm-bloom'),caption=hero.querySelector('.public-product-caption'),copy=hero.firstElementChild;
 if(!pin||!wash||!host||!header||!bloom||!fold||!line||!caption||!copy)return;
 wrap.className='xc-run';pin.className='xc-pin';host.className='xc-host';wash.className='xc-wash';
 const react=createRoot(host);let y0=0,range=1,trigger,lenis;
 function measure(){const hh=header.offsetHeight,room=innerHeight-hh;
  wrap.style.setProperty('--head',hh+'px');wrap.style.setProperty('--room',room+'px');
  const space=Math.max(room,hero.offsetHeight+(innerWidth<=760?39:57));
  pin.style.height=space+'px';pin.style.top=(innerHeight-space)+'px';
  range=room*(reduced?3.2:innerWidth<760?7.7:8.65);wrap.style.height=space+range+'px';
  y0=wrap.getBoundingClientRect().top+scrollY-(innerHeight-space);
  const r=pin.getBoundingClientRect(),f=fold.getBoundingClientRect();
  S.aspect=r.width/room;
  S.origin={src:fold.currentSrc||fold.src,x:(f.x-r.x+f.width*127/711)/r.width,y:(f.y-r.y+f.height*307/615-(space-room))/room,h:f.height*608/615/room};
  host.style.height=room+'px';
 }
 function jump(p){const dest=p>end?document.getElementById('features').getBoundingClientRect().top+scrollY-header.offsetHeight:p===0?0:y0+range*p/end;
 if(lenis)lenis.scrollTo(dest,{duration:Math.abs(S.p-p)>2?1.12:.76,force:true});else window.scrollTo({top:dest,behavior:still||reduced?'instant':'smooth'})}
 function render(){react.render(<Tour jump={jump} lang={shell.lang}/>)}
 const localeObserver=new MutationObserver(render);localeObserver.observe(shell,{attributes:true,attributeFilter:['lang']});
 let prev=-1;
 const update=p=>{
  if(reduced)p=times[Math.min(9,Math.floor(p+.5))];
  if(Math.abs(prev-p)<.00008)return;prev=p;S.p=p;
  const tx=ease(0,.54,p),away=ease(.04,.7,p);
  const style=(el,o,t)=>{el.style.opacity=o;el.style.transform=reduced?'none':t};
  style(copy,1-tx,`translate3d(${(shell.dir==='ltr'?-1:1)*tx*15}%,${-tx*9}%,0) scale(${1-.08*tx})`);
  style(caption,1-tx,`translateY(${tx*20}px)`);
  style(line,1-away,`perspective(850px) translate3d(${away*72}%,${-away*36}%,${-away*400}px) rotateY(${-away*68}deg)`);
  // Swap both clipped parts in the same React frame as the original disappears.
  fold.style.opacity=p>0?'0':'1';
  bloom.querySelectorAll('.xm-petal,.xm-arc').forEach((el,i)=>{const e=ease(.02+i*.012,.5+i*.024,p);el.style.filter=`opacity(${1-e})`;el.style.translate=`${(i-2)*e*80}% ${-e*130}%`;});
  hero.inert=p>.29;hero.style.visibility=p>.78?'hidden':'visible';
  S.update?.(p);if(p>.15&&p<2.35)S.invalidate?.();
 };
 measure();render();gsap.registerPlugin(ScrollTrigger);
 if(!reduced&&!still&&fine){lenis=new Lenis({lerp:.125,smoothWheel:true,syncTouch:false,autoRaf:true,allowNestedScroll:true});lenis.on('scroll',ScrollTrigger.update)}
 trigger=ScrollTrigger.create({trigger:wrap,start:()=>y0,end:()=>y0+range,onUpdate:self=>update(self.progress*end),onRefresh:self=>update(self.progress*end)});
 const refresh=()=>{measure();trigger.refresh();lenis?.resize()};
 const observer=new ResizeObserver(()=>{if(hero.isConnected)refresh()});observer.observe(hero);
 window.addEventListener('resize',refresh);document.fonts.ready.then(()=>{if(hero.isConnected)refresh()});

 hero.querySelector('.public-button-secondary')?.addEventListener('click',e=>{e.stopImmediatePropagation();e.preventDefault();jump(times[1])},true);
 if(fine&&!reduced&&!still){
 pin.addEventListener('pointermove',e=>{S.x=(e.clientX/innerWidth-.5)*2;S.y=(e.clientY/innerHeight-.5)*2;
 pin.style.setProperty('--mx',S.x);pin.style.setProperty('--my',S.y);if(S.p>.15&&S.p<2.3)S.invalidate?.()});
 for(const el of hero.querySelectorAll('.public-button')){el.addEventListener('pointermove',e=>{const b=el.getBoundingClientRect();el.style.translate=`${(e.clientX-b.x-b.width/2)*.09}px ${(e.clientY-b.y-b.height/2)*.15}px`});el.addEventListener('pointerleave',()=>el.style.translate='0')}
 }
 const effects=gsap.context(()=>{if(!reduced&&!still){gsap.from([...copy.children],{y:18,autoAlpha:0,duration:.65,stagger:.065,ease:'power3.out',clearProps:'opacity,visibility,transform'});const cards=main.querySelectorAll('.public-feature');gsap.from(cards,{y:24,opacity:0,duration:.4,stagger:.045,clearProps:'opacity,transform',scrollTrigger:{trigger:'#features',start:'top 85%',once:true}})}
 },main);
 document.documentElement.dataset.xmCinema='ready';
 return ()=>{
  observer.disconnect();localeObserver.disconnect();window.removeEventListener('resize',refresh);
  trigger.kill();lenis?.destroy();effects.revert();queueMicrotask(()=>react.unmount());
  S.invalidate=null;S.update=null;delete document.documentElement.dataset.xmCinema;
 };
}
