import { useEffect } from 'react';
import { useLocation } from 'wouter';
import { toast } from 'sonner';
import { installDesktopBridge } from '../lib/desktopBridge';
import { trpc } from '../lib/trpc';
import { sessionChangeStamp } from '../lib/sessionEvents';

export function DesktopSessionBridge({actor,store,owner,revision}:{actor:string;store:string;owner:boolean;revision:string}){
  const [,navigate]=useLocation();
  const utils=trpc.useUtils();
  useEffect(()=>{
    const stamp=sessionChangeStamp();
    const bridge=installDesktopBridge({
      webBuildId:import.meta.env.VITE_XM_WEB_BUILD_ID??null,
      currentHref:()=>window.location.href,navigate,
      getSession(){
        const data=utils.permissions.get.getData();
        if((!owner&&!data)||sessionChangeStamp()!==stamp)return null;
        const permissions=Object.fromEntries(Object.entries(data??{}).map(([name,value])=>[name,value===true]));
        return {key:JSON.stringify([store,actor,revision]),storeId:store,ready:true,isStoreAdmin:owner,permissions};
      },
      exportPortableBackup:()=>utils.client.backup.export.query(undefined),
      // No independent recovery service is exposed by this tRPC client. Never
      // adapt backup.import (partial, same-store) into a full desktop restore.
      onCompatibility(info){
        if(info.status==='upgrade-required')toast.warning(info.reason==='web-build'
          ?'معرّف بناء الواجهة غير متاح؛ أوامر سطح المكتب معطلة حتى إصدار حزمة متوافقة.'
          :`الغلاف والواجهة غير متوافقين. يلزم غلاف ${info.minimumShellVersion??'مدعوم'} وبروتوكول متوافق؛ التحديث يدوي.`);
      },
      onResult(result){
        if(result.status==='select-invoice-for-return')toast.info('اختر فاتورة البيع ثم افتح إجراء المرتجع.');
        else if(result.status==='denied')toast.error('لا تتوفر صلاحية تنفيذ هذا الأمر.');
        else if(result.status==='verifying-file')toast.info('جارٍ التحقق من ملف التصدير التشغيلي الجزئي.');
        else if(result.status==='unconfirmed')toast.warning('نتيجة الاستعادة غير مؤكدة. تحقق من إيصال الخادم والمصالحة قبل أي تكرار؛ لن يعيد التطبيق إرسالها تلقائياً.');
        else if(result.status==='failed'||result.error)toast.error('تعذر تأكيد العملية على سطح المكتب.');
        else if(result.status==='completed'&&result.operation==='portable-backup'&&result.verified==='file-readback')toast.success('تم حفظ ملف التصدير الجزئي والتحقق من قراءته. هذا ليس نسخة استعادة كاملة.');
        else if(result.status==='completed'&&result.operation==='independent-restore'&&result.verified==='independent-reconciliation')toast.success('اكتملت الاستعادة والمصالحة في الوجهة المستقلة؛ لم تتغير قاعدة المتجر الحالية.');
        else if(result.operation==='print'&&result.status==='submitted')toast.info('قبل النظام طلب الطباعة؛ تحقق من خروج المستند من الطابعة.');
      },
    });
    return ()=>bridge.dispose();
  },[actor,store,owner,revision,navigate,utils]);
  return null;
}
