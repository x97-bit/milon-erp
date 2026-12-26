import { lazy, Suspense, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { useWorkspaceLanguage } from '@/contexts/WorkspaceLocale';

import { usePermissions } from '@/hooks/usePermissions';
const panels = {
  ledger: lazy(() => import('./ledger')),
  bank: lazy(() => import('./bank')),
  preturn: lazy(() => import('./preturn')),
  freight: lazy(() => import('./freight')),
  advances: lazy(() => import('./advances')),
  party: lazy(() => import('./party')),
  stock: lazy(() => import('./stock')),
};
const titles = {
  ledger: ['الأستاذ التجريبي','Shadow ledger'], bank: ['الحسابات غير النقدية','Non-cash accounts'],
  preturn: ['مرتجع شراء','Purchase return'], freight: ['تكلفة الاقتناء','Landed cost'],
  advances: ['سلف الموردين','Supplier advances'], party: ['التخصيص والمقاصة','Allocations and offsets'],
  stock: ['مطابقة المخزون','Stock reconciliation'],
} as const;
type Section='purchases'|'inventory'|'cash'|'accounting';
const groups:Record<Section,readonly (keyof typeof panels)[]>={
  purchases:['preturn','freight','advances'],inventory:['stock'],cash:['bank','party'],accounting:Object.keys(panels) as (keyof typeof panels)[]
};
export default function DevelopmentPanels({section='accounting'}:{section?:Section}) {
  const {permissions:p,isAdmin}=usePermissions();
  if (!isAdmin&&!p.accountingView) return null;
  return <GrantedPanels section={section} />;
}
function GrantedPanels({section}:{section:Section}) {
  const {permissions:p,isAdmin}=usePermissions();
  const {text}=useWorkspaceLanguage();
  const granted=trpc.v2Capabilities.useQuery(undefined,{retry:false,refetchOnWindowFocus:true});
  const [opened,setOpened]=useState<Set<keyof typeof panels>>(()=>new Set());
  if(granted.isError || !granted.data?.length) return null;
  const active=granted.data.filter(name=>groups[section].includes(name)&&(isAdmin||(
    name==='stock'?p.inventoryManage&&p.inventoryView:
    name==='advances'?p.purchasesView&&p.suppliersView:
    name==='freight'||name==='preturn'?p.purchasesView:
    name==='ledger'||name==='bank'?p.accountingManage:p.accountingView
  )));
  if(!active.length)return null;
  return <details className="my-3 min-w-0 rounded-xl border bg-background p-3">
    <summary className="cursor-pointer text-sm font-semibold">{text('عمليات إضافية لمتجر الاختبار','Additional test-store operations')}</summary>
    <p className="my-2 text-sm">{text('تغيّر هذه العمليات بيانات متجر الاختبار فقط. لا توجد تحويلات مصرفية خارجية.','Test-store records only. No external bank transfers.')}</p>
    {active.map(name=>{
      const Panel=panels[name];
      return <details key={name} className="border-t py-3" onToggle={e=>{if(e.currentTarget.open)setOpened(prev=>new Set(prev).add(name));}}>
        <summary className="cursor-pointer py-2 font-medium">{text(titles[name][0],titles[name][1])}</summary>
        {opened.has(name) && <Suspense fallback={<p role="status">{text('جارٍ التحميل','Loading')}</p>}>
          {name==='preturn' ? <panels.preturn enabled bankEnabled={granted.data.includes('bank') && (isAdmin || p.accountingManage)} /> : name==='freight' ? <panels.freight access={{canView:true,canManage:isAdmin || (p.accountingManage && p.purchasesManage)}} /> : <Panel />}
        </Suspense>}
      </details>;
    })}
  </details>;
}
