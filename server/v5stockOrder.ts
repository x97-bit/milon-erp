type Fact = {event:any; source:any; sequence?:number; time:number; index:number};
/** DB timestamps have second precision and UUID order is not causal. Preserve evidence, never rewrite it. */
export function orderStockEvents(opening:any, events:any[]) {
  const snapshot=typeof opening.snapshot==='string'?JSON.parse(opening.snapshot):opening.snapshot;
  let physical=Number(snapshot.state.physical),owned=Number(snapshot.state.owned);
  const facts:Fact[]=events.map((event,index)=>{
    let source:any={},metadata:any={};
    try {source=JSON.parse(event.evidence??'{}').source??{};metadata=JSON.parse(source.snapshot??'{}');}catch{/* Replay reports invalid evidence. */}
    const sequence=Number.isSafeInteger(metadata.stockSequence)&&metadata.stockSequence>0?metadata.stockSequence:undefined;
    const timestamp=source.createdAt??event.createdAt;
    return {event,source,sequence,time:timestamp?new Date(timestamp).getTime():index,index};
  });
  const byPosting=new Map(facts.filter(f=>f.source.postingId).map(f=>[f.source.postingId,f]));
  const completed=new Set<Fact>(),result:any[]=[];
  const compare=(a:Fact,b:Fact)=>a.sequence!==undefined&&b.sequence!==undefined?a.sequence-b.sequence:a.time-b.time||a.index-b.index;
  while(result.length<facts.length){
    const pending=facts.filter(f=>!completed.has(f));
    let eligible=pending.filter(f=>{const original=byPosting.get(f.event.reversalOf);return !original||completed.has(original);});
    if(!eligible.length)eligible=pending; // Cyclic evidence remains invalid; do not hang reconstruction.
    eligible.sort(compare);
    const first=eligible[0];
    // Only ties may use position evidence. Never reorder different posting times to hide an oversell.
    const tied=eligible.filter(f=>f.time===first.time&&((f.sequence===undefined&&first.sequence===undefined)||f.sequence===first.sequence));
    if(first.sequence===undefined&&tied.length>1){
      const feasible=tied.filter(f=>{
        const q=f.source.quantityBefore;
        return (q===undefined||q===physical)&&physical+f.event.physicalDelta>=0&&owned+f.event.ownedDelta>=0&&(!snapshot.state.serialized||owned+f.event.ownedDelta<=1);
      });
      if(feasible.length){
        // Finish paired lifecycles before a terminal archive in the same timestamp bucket.
        feasible.sort((a,b)=>{
          const priority=(f:Fact)=>f.event.reversalOf?0:pending.some(p=>p.event.reversalOf===f.source.postingId)?1:f.event.sourceType==='inventory_archive'?3:2;
          return priority(a)-priority(b)||compare(a,b);
        });
        eligible[0]=feasible[0];
      }
    }
    const chosen=eligible[0];completed.add(chosen);result.push(chosen.event);
    physical+=chosen.event.physicalDelta;owned+=chosen.event.ownedDelta;
  }
  return result;
}
