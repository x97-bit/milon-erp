import React from 'react';
import {ease} from './story';

// Two complementary silhouettes from the actual 711 × 615 hero, not a second hero render.
const outline='22.48% 30%, 22.9% 27%, 24% 24.5%, 25.5% 22.8%, 27% 22%, 29% 21.7%, 35.5% 22.3%';
const rear=`polygon(0 0,35.5% 0,35.5% 22.3%,${outline.split(', ').reverse().join(', ')},22.48% 91%,23% 94%,24.5% 97.4%,24.5% 100%,0 100%)`;
const front=`polygon(${outline},35.5% 0,100% 0,100% 100%,24.5% 100%,24.5% 97.4%,23% 94%,22.48% 91%)`;
export default function DuoLift({p,origin,shot}) {
  if(!origin.src || p<=0 || p>=.395)return null;
  const slip=ease(0,.31,p), take=ease(.035,.80,p), align=ease(.04,.39,p);
  const center=origin.x*(1-take)+.5*take;
  const top=origin.y*(1-take)+.485*take;
  const at={left:`${100*center}%`,top:`${100*top}%`,height:`${100*shot.h*615/608}%`};
  const lifted=1+.395*align;
  const sweep=40-49*ease(.21,.39,p);
  return <div className="xc-lift" aria-hidden="true">
    <div className="xc-duo-source" style={{...at,maskImage:`linear-gradient(to right,#000 ${sweep-5}%,transparent ${sweep+4}%)`,transform:`translate(-17.86%,-49.92%) rotate(${-3.8*align}deg) scaleX(${lifted})`}}>
      <div className="xc-duo-fill" style={{opacity:ease(0,.07,p)}}/>
      <img alt="" src={origin.src} style={{clipPath:rear,maskImage:`linear-gradient(to right, black ${35-20*ease(.015,.155,p)}%,transparent ${42-20*ease(.015,.155,p)}%),linear-gradient(to bottom,black 19%,transparent 22%)`}}/>
    </div>
    <div className="xc-duo-source" style={{left:`${100*(origin.x+slip*.18)}%`,top:`${100*(origin.y+slip*.058)}%`,height:`${100*origin.h*615/608}%`,opacity:1-ease(.012,.28,p),transform:`translate(-17.86%,-49.92%) rotate(${slip*9}deg) scale(${1-.24*slip})`}}>
      <img alt="" src={origin.src} style={{clipPath:front}}/>
    </div>
  </div>;
}
