import React,{useState} from 'react';
import {trpc} from '@/lib/trpc';
const choices={unknown:'غير مثبت',expense:'غير قابل للرسملة',eligible:'مؤهل افتراضياً',already_expensed:'سبق الاعتراف به كمصروف'};
type Choice=keyof typeof choices;
export default function CapitalPreview(){
 const [id,setId]=useState(''),[parts,setParts]=useState<Choice>('unknown'),[labor,setLabor]=useState<Choice>('unknown');
 const [active,setActive]=useState(false);
 const field=(name:string,value:Choice,set:(v:Choice)=>void)=><label>{name}<select value={value} onChange={e=>{setActive(false);set(e.currentTarget.value as Choice);}}>{Object.entries(choices).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>;
 return <details className="rounded border p-3"><summary>مقارنة سياسات رسملة الصيانة — بلا ترحيل</summary>
 <p>لحدث إنجاز داخلي واحد. لا تشمل المقارنة الشراء أو الشحن أو الجرد ولا تعدّل كلفة بيع سابقة. المصروف المسجّل مستبعد حتى اعتماد قيد إعادة تصنيف مستقل.</p>
 <div className="flex flex-wrap gap-2"><label>معرّف حدث الإنجاز<input maxLength={128} value={id} onChange={e=>{setId(e.currentTarget.value);setActive(false);}}/></label>
 {field('قطع الغيار',parts,setParts)}{field('عمل الفني',labor,setLabor)}
 <button type="button" disabled={!id.trim()} onClick={()=>setActive(true)}>احسب المقارنة</button></div>
 {active&&<Comparison eventId={id.trim()} parts={parts} labor={labor}/>}</details>;
}
function Comparison(input:{eventId:string;parts:Choice;labor:Choice}){
 const q=trpc.v2ledger.capitalPreview.useQuery({...input,optIn:true},{retry:false,staleTime:0,gcTime:0});
 if(q.error)return <p role="alert">{q.error.message}</p>;
 if(!q.data||q.isFetching||q.isPlaceholderData)return <p role="status">جارٍ التحقق من أصل التكلفة…</p>;
 const p=q.data;
 return <p role="status">بالدينار العراقي: قطع {p.parts}، عمل {p.labor}، مجموع {p.total}. معترف به سابقاً حسب الفرضية {p.already_expensed}، غير مؤهل {p.expense}، غير محسوم {p.unknown}. الزيادة المقترحة: {p.proposedIncrement??'تحتاج إثباتاً'}. الترحيل معطّل.</p>;
}
