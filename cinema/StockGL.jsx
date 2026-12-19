import React,{Suspense,useMemo,useLayoutEffect,useRef} from 'react';
import {Canvas,useThree,useFrame,useLoader} from '@react-three/fiber';
import {PackedModel} from './PackedModel';
import packed from './stock.glb.gz';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import * as T from 'three';
import {studio} from './stock-studio';
import {ease} from './story';

function Products({progress,onReady}){
  const {scene}=useLoader(PackedModel,packed);
  const {scene:stage,gl,invalidate,camera,size}=useThree();
  const key=useRef(),ready=useRef(false),latest=useRef(progress);
  const pair=useMemo(()=>{
    const primary=scene.clone(true);
    studio(T,primary);
    return [primary,primary.clone(true)];
  },[scene]);
  useLayoutEffect(()=>{
    const pm=new T.PMREMGenerator(gl), room=new RoomEnvironment();
    const env=pm.fromScene(room,.045,.1,60,{size:64});
    stage.environment=env.texture;stage.environmentIntensity=.9;
    pm.dispose();room.dispose();invalidate();
    return ()=>{stage.environment=null;env.dispose();pair[0].traverse(m=>{if(m.isMesh){m.material.dispose();if(m.material.name==='Frosted')m.geometry.dispose()}})};
  },[gl,stage,pair,invalidate]);
  useLayoutEffect(()=>{
    latest.current=progress;camera.zoom=size.width/5.16;camera.updateProjectionMatrix();invalidate();
  },[progress,size.width,size.height,camera,invalidate]);
  useFrame(()=>{
    const t=latest.current,spread=ease(.02,.53,t),drift=ease(.64,1,t),swing=1-spread;
    pair.forEach((unit,n)=>{
      const side=n?1:-1;
      unit.position.set(side*(1.018-.46*swing+.21*drift),.235+side*(.055+.07*swing+.05*drift),.58*side*swing);
      unit.rotation.set(-.103+.07*side+.13*swing,Math.PI-side*(.38+.38*swing)+.42*(t-.6),-side*(.085+.16*swing+.06*drift),'ZXY');
    });
    key.current.position.x=-5+7*t;
    if(!ready.current){ready.current=true;requestAnimationFrame(onReady)}
  });
  return <>
    <directionalLight ref={key} position={[-3,4.5,5]} intensity={1.38} color="#fff7eb"/>
    <directionalLight position={[4,1,-1]} intensity={2.3} color="#ff718b"/>
    <directionalLight position={[-6,1,-2]} intensity={3.2} color="#d4e2ff"/>
    {pair.map((unit,n)=><primitive key={n} object={unit} dispose={null}/>)}
  </>;
}
export default function StockGL({progress,onReady,onFail}){
  return <Canvas orthographic frameloop="demand" dpr={[1,2]} camera={{position:[0,0,8],near:.1,far:24}} gl={{alpha:true,antialias:true,toneMapping:T.NoToneMapping,powerPreference:'low-power'}} onCreated={({gl})=>gl.domElement.addEventListener('webglcontextlost',onFail,{once:true})}>
    <Suspense fallback={null}><Products progress={progress} onReady={onReady}/></Suspense>
  </Canvas>;
}
