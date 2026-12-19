import imagestockpair from './stock-pair.webp';
import React, {lazy, Suspense, useState} from 'react';
import {ease} from './story';

const StockGL = lazy(() => import('./StockGL.jsx'));

class StockBoundary extends React.Component {
  state = {failed:false};
  static getDerivedStateFromError() { return {failed:true}; }
  componentDidCatch() { this.props.onFail(); }
  render() { return this.state.failed ? null : this.props.children; }
}

export default function StockPair({progress, gpu}) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = gpu && !failed;
  const visible = live && ready;
  const reveal = ease(.12,.44,progress);
  const onFail = () => setFailed(true);
  return <div className="stock-pair" dir="ltr" data-mode={visible ? 'gl' : live ? 'loading' : 'lite'}>
    <div className="stock-products">
      {!visible && <img className="stock-still" width="1280" height="1024" src={imagestockpair} alt=""/>}
      {live && <div className="stock-canvas" style={{opacity:visible ? 1 : 0}}>
        <StockBoundary onFail={onFail}>
          <Suspense fallback={null}>
            <StockGL progress={progress} onReady={() => setReady(true)} onFail={onFail}/>
          </Suspense>
        </StockBoundary>
      </div>}
    </div>
    <div className="stock-codes" style={{opacity:reveal, transform:`translateY(${(1-reveal)*30}%)`}}>
      {['4821','7306'].map(code => <div key={code} className="stock-imei">
        <span>IMEI</span><span className="stock-mask">•••</span><b>{code}</b>
      </div>)}
    </div>
  </div>;
}
