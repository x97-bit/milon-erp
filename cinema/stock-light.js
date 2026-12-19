// Model-space optics: the three lens centers match optics.mjs. No extra textures or shadow passes.
const shared = `
  vec2 d = vProduct.xy - vec2(.425,1.225);
  vec2 d2 = vProduct.xy - vec2(.425,.855);
  vec2 d3 = vProduct.xy - vec2(.104,1.04);
  if(length(d2)<length(d)) d=d2;
  if(length(d3)<length(d)) d=d3;
  vec2 uvProduct=vec2(-vProduct.x,vProduct.y);
  float angleProduct=vViewProduct;
`;
const back = `
  vec2 q=abs(uvProduct-vec2(-.235,1.006))-vec2(.204,.209);
  float edge = length(max(q,vec2(0.)))+min(max(q.x,q.y),0.)-.188;
  float shadowProduct = 1.-.38*exp(-max(edge,0.)*19.);
  float sweep=uvProduct.y*.36-uvProduct.x*.52+angleProduct*.43;
  float halo=exp(-pow(abs(sweep-.38)*3.15,2.));
  float bounce=1.-smoothstep(-.95,-.59,sweep);
  outgoingLight=outgoingLight*(.48+.28*smoothstep(-.68,.63,sweep)+.22*halo)*shadowProduct;
  outgoingLight+=vec3(.14,.09,.072)*bounce;
`;
const housing = `
  float distProduct=length(d+vec2(.012,.022));
  float ao=1.-.61*exp(-max(0.,distProduct-.153)*29.);
  outgoingLight*=ao*(.78+.28*smoothstep(.72,1.37,vProduct.y));
`;
const optic = `
  if(vProduct.z<-.167 && length(d)<.15){
    vec2 uLens=d/.144;
    float rLens=length(uLens);
    float ray=dot(uLens,vec2(.48,.87))-.43*angleProduct;
    float gloss=smoothstep(.13,.9,ray)*(1.-smoothstep(.87,1.,rLens));
    float strip=exp(-pow(abs(ray-.64)*8.,2.));
    float inner=exp(-pow(abs(rLens-.385)*13.,2.));
    float caustic=exp(-pow(length(uLens-vec2(-.12,-.29))*7.,2.));
    float glint=exp(-pow(length(uLens-vec2(.17+angleProduct*.22,.25))*14.,2.));
    outgoingLight*=.38;
    outgoingLight+=vec3(.135,.151,.19)*gloss+vec3(.03,.035,.051)*strip;
    outgoingLight+=vec3(.018,.027,.066)*inner+vec3(.14,.087,.29)*caustic+vec3(.68,.86,1.)*glint;
    outgoingLight+=vec3(.027,.034,.045)*smoothstep(.86,.99,rLens);
  }
`;
const badge = `
  float lineProduct = uvProduct.x*.82-uvProduct.y+.45*angleProduct;
  outgoingLight = mix(vec3(.068,.046,.036), vec3(.44,.35,.30),smoothstep(-.16,.26,lineProduct));
`;
export function accent(material) {
  const n=material.name;
  const code=n==='Frosted'?back:n==='Inlay'?badge:n==='Natural titanium satin'?housing:
    ['Optical graphite','Sapphire crystal','Optical indigo','Aperture black'].includes(n)?optic:null;
  if (!code) return;
  material.customProgramCacheKey=()=>`stock-${code===optic?'glass':n}`;
  material.onBeforeCompile = shader => {
    const varying='varying float vViewProduct;\nvarying vec3 vProduct;\n';
    const vertex='vProduct=position;vViewProduct=(modelViewMatrix*vec4(0.,0.,-1.,0.)).x;';
    shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n'+vertex);
    shader.fragmentShader=varying+shader.fragmentShader.replace('#include <opaque_fragment>',shared+code+'\n#include <opaque_fragment>');
  };
}
