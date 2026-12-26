import { useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { words, type Lang } from "./words";

type Profile = { id: string; code: string; name: string; version: number; archived: boolean };
export function PartyRemoval({ profile, lang, done, cancel }: {
  profile: Profile; lang: Lang; done: () => void; cancel: () => void;
}) {
  const t = words(lang);
  const identity = { id: profile.id, code: profile.code, version: profile.version };
  const review = trpc.partyDirectory.removalReview.useQuery(identity, {
    retry: false, staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: true,
  });
  const remove = trpc.partyDirectory.removeEmpty.useMutation({ retry: false });
  const archive = trpc.partyDirectory.archive.useMutation({ retry: false });
  const [action, pick] = useState<"archive" | "remove">("archive");
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [confirmed, confirm] = useState(false);
  const [error, report] = useState("");
  const lock = useRef(false);
  const busy = remove.isPending || archive.isPending;
  const data = review.data;
  const verified = !review.isFetching && !review.isError && data?.id === profile.id &&
    data.code === profile.code && data.version === profile.version;
  const blockers: Record<string, string> = {
    ALREADY_ARCHIVED: t("الحساب مؤرشف بالفعل؛ يمكنك استرجاعه فقط.", "Already archived; restore is available.", "هەژمارەکە ئەرشیف کراوە؛ دەتوانرێت بگەڕێندرێتەوە."),
    LINKAGE: t("الحساب مرتبط بملف آخر، وليس حساباً مستقلاً.", "This is not an independent account: a link exists.", "هەژمارەکە سەربەخۆ نییە؛ بەستەرێک هەیە."),
    VOUCHERS: t("يوجد سجل سندات، حتى لو عُكست أو أصبح الرصيد صفراً.", "Voucher history exists, even if reversed or fully settled.", "مێژووی وەصڵ هەیە، تەنانەت ئەگەر پێچەوانە یان یەکلایی کرابێتەوە."),
    DOCUMENTS: t("توجد مستندات أو مراجع أو ملاحظات مسجّلة على الحساب.", "Documents, references or recorded notes exist.", "بەڵگە یان سەرچاوە یان تێبینی تۆمارکراو هەیە."),
    TRANSACTIONS: t("توجد حركة أو معاملة سابقة أو هوية مالية محتملة؛ التسوية أو الإلغاء لا يجعلان الحساب غير مستخدم.", "A transaction or possible financial identity exists; settlement or cancellation does not mean unused.", "مامەڵە یان ناسنامەی دارایی ئەگەری هەیە؛ یەکلاییکردنەوە بە واتای بەکارنەهێنان نییە."),
    IDENTITY_UNCERTAIN: t("لا يمكن إثبات استقلال الحساب عن ملفات موجودة. راجع الهوية دون فصل أو دمج.", "Independence from existing profiles cannot be proven. Review identity; do not detach or merge.", "سەربەخۆیی لە فایلەکانی تر پشتڕاست ناکرێتەوە؛ ناسنامە بپشکنە، بەبێ جیاکردنەوە یان یەکخستن."),
    HISTORY_USED: t("يسجّل التاريخ استعمالاً سابقاً أو تعديلاً؛ إزالة الارتباط أو المرجع لاحقاً لا تسمح بالإزالة.", "History records prior use or an edit; later unlinking does not permit removal.", "مێژوو بەکارهێنان یان دەستکاری پێشوو تۆمار دەکات؛ لابردنی بەستەر ڕێگە بە لابردن نادات."),
    HISTORY_UNPROVEN: t("أدلة الإنشاء أو اكتمال التاريخ غير كافية، بما فيها الحسابات القديمة. الإزالة مرفوضة احتياطياً؛ تبقى الأرشفة متاحة وفق ضوابطها.", "Creation or complete-history evidence is insufficient, including legacy accounts. Removal is refused; normal archive guards still apply.", "بەڵگەی دروستکردن یان تەواوی مێژوو بەس نییە، لەوانە هەژمارە کۆنەکان؛ لابردن ڕەت دەکرێتەوە، ئەرشیف بە مەرجەکانی خۆی بەردەستە."),
    EVIDENCE_UNAVAILABLE: t("تعذّر قراءة جميع الأدلة المطلوبة. لا يمكن الإزالة دون التحقق الكامل.", "Required evidence could not all be read. Removal requires complete verification.", "هەموو بەڵگە پێویستەکان نەخوێندرانەوە؛ لابردن پێویستی بە پشکنینی تەواو هەیە."),
    ACTIVE_ROLE: t("يوجد ارتباط فعّال يمنع الأرشفة. لا تفصل الملفات لمجرد تجاوز الحماية.", "An active role blocks archiving. Do not detach profiles to bypass this guard.", "بەستەری چالاک ڕێگری لە ئەرشیف دەکات؛ بۆ تێپەڕاندنی پاراستن بەستەر مەکەرەوە."),
    ACTIVE_VOUCHER: t("يوجد سند فعّال يمنع الأرشفة. لن تُلغى أي حركة مالية هنا.", "An active voucher blocks archiving. No financial movement will be cancelled here.", "وەصڵی چالاک ڕێگری لە ئەرشیف دەکات؛ هیچ مامەڵەی دارایی لێرە هەڵناوەشێتەوە."),
  };
  const allowed = verified && (action === "remove" ? data.removal.allowed : data.archive.allowed);
  const ready = allowed && code === profile.code && confirmed && reason.trim().length >= 3 &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(reason);
  async function submit() {
    if (!ready || lock.current) return;
    lock.current = true;
    report("");
    try {
      const input = { ...identity, reason: reason.trim(), confirmed: true as const };
      if (action === "remove") await remove.mutateAsync(input);
      else await archive.mutateAsync({ ...input, archived: !profile.archived });
      done();
    } catch {
      report(t("لم يتأكد التحديث. قد تكون البيانات تغيّرت أو فُقد الاتصال؛ أعد فتح الحساب للتحقق من حالته قبل محاولة جديدة.",
        "Update not confirmed. Data may have changed or the connection was lost. Reopen the account to verify its state before retrying.",
        "گۆڕانکاری پشتڕاست نەکرایەوە؛ لەوانەیە داتا گۆڕابێت یان پەیوەندی پچڕابێت. پێش هەوڵێکی تر هەژمارەکە بکەرەوە و بپشکنە."));
      confirm(false);
      setCode("");
      void review.refetch();
    } finally { lock.current = false; }
  }
  return <section className="pc-form" aria-label={t("إدارة الحساب", "Manage account", "بەڕێوەبردنی هەژمار")} dir={lang === "en" ? "ltr" : "rtl"}>
    <strong>{t("إدارة الحساب", "Manage account", "بەڕێوەبردنی هەژمار")}</strong>
    <p dir="auto">{profile.name} · <bdi>{profile.code}</bdi></p>
    <p>{t("الأرشفة توقف استخدام الحساب وتُبقي سجله. الإزالة هنا مخصّصة لحساب مستقل فارغ أُنشئ بالخطأ، وهي إزالة قابلة للاسترجاع عبر الأرشيف وليست حذفاً نهائياً؛ تبقى البيانات وسجل التدقيق محفوظة.",
      "Archive stops use and keeps history. Removal is only for an unused independent account created by mistake. It is reversible through Archived accounts, not permanent deletion; data and audit history remain.",
      "ئەرشیف بەکارهێنان ڕادەگرێت و مێژوو دەپارێزێت. لابردن تەنیا بۆ هەژمارێکی سەربەخۆ و بەکارنەهاتووە کە بە هەڵە دروستکراوە؛ لە ئەرشیفەوە دەگەڕێتەوە و سڕینەوەی هەمیشەیی نییە، داتا و مێژوو دەمێننەوە.")}</p>
    {verified && data.removal.removed && <p role="status">{t("هذا الحساب أُزيل قابلاً للاسترجاع؛ يمكنك استرجاعه مع ذكر السبب.", "This account was reversibly removed. Restore it with a reason.", "ئەم هەژمارە بە شێوەی گەڕاندنەوەپذیر لابراوە؛ بە هۆکارێک بیگەڕێنەوە.")}</p>}
    {review.isFetching && <p role="status">{t("جارٍ التحقق من الارتباطات والتاريخ…", "Checking links and history…", "پشکنینی بەستەر و مێژوو…")}</p>}
    {!review.isFetching && !verified && <p className="pc-warn" role="alert">{t("تعذّر التحقق أو تغيّرت نسخة الحساب. أغلق التفاصيل وأعد فتحها.", "Verification failed or the account version changed. Close and reopen details.", "پشکنین سەرکەوتوو نەبوو یان وەشانی هەژمار گۆڕاوە؛ وردەکاری دابخە و دووبارە بکەرەوە.")}</p>}
    {verified && !profile.archived && <>
      <strong>{t("لماذا قد تُمنع الإزالة؟", "Removal eligibility", "مەرجەکانی لابردن")}</strong>
      {data.removal.reasons.length ? <ul className="pc-warn">{data.removal.reasons.map(reason => <li key={reason}>{blockers[reason]}</li>)}</ul> :
        <p>{t("لم يظهر استعمال أو ارتباط في الأدلة المتاحة؛ سيُعاد التحقق داخل معاملة الحفظ.", "No use or links found in verified evidence. Checks run again inside the save transaction.", "لە بەڵگە پشتڕاستکراوەکاندا بەکارهێنان یان بەستەر نەبینرا؛ لە کاتی پاشەکەوتدا دووبارە پشکنین دەکرێت.")}</p>}
    </>}
    {verified && data.archive.reasons.length > 0 && <ul className="pc-warn">{data.archive.reasons.map(reason => <li key={reason}>{blockers[reason]}</li>)}</ul>}
    <fieldset disabled={busy || !verified}>
      <label>{t("الإجراء", "Action", "کردار")}
        <select value={action} onChange={e => { pick(e.target.value as typeof action); confirm(false); setCode(""); report(""); }}>
          <option value="archive">{profile.archived ? t("استرجاع الحساب", "Restore account", "گەڕاندنەوەی هەژمار") : t("أرشفة الحساب", "Archive account", "ئەرشیفکردنی هەژمار")}</option>
          {!profile.archived && <option value="remove" disabled={!data?.removal.allowed}>{t("إزالة حساب فارغ أُنشئ بالخطأ — قابلة للاسترجاع", "Remove empty account created by mistake — reversible", "لابردنی هەژماری بەتاڵی بە هەڵە دروستکراو — گەڕاندنەوەپذیر")}</option>}
        </select>
      </label>
      {allowed && <>
        <label>{t("السبب • مطلوب ويُحفظ في سجل التدقيق", "Reason · required and audited", "هۆکار • پێویستە و تۆمار دەکرێت")}
          <textarea value={reason} maxLength={500} minLength={3} onChange={e => { setReason(e.target.value); confirm(false); }} />
        </label>
        <label>{t("اكتب رمز الحساب كاملاً للتأكيد", "Type the complete account code to confirm", "بۆ پشتڕاستکردنەوە کۆدی تەواوی هەژمار بنووسە")}
          <input dir="ltr" autoComplete="off" spellCheck={false} maxLength={40} value={code} onChange={e => { setCode(e.target.value); confirm(false); }} />
        </label>
        <label><input type="checkbox" checked={confirmed} onChange={e => confirm(e.target.checked)} />
          {action === "remove" ? t("أؤكد أنه حساب مستقل غير مستخدم أُنشئ بالخطأ، وأفهم أن الإزالة قابلة للاسترجاع وليست محواً للبيانات.",
            "I confirm this is an unused independent account created by mistake; removal is reversible and does not erase data.",
            "پشتڕاست دەکەمەوە هەژمارێکی سەربەخۆ و بەکارنەهاتووە و بە هەڵە دروستکراوە؛ لابردن گەڕاندنەوەپذیرە و داتا ناسڕێتەوە.") :
            t("أؤكد تغيير حالة الحساب فقط دون حذف أو إلغاء أو نقل أي رصيد أو حركة.", "I confirm only the account state changes; no balance or transaction is deleted, cancelled or transferred.", "تەنیا دۆخی هەژمار دەگۆڕم؛ هیچ باڵانس یان مامەڵەیەک ناسڕدرێتەوە، هەڵناوەشێتەوە یان ناگوازرێتەوە.")}
        </label>
        <button type="button" className="pc-primary" disabled={!ready || busy} onClick={() => void submit()}>
          {busy ? "…" : action === "remove" ? t("تأكيد الإزالة القابلة للاسترجاع", "Confirm reversible removal", "پشتڕاستکردنەوەی لابردنی گەڕاندنەوەپذیر") :
            profile.archived ? t("تأكيد الاسترجاع", "Confirm restore", "پشتڕاستکردنەوەی گەڕاندنەوە") : t("تأكيد الأرشفة", "Confirm archive", "پشتڕاستکردنەوەی ئەرشیف")}
        </button>
      </>}
    </fieldset>
    {error && <p className="pc-warn" role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={cancel}>{t("رجوع دون تغيير", "Back without changes", "گەڕانەوە بەبێ گۆڕانکاری")}</button>
  </section>;
}
