import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Star, X, Check, RotateCcw } from 'lucide-react';
import { useWorkspaceLanguage } from '@/contexts/WorkspaceLocale';
import type { NavItem } from '@/config/storeNavigation';
import { usePins, allowedPins, pinLimit } from './WorkspacePins';
import { getMilonAppHue } from '@/lib/milonAppHues';

export function CustomizeWorkspace({items,onSaved}:{items:NavItem[];onSaved:()=>void}) {
  const { text, locale, isRtl } = useWorkspaceLanguage();
  const { pins, save } = usePins();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const chosen = allowedPins(draft,items);
  if (!items.length) return null;
  return <Dialog.Root open={open} onOpenChange={next=>{if(next) setDraft(pins);setOpen(next);}}>
    <Dialog.Trigger className="studio-customize" type="button"><Star size={17} aria-hidden="true" fill={pins.length ? 'currentColor':'none'}/>{text('تخصيص','Customize')}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="studio-cover" />
      <Dialog.Content className="studio-editor" dir={isRtl?'rtl':'ltr'} lang={locale}>
        <div className="studio-editor-top">
          <Dialog.Title>{text('تخصيص مساحة العمل','Customize workspace')}</Dialog.Title>
          <Dialog.Close className="studio-close" aria-label={text('إغلاق','Close')}><X size={18} aria-hidden="true"/></Dialog.Close>
        </div>
        <Dialog.Description>{text('اختر حتى ٦ تطبيقات بترتيب ظهورها في المفضلة والشريط العلوي. يُحفظ اختيارك في هذا التبويب فقط.','Pick up to 6 apps in the order you want in Favorites and the top bar. Saved in this tab only.')}</Dialog.Description>
        <div className="studio-editor-count"><span role="status" aria-live="polite">{text('المفضلة','Favorites')} <bdi dir="ltr">{chosen.length} / {pinLimit}</bdi></span>
          <button type="button" disabled={!chosen.length} onClick={()=>setDraft([])}><RotateCcw size={15} aria-hidden="true"/>{text('إعادة الترتيب الأصلي','Restore defaults')}</button>
        </div>
        <div className="studio-options">
          {items.map(item=>{
            const Icon = item.icon;
            const i = chosen.indexOf(item.href);
            const name = text(item.label,item.labelEn || item.label);
            const disabled = i<0 && chosen.length>=pinLimit;
            return <button type="button" key={item.href} data-pin={item.href} aria-label={name} aria-pressed={i>=0} disabled={disabled} onClick={()=>setDraft(i>=0 ? chosen.filter(path=>path!==item.href) : [...chosen,item.href])}>
              <Icon size={20} aria-hidden="true" color={getMilonAppHue(item.href)} /><span>{name}</span><b aria-hidden="true">{i>=0 ? i+1 : ''}</b>
            </button>;
          })}
        </div>
        <div className="studio-actions">
          <button type="button" className="studio-save" onClick={()=>{save(chosen);onSaved();setOpen(false);}}><Check size={18} aria-hidden="true"/>{text('حفظ الترتيب','Save order')}</button>
          <Dialog.Close>{text('إلغاء','Cancel')}</Dialog.Close>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
