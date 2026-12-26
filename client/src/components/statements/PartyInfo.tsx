import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { words, type Lang } from "./words";
import { PartyEditor } from "./PartyEditor";
import { PartyRemoval } from "./PartyRemoval";
import PartyFinancePanel from "@/components/v2/party";
import type { PartyCard } from "../../../../server/partyBrowse";
import type { Card } from "../../../../server/statementDirectory";
export function PartyInfo({
  item,
  lang,
  related,
  close,
  initialManage = false,
  linksReady = true,
}: {
  item: PartyCard;
  lang: Lang;
  related: Card[];
  close: () => void;
  initialManage?: boolean;
  linksReady?: boolean;
}) {
  const t = words(lang);
  const { permissions: a } = usePermissions();
  const utils = trpc.useUtils();
  const [cleared, clearDetail] = useState(false);
  const [offset, page] = useState(0);
  const [financePending,setFinancePending] = useState(false);
  const detail = trpc.partyDirectory.detail.useQuery(
    { key: item.key, offset },
    { retry: false, refetchOnMount: "always", enabled: !cleared },
  );
  const [mode, select] = useState<
    "note" | "reference" | "expense" | "edit" | "customer" | "supplier" | "employee" | "delivery" | "manage" | "none"
  >(initialManage && a.accountingManage && item.kind === "party" ? "manage" : "none");
  const [q, query] = useState(""),
    [search, setSearch] = useState(""),
    [note, setNote] = useState(""),
    [pos, seek] = useState(0),
    [error, report] = useState("");
  const [target, choose] = useState<{ key: string; name: string } | null>(null);
  useEffect(() => {
    const h = setTimeout(() => setSearch(q), 240);
    return () => clearTimeout(h);
  }, [q]);
  const options = trpc.partyDirectory.expenseOptions.useQuery(
    { q: search, offset: pos },
    { enabled: mode === "expense", retry: false },
  );
  const sources = trpc.partyBrowse.list.useQuery(
    {
      filter: mode === "supplier" || mode === "employee" || mode === "delivery" ? mode : "customer",
      q: search,
      offset: pos,
    },
    {
      enabled: ["customer", "supplier", "employee", "delivery"].includes(mode) && !!search.trim(),
      retry: false,
    },
  );
  const link = trpc.partyDirectory.link.useMutation({ retry: false }),
    unlink = trpc.partyDirectory.unlink.useMutation({ retry: false }),
    attach = trpc.partyDirectory.attach.useMutation({ retry: false }),
    detach = trpc.partyDirectory.detachExpense.useMutation({ retry: false });
  const busy = [link, unlink, attach, detach].some((x) => x.isPending);
  const d = detail.data;
  const p = d?.profile;
  function switchMode(v: typeof mode) {
    if(financePending)return;
    select(v);
    report("");
    choose(null);
    setNote("");
    query("");
    setSearch("");
    seek(0);
  }
  function refresh(exit = false) {
    void utils.partyDirectory.detail.invalidate();
    void utils.partyDirectory.expenseOptions.invalidate();
    void utils.partyBrowse.invalidate();
    if (exit) close();
    else {
      page(0);
      switchMode("none");
    }
  }
  function accountChanged() {
    // Hide locally before invalidation, even if an embedding host does not
    // unmount immediately. Existing PartyPanel.close clears Hub selection.
    clearDetail(true);
    switchMode("none");
    close();
    void utils.partyDirectory.invalidate();
    void utils.partyBrowse.invalidate();
    void utils.statementDirectory.invalidate();
    void utils.partyVouchers.invalidate();
    void utils.unified.invalidate();
  }
  function financeCommitted() {
    // Keep this panel mounted while its receipt is resolved. Refresh other
    // readers, not detail (whose fetching branch would discard the draft).
    void utils.statementDirectory.invalidate();
    void utils.partyBrowse.invalidate();
    void utils.unified.invalidate();
    void utils.customerView.invalidate();
  }
  async function act(fn: () => Promise<unknown>, exit = false) {
    if (busy) return;
    report("");
    try {
      await fn();
      refresh(exit);
    } catch (e) {
      const msg = (e as Error).message;
      report(
        msg === "ACTIVE_VOUCHER"
          ? t(
              "يوجد سند فعّال على الحساب، لا يمكن أرشفته.",
              "An active voucher prevents archiving.",
              "وەصڵی چالاک ڕێگری دەکات.",
            )
          : msg === "ACTIVE_ROLE"
            ? t(
                "افصل عرض الصفات المرتبطة قبل الأرشفة.",
                "Unlink roles before archiving.",
                "پێش ئەرشیف بەستەرەکان بکەرەوە",
              )
            : t(
                "تعذّر تأكيد التحديث. راجع السجل أو الارتباط وحدّث الصفحة.",
                "Update not confirmed. Review the record and refresh.",
                "گۆڕانکاری پشتڕاست نەکرایەوە",
              ),
      );
    }
  }
  if (cleared) return <p role="status">{t("تم تحديث حالة الحساب. أعد فتحه لعرض بياناته الحالية.", "Account state updated. Reopen it for current details.", "دۆخی هەژمار نوێ کرایەوە؛ بۆ وردەکاری ئێستا دووبارە بیکەرەوە.")}</p>;
  if (detail.isError || (d && d.key !== item.key))
    return (
      <p role="alert">
        {t(
          "تعذّر التحقق من الهوية",
          "Identity unavailable",
          "ناسنامە پشتڕاست نەکرایەوە",
        )}
      </p>
    );
  if (!d || detail.isFetching) return <p role="status">…</p>;
  const can = d.admin && !p?.archived;
  const labels = {
    note: t("ملاحظة", "Note", "تێبینی"),
    reference: t("مرجع مستند", "Document reference", "ژمارەی بەڵگە"),
    expense: t("ربط مصروف", "Link expense", "بەستنی خەرجی"),
    edit: t("تعديل", "Edit", "دەستکاری"),
    customer: t("ربط زبون", "Link customer", "بەستنی کڕیار"),
    supplier: t("ربط مورد", "Link supplier", "بەستنی دابینکەر"),
    employee: t("ربط موظف / فني داخلي", "Link employee / internal technician", "بەستنی فەرمانبەر"),
    delivery: t("ربط شركة توصيل", "Link delivery company", "بەستنی کۆمپانیای گەیاندن"),
    manage: t("إدارة الحساب", "Manage account", "بەڕێوەبردنی هەژمار"),
    none: t("رجوع", "Back", "گەڕانەوە"),
  };
  const ops = {
    create: t("إنشاء", "Created", "دروستکرا"),
    edit: labels.edit,
    archive: t("أرشفة", "Archive", "ئەرشیف"),
    restore: t("استرجاع", "Restore", "گەڕاندنەوە"),
    link: t("ربط صفة", "Role linked", "بەستن"),
    unlink: t("فصل صفة", "Role unlinked", "جیاکردنەوە"),
    note: labels.note,
    reference: labels.reference,
    expense: labels.expense,
    detach: t("فصل مصروف", "Expense unlinked", "جیاکردنەوەی خەرجی"),
    remove_empty: t("إزالة قابلة للاسترجاع", "Reversible removal", "لابردنی گەڕاندنەوەپذیر"),
    removal_receipt: t("حفظ منع إعادة طلب الإنشاء", "Creation replay fence retained", "پاراستنی ڕێگری لە دووبارە دروستکردن"),
  };
  const linking = ["customer", "supplier", "employee", "delivery"].includes(mode);
  const rolePermission = (kind: string) => kind === "customer" ? a.salesAdd : kind === "supplier" ? a.suppliersManage && a.suppliersView && a.purchasesView : kind === "delivery" ? p?.kind === "company" && a.salesView && a.salesAdd : a.hrEmployeesManage && a.hrEmployeesView && a.hrPayrollView && a.hrAdvancesView && a.hrRewardsView;
  const more =
    mode === "expense" ? (options.data?.length ?? 0) > 20 : sources.data?.more;
  const step = mode === "expense" ? 20 : 48;
  return (
    <div className="pc-form">
      <b>{d.name}</b>
      <small dir="auto">
        {[p?.category, p?.code, p?.phone, p?.address, p?.note]
          .filter(Boolean)
          .join(" · ")}
      </small>
      {item.kind === "party" && p && !p.archived && mode === "none" && a.accountingView && (
        <><a href={`/account-statements?partyStatement=${encodeURIComponent(p.id)}`}>فتح كشف الطرف الموحد</a><PartyFinancePanel normal key={p.id} partyId={p.id} partyName={d.name} onCommitted={financeCommitted} onUnresolved={setFinancePending} /></>
      )}
      {p && linksReady && !p.archived && mode === "none" && !related.some(x => x.kind === "customer") && (
        <p className="pc-link-help">
          {can && a.salesAdd ? t(
            "لربط ملف زبون موجود، اختر «ربط زبون»، ابحث عن الملف باسمه أو هاتفه أو رمزه، ثم تحقق من الهوية وأكد الربط. لا تنشئ ملفًا آخر لنفس الشخص. الربط يجمع العرض فقط ولا ينقل الحركات أو الأرصدة.",
            "To use an existing customer profile, choose ‘Link customer’, search by name, phone or code, verify the identity and confirm. Do not create another profile for the same person. Linking combines the display only; transactions and balances stay unchanged.",
            "بۆ بەستنی پڕۆفایلی کڕیارێکی هەبوو، «بەستنی کڕیار» هەڵبژێرە، بە ناو یان مۆبایل یان کۆد بگەڕێ، ناسنامە بپشکنە و بەستن پشتڕاست بکەرەوە. پڕۆفایلی تر بۆ هەمان کەس دروست مەکە. بەستن تەنیا پیشاندان کۆدەکاتەوە؛ مامەڵە و باڵانس ناگوازرێنەوە.",
          ) : t(
            "لربط ملف زبون موجود بهذا الشخص، اطلب من المسؤول المخوّل استخدام «ربط زبون» بعد التحقق من الهوية. لا حاجة لإنشاء ملف آخر.",
            "Ask an authorized manager to use ‘Link customer’ for this person’s existing customer profile after verifying the identity. No duplicate profile is needed.",
            "داوا لە بەڕێوەبەری ڕێپێدراو بکە دوای پشکنینی ناسنامە «بەستنی کڕیار» بۆ پڕۆفایلی هەبووی ئەم کەسە بەکاربهێنێت. پڕۆفایلی دووبارە پێویست نییە.",
          )}
        </p>
      )}
      <fieldset disabled={busy || financePending}>
        {error && (
          <div role="alert" className="pc-warn">
            {error}
          </div>
        )}
        {mode === "none" && d.admin && (
          <div className="pc-actions">
            {can &&
              (
                [
                  "note",
                  "reference",
                  "expense",
                  "edit",
                  "customer",
                  "supplier",
                  "employee",
                  "delivery",
                ] as const
              )
                .filter(
                  (k) =>
                    !["edit", "customer", "supplier", "employee", "delivery"].includes(k) ||
                    (!!p &&
                      (k === "edit" ||
                        (linksReady && rolePermission(k) &&
                          !related.some((x) => x.kind === k)))),
                )
                .map((k) => (
                  <button type="button" key={k} onClick={() => switchMode(k)}>
                    {labels[k]}
                  </button>
                ))}
            {p && a.accountingManage && (
              <button
                type="button"
                onClick={() => switchMode("manage")}
              >
                {labels.manage}
              </button>
            )}
          </div>
        )}
        {p &&
          mode === "none" &&
          related
            .filter((x) => ["customer", "supplier", "employee", "delivery"].includes(x.kind))
            .map((x) => (
              <div className="pc-row" key={`${x.kind}:${x.id}`}>
                <b>
                  {x.name} · {x.code}
                </b>
                {can &&
                  rolePermission(x.kind) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              "فصل العرض فقط دون تغيير الملف أو الرصيد؟",
                              "Unlink display only, without changing the record?",
                              "تەنیا پیشاندان جیا بکرێتەوە؟",
                            ),
                          )
                        )
                          void act(() =>
                            unlink.mutateAsync({
                              id: p.id,
                              version: p.version,
                              sourceKey: x.kind + ":" + x.id,
                              confirmed: true,
                            }),
                          );
                      }}
                    >
                      {ops.unlink}
                    </button>
                  )}
              </div>
            ))}
        {mode !== "none" && mode !== "manage" && (
          <button type="button" onClick={() => switchMode("none")}>
            {labels.none}
          </button>
        )}
        {mode === "manage" && p && d.admin && a.accountingManage && (
          <PartyRemoval key={`${p.id}:${p.version}`} profile={p} lang={lang}
            done={accountChanged} cancel={() => switchMode("none")} />
        )}
        {mode === "edit" && p && (
          <PartyEditor lang={lang} profile={p} done={() => refresh(true)} />
        )}
        {(linking || mode === "expense") && (
          <>
            {linking && <p className="pc-link-help">{t(
              "ابحث عن ملف موجود واختره، ثم راجع الاسم والرمز قبل تأكيد الربط. تشابه الاسم أو الهاتف وحده لا يثبت أنهما لنفس الشخص.",
              "Search for and select an existing profile, then check its name and code before confirming the link. A matching name or phone alone does not prove identity.",
              "بۆ پڕۆفایلێکی هەبوو بگەڕێ و هەڵیبژێرە، پاشان ناو و کۆد پێش پشتڕاستکردنەوە بپشکنە. ناو یان مۆبایلی هاوشێوە بە تەنیا ناسنامە پشتڕاست ناکاتەوە.",
            )}</p>}
            <label>
              {labels[mode]}
              <input
                maxLength={100}
                placeholder={t("بحث", "Search", "گەڕان")}
                value={q}
                onChange={(e) => {
                  query(e.target.value);
                  choose(null);
                  seek(0);
                }}
              />
            </label>
            {q === search && (
              <div className="pc-choices">
                {mode === "expense"
                  ? options.data?.slice(0, 20).map((x) => {
                      const name = [
                        x.date,
                        x.label || x.category,
                        x.reference,
                        x.iqd ? x.iqd + " IQD" : "",
                        Number(x.usd) ? x.usd + " USD" : "",
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <button
                          key={x.id}
                          type="button"
                          aria-pressed={target?.key === x.id}
                          onClick={() => choose({ key: x.id, name })}
                        >
                          {name}
                        </button>
                      );
                    })
                  : search.trim() &&
                    sources.data?.items
                      .filter((x) => x.kind === mode && !x.review)
                      .map((x) => (
                        <button
                          key={x.key}
                          type="button"
                          aria-pressed={target?.key === x.key}
                          onClick={() => choose(x)}
                        >
                          {x.name} · {x.code}
                        </button>
                      ))}
                {(mode === "expense" ? options.isError : sources.isError) && (
                  <p role="alert">
                    {t(
                      "تعذّر البحث",
                      "Search unavailable",
                      "گەڕان بەردەست نییە",
                    )}
                  </p>
                )}
                {(mode === "expense"
                  ? options.data?.length === 0
                  : !!search.trim() &&
                    sources.data?.items.filter(
                      (x) => x.kind === mode && !x.review,
                    ).length === 0) && (
                  <small>
                    {t(
                      "لا توجد نتائج متاحة للربط",
                      "No available matches",
                      "ئەنجام نییە",
                    )}
                  </small>
                )}
                {(more || pos > 0) && (
                  <div className="pc-actions">
                    <button disabled={!pos} onClick={() => seek(pos - step)}>
                      {t("السابق", "Previous", "پێشوو")}
                    </button>
                    <button disabled={!more} onClick={() => seek(pos + step)}>
                      {t("التالي", "Next", "دواتر")}
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
        {linking && target && p && (
          <div className="pc-warn">
            <b>
              {d.name} · <bdi>{p.code}</bdi> ↔ {target.name} · <bdi>{target.key}</bdi>
            </b>
            <p>
              {t(
                "أكد أن الملفين لنفس الطرف. الربط يجمع العرض فقط، ولا يدمج الرصيدين أو ينقل المعاملات.",
                "Confirm both profiles belong to one party. No balance or transaction is transferred.",
                "دڵنیابە هەردووکیان هەمان کەسن. باڵانس ناگوازرێتەوە.",
              )}
            </p>
            <button
              type="button"
              onClick={() =>
                void act(() =>
                  link.mutateAsync({
                    id: p.id,
                    version: p.version,
                    sourceKey: target.key,
                    expectedName: target.name,
                    confirmed: true,
                  }),
                )
              }
            >
              {t("تأكيد الربط", "Confirm link", "پشتڕاستکردنەوە")}
            </button>
          </div>
        )}
        {(mode === "note" || mode === "reference" || mode === "expense") && (
          <>
            <label>
              {mode === "reference" ? labels.reference : labels.note}
              <input
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <small>
              {t(
                "مرجع فقط، لا يسجّل مصروفاً أو دفعة جديدة.",
                "Reference only. No expense or payment will be posted.",
                "تەنیا بەڵگەیە، پارەدان تۆمار ناکرێت.",
              )}
            </small>
            <button
              className="pc-primary"
              type="button"
              disabled={mode === "expense" ? !target : !note.trim()}
              onClick={() =>
                void act(() =>
                  attach.mutateAsync({
                    key: item.key,
                    kind: mode,
                    sourceId: target?.key,
                    note,
                    requestId: crypto.randomUUID(),
                  }),
                )
              }
            >
              {t("حفظ", "Save", "پاشەکەوت")}
            </button>
          </>
        )}
      </fieldset>
      {mode === "none" && (
        <>
          <strong>
            {t(
              "المستندات والملاحظات",
              "References and notes",
              "بەڵگە و تێبینی",
            )}
          </strong>
          {!d.rows.length && (
            <small>
              {t("لا توجد مراجع مضافة", "No references yet", "بەڵگە نییە")}
            </small>
          )}
          {d.rows.map((x) => (
            <div className="pc-row" key={x.id}>
              <small>
                {x.date ||
                  new Date(x.createdAt).toLocaleDateString("en-GB", {
                    timeZone: "Asia/Baghdad",
                  })}{" "}
                · {ops[x.kind as keyof typeof ops]}
              </small>
              <span dir="auto">
                {x.description} {x.note}
              </span>
              {x.kind === "expense" && (
                <>
                  <bdi>
                    {x.iqd} IQD · {x.usd} USD
                  </bdi>
                  {can && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              "فصل المرجع فقط؟ لن يُحذف المصروف.",
                              "Unlink only? The expense will remain.",
                              "تەنیا بەستەرەکە بسڕدرێتەوە؟",
                            ),
                          )
                        )
                          void act(() =>
                            detach.mutateAsync({
                              key: item.key,
                              id: x.id,
                              confirmed: true,
                            }),
                          );
                      }}
                    >
                      {ops.detach}
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
          {d.log.length > 0 && (
            <details>
              <summary>
                {t("سجل التعديلات", "Change history", "مێژووی گۆڕانکاری")}
              </summary>
              {d.log.map((x) => (
                <div key={x.id} className="pc-row">
                  <b>
                    {ops[x.action as keyof typeof ops]} {x.changed.join(" · ")}
                  </b>
                  {x.reason && <span dir="auto">{x.reason}</span>}
                  <small>
                    <bdi>{x.actor}</bdi> •{" "}
                    {new Date(x.at).toLocaleString("en-GB", {
                      timeZone: "Asia/Baghdad",
                    })}
                  </small>
                </div>
              ))}
            </details>
          )}
          {(offset > 0 || d.more) && (
            <div className="pc-actions">
              <button disabled={!offset} onClick={() => page(offset - 30)}>
                {t("السابق", "Previous", "پێشوو")}
              </button>
              <button disabled={!d.more} onClick={() => page(offset + 30)}>
                {t("التالي", "Next", "دواتر")}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
