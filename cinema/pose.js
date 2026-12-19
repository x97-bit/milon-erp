import {ease} from './story';

// The outer face of the right leaf carries the rear cameras. Move the spine
// off centre while folded so the lens side, not the hinge, sits in frame.
export function pose(p,aspect,origin,x=0,y=0,reduced=false){
  const present=ease(.035,.80,p),turn=ease(.85,1.40,p);
  const open=ease(.93,1.55,p),zoom=ease(1.54,2.13,p);
  const tilt=1-ease(1.53,1.87,p);
  const closedH=Math.min(.67,aspect*1.03);
  const openH=Math.min(.715,aspect*.735);
  const scaled=closedH*(1-turn)+openH*turn;
  const h=(1-zoom)*((1-present)*origin.h+present*scaled)+zoom*Math.max(1.08,aspect*.94);
  const hinge=(1.4*(1-open)+.055*open)*tilt;
  return {
    h,hinge,
    x:(origin.x-.5)*(1-present)+.289*h/aspect*(1-turn),
    y:(origin.y-.5)*(1-present)-.015*present*(1-zoom),
    ax:(.096-.18*turn+y*.047)*tilt,
    ay:((-Math.PI+1.4-.25)*(1-turn)+.085*turn+x*.085)*tilt,
    az:(.067-.096*turn)*tilt
  };
}
