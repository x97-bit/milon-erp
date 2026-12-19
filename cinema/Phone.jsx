import React,{Suspense,useLayoutEffect,useMemo,useRef} from 'react';
import {Canvas,useThree,useFrame,useLoader} from '@react-three/fiber';
import {PackedModel} from './PackedModel';
import packed from './duo.glb.gz';
import panel from './tab.webp';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import * as T from 'three';
import {pose} from './pose';
function Product({state,onReady}){
 const gl=useThree(s=>s.gl),stage=useThree(s=>s.scene),invalidate=useThree(s=>s.invalidate);
 const {scene,nodes}=useLoader(PackedModel,packed);
 const tex=useLoader(T.TextureLoader,panel);
 // The Duo's generated UVs put v=1 at the top of both leaves. Keep the
 // TextureLoader vertical flip for this external WebP, unlike glTF maps.
 const oled=useMemo(()=>{
  tex.flipY=true;
  tex.colorSpace=T.SRGBColorSpace;
  tex.anisotropy=Math.min(4,gl.capabilities.getMaxAnisotropy());
  return new T.MeshBasicMaterial({map:tex,toneMapped:false});
 },[tex,gl]);
 const ready=useRef(false);
 useLayoutEffect(()=>{
  nodes.ScreenL.material=nodes.ScreenR.material=oled;
  // Match the exposed wine finish in the source photograph, not the screen or optics.
  const finishes = new Map([
   ['Satin burgundy', '#502633'], ['Anodized wine', '#512430'], ['Polished titanium', '#a48d96']
  ]);
  const originals = new Map();
  scene.traverse(({material})=>{
   if(!finishes.has(material?.name) || originals.has(material))return;
   originals.set(material,material.color.clone());
   material.color.set(finishes.get(material.name));
  });
  const pm=new T.PMREMGenerator(gl),studio=new RoomEnvironment();
  const map=pm.fromScene(studio,.035,.1,60,{size:64});stage.environment=map.texture;stage.environmentIntensity=1.03;pm.dispose();studio.dispose();
  state.invalidate=invalidate;invalidate();
  return ()=>{originals.forEach((color,material)=>material.color.copy(color));stage.environment=null;map.dispose();state.invalidate=null};
 },[gl,stage,oled,scene]);
 useFrame(({camera,size})=>{
  const aspect=size.width/size.height;
  const shot=pose(state.p,aspect,state.origin,state.x,state.y);
  const span=3/shot.h;
  camera.position.z=span/(2*Math.tan(T.MathUtils.degToRad(camera.fov)/2))+.086;
  scene.position.set(shot.x*span*aspect,-shot.y*span,0);
  scene.rotation.set(shot.ax,shot.ay,shot.az,'ZXY');
  nodes.Left.rotation.y=shot.hinge;
  nodes.Right.rotation.y=-shot.hinge;
  if(!ready.current){ready.current=true;requestAnimationFrame(()=>{invalidate();requestAnimationFrame(onReady)})}
 });
 return <primitive object={scene} dispose={null}/>;
}
class Fallback extends React.Component{state={failed:false};static getDerivedStateFromError(){return {failed:true}}componentDidCatch(){this.props.onFail()}render(){return this.state.failed?null:this.props.children}}
export default function Phone({state,onReady,onFail}){
 return <Fallback onFail={onFail}><Canvas frameloop="demand" dpr={[1,innerWidth<700?1.15:1.5]} camera={{position:[0,0,10],fov:28,near:.05,far:120}} gl={{alpha:true,antialias:true,powerPreference:'low-power',toneMapping:T.NoToneMapping}} onCreated={({gl})=>{gl.domElement.addEventListener('webglcontextlost',onFail,{once:true})}}>
 <directionalLight position={[4,5,5]} intensity={1.45}/><directionalLight position={[-5,1,1]} color="#c78494" intensity={1.12}/><directionalLight position={[1,6,-4]} intensity={1.65}/>
 <Suspense fallback={null}><Product state={state} onReady={onReady}/></Suspense></Canvas></Fallback>
}
