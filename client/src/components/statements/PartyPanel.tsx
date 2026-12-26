import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import type { PartyCard } from "../../../../server/partyBrowse";
import type { Card } from "../../../../server/statementDirectory";
import { StatementBody } from "./StatementBody";
import { PartyInfo } from "./PartyInfo";
import { PartyVouchers } from "./PartyVouchers";
import { words, type Lang } from "./words";
export function PartyPanel({
  item,
  lang,
  compact,
  close,
  filter,
  manage = false,
  onOpenStatement,
  onLinkedCustomer,
}: {
  item: PartyCard;
  lang: Lang;
  compact: boolean;
  close: () => void;
  filter: string;
  manage?: boolean;
  onOpenStatement?: () => void;
  onLinkedCustomer?: (customerKey: string) => void;
}) {
  const t = words(lang);
  const native = item.kind !== "party";
  const verified =
    /^(customer|supplier|party|employee|delivery):[A-Za-z0-9_-]{1,64}$/.test(
      item.key,
    ) && !item.legacyName;
  const canRel =
    verified && (item.kind === "party" || item.kind === "customer");
  const related = trpc.partyBrowse.related.useQuery(
    { key: item.key },
    { enabled: canRel, retry: false, refetchOnMount: "always" },
  );
  const linksReady = canRel && !!related.data && !related.isError && !related.isFetching && !related.isPlaceholderData;
  const records = linksReady ? related.data!.items : [];
  const roles = records.filter(
    (x) => ["customer", "supplier", "employee", "delivery"].includes(x.kind),
  );
  const notifiedLink = useRef("");
  const customerLinks = roles.filter(x => x.kind === "customer");
  const customerKey = !native && !item.archived && customerLinks.length === 1 ? `customer:${customerLinks[0].id}` : "";
  useEffect(() => {
    if (!customerKey || !onLinkedCustomer || notifiedLink.current === customerKey) return;
    notifiedLink.current = customerKey;
    onLinkedCustomer(customerKey);
  }, [customerKey, onLinkedCustomer]);
  const [role, setRole] = useState("");
  const source = roles.find((c) => `${c.kind}:${c.id}` === role);
  const [view, set] = useState<"statement" | "related" | "info" | "vouchers">(
    manage || !native ? "info" : canRel && ["debt", "maintenance", "installment"].includes(filter)
      ? "related"
      : native
        ? "statement"
        : "info",
  );
  const [record, pick] = useState("");
  const [claimsOnly, setClaimsOnly] = useState(false);
  const homeAction = useRef<HTMLButtonElement>(null);
  function returnToProfile() {
    setRole("");
    setClaimsOnly(false);
    set("info");
    pick("");
    requestAnimationFrame(() => homeAction.current?.focus({ preventScroll: true }));
  }
  const claims = records.filter(r => r.kind === "debt" || r.kind === "installment");
  const selected = records.find((c) => c.kind + ":" + c.id === record);
  const own: Card | null =
    item.kind === "party" || item.key.startsWith("customer:orphan:")
      ? null
      : {
          ...item,
          kind: item.kind,
          id: item.key.slice(item.kind.length + 1),
          metric: item.metric === "due" ? "debts" : item.metric,
        };
  const card = source ?? own;
  const scoped: PartyCard = source ? { ...source, key: role } : item;
  const label = {
    statement: t("الكشف", "Statement", "کەشف"),
    related: t("الحركات المرتبطة", "Linked records", "تۆمارە بەستراوەکان"),
    info: t("الملف والمستندات", "Profile & references", "فایل و بەڵگە"),
    vouchers: t("سندات نقدية مستقلة", "Independent cash vouchers", "پسووڵەی نەقدیی سەربەخۆ"),
  };
  const kinds = {
    customer: t("زبون", "Customer", "کڕیار"),
    supplier: t("مورد", "Supplier", "دابینکەر"),
    debt: t("دين", "Debt", "قەرز"),
    installment: t("قسط", "Contract", "قیست"),
    maintenance: t("صيانة", "Repair", "چاککردنەوە"),
    employee: t("موظف", "Employee", "فەرمانبەر"),
    delivery: t("توصيل", "Delivery", "گەیاندن"),
  };
  if (!verified)
    return own ? (
      <StatementBody card={own} lang={lang} compact={compact} />
    ) : (
      <p className="pc-warn">
        {t(
          "الرابط غير صالح. راجع السجل الأصلي قبل اعتماد الحساب.",
          "Invalid link. Review the original record.",
          "بەستەر هەڵەیە، تۆمارەکە بپشکنە.",
        )}
      </p>
    );
  const tabs = [
    ...(card ? ["statement" as const] : []),
    ...(canRel ? ["related" as const] : []),
    "info",
    "vouchers",
  ] as const;
  const unavailable = canRel && related.isError;
  const atProfile = view === "info" && !role;
  const profileLinks = !!roles.length && !unavailable && (
    <div className="pc-actions">
      {native && <button type="button" aria-pressed={!role} onClick={returnToProfile}>
        {t("الحساب الأساسي", "Main profile", "هەژماری سەرەکی")}
      </button>}
      {roles.map((x) => (
        <button key={`${x.kind}:${x.id}`} type="button" aria-pressed={source === x}
          onClick={() => {
            setRole(x.kind + ":" + x.id);
            setClaimsOnly(false);
            set("statement");
            pick("");
          }}>
          {kinds[x.kind]} · {x.name}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <div className="pc-context">
        <b dir="auto">{item.name}</b>
        <small dir="ltr">{item.code}</small>
      </div>
      {!native && (
        <div className="pc-profile-actions pc-actions">
          {!atProfile ? <button type="button" data-profile-back="" onClick={returnToProfile}>
            {t("رجوع إلى الملف", "Back to profile", "گەڕانەوە بۆ پڕۆفایل")}
          </button> : <>
            {onOpenStatement && <button type="button" ref={homeAction} className="pc-profile-statement" data-account-statement="" onClick={onOpenStatement}>
              {t("الكشف الشامل للحساب", "Comprehensive account statement", "کەشفی گشتیی هەژمار")}
            </button>}
            <button type="button" ref={onOpenStatement ? undefined : homeAction} onClick={() => { set("related"); pick(""); setClaimsOnly(false); }}>
              {label.related}
            </button>
            <button type="button" onClick={() => { set("vouchers"); pick(""); setClaimsOnly(false); }}>
              {label.vouchers}
            </button>
          </>}
        </div>
      )}
      {unavailable && (
        <p className="pc-warn" role="alert">
          {t(
            "تعذّر تحميل السجلات المرتبطة",
            "Linked records unavailable",
            "تۆمارەکان بەردەست نین",
          )}{" "}
          <button onClick={() => void related.refetch()}>
            {t("إعادة المحاولة", "Retry", "دووبارە")}
          </button>
        </p>
      )}
      {native ? profileLinks : profileLinks && <details className="pc-profile-links">
        <summary>{t("الملفات المرتبطة ومستنداتها التاريخية", "Linked profiles & historical references", "پڕۆفایلە بەستراوەکان و بەڵگە مێژووییەکانیان")}</summary>
        {profileLinks}
      </details>}
      {(native || !!role) && <div className="pc-tabs">
        {tabs.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={view === k}
            onClick={() => {
              setClaimsOnly(false);
              set(k);
              pick("");
            }}
          >
            {label[k]}
          </button>
        ))}
      </div>}
      {role && (!source || unavailable) ? (
        <p role="alert">
          {t(
            "راجع الارتباط من الحساب الأساسي",
            "Review the link from the main profile",
            "بەستەرەکە بپشکنە",
          )}
        </p>
      ) : view === "info" ? (
        <PartyInfo
          key={scoped.key}
          lang={lang}
          item={scoped}
          initialManage={manage && !role}
          close={close}
          related={source || unavailable ? [] : records}
          linksReady={!canRel || linksReady}
        />
      ) : view === "vouchers" ? (
        <PartyVouchers
          key={scoped.key}
          lang={lang}
          name={scoped.name}
          partyKey={scoped.key}
          showClaims={canRel && (!role || source?.kind === "customer") && claims.length ? () => {
            pick("");
            setClaimsOnly(true);
            set("related");
          } : undefined}
        />
      ) : view === "statement" && card ? (
        <StatementBody
          key={scoped.key}
          card={card}
          lang={lang}
          compact={compact}
        />
      ) : view === "related" && !unavailable ? (
        <div className="pc-records">
          {related.isFetching ? (
            <p role="status">…</p>
          ) : selected ? (
            <>
              <div className="pc-actions">
                <button onClick={() => pick("")}>
                  {t("رجوع إلى الحركات", "Back to records", "گەڕانەوە")}
                </button>
              </div>
              <StatementBody
                key={record}
                card={selected}
                parentKey={item.key}
                lang={lang}
                compact={compact}
              />
            </>
          ) : (
            <>
              {claimsOnly && <div className="pc-actions">
                <strong>{t("اختر الدين أو العقد", "Choose the debt or contract", "قەرز یان گرێبەست هەڵبژێرە")}</strong>
                <button type="button" onClick={() => setClaimsOnly(false)}>
                  {t("كل الحركات المرتبطة", "All linked records", "هەموو تۆمارە بەستراوەکان")}
                </button>
              </div>}
              {!(claimsOnly ? claims : records).length && (
                <p className="sh-note">
                  {t(
                    "لا توجد سجلات مرتبطة متاحة",
                    "No linked records available",
                    "تۆماری بەستراو نییە",
                  )}
                </p>
              )}
              {[...(claimsOnly ? claims : records)]
                .sort(
                  (a, b) =>
                    Number(b.kind === filter) - Number(a.kind === filter),
                )
                .map((r) => (
                  <button
                    type="button"
                    className="pc-row"
                    key={r.kind + ":" + r.id}
                    onClick={() => pick(r.kind + ":" + r.id)}
                  >
                    <strong>
                      {kinds[r.kind]} · {r.name}
                    </strong>
                    <bdi dir="ltr">{r.code || r.id}</bdi>
                  </button>
                ))}
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
