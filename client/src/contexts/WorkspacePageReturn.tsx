import { createContext, useContext } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useWorkspaceLanguage } from './WorkspaceLocale';

export const PageReturnContext = createContext<null | (() => void)>(null);

/** Rendered once by AppLayout's persistent rail, never by route page headers. */
export function PageReturnButton() {
  const goBack = useContext(PageReturnContext);
  const { isRtl, text } = useWorkspaceLanguage();
  if (!goBack) return null;
  const Arrow = isRtl ? ArrowRight : ArrowLeft;
  const label = text('العودة إلى الصفحة السابقة', 'Back to previous page');
  return <button type="button" className="xm-page-return print:hidden" dir={isRtl ? 'rtl' : 'ltr'} onClick={goBack} aria-label={label} title={label}><Arrow size={16} strokeWidth={1.8} aria-hidden="true" /><span>{text('رجوع', 'Back')}</span></button>;
}
