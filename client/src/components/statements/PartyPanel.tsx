import { useState } from "react";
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
}: {
  item: PartyCard;
  lang: Lang;
  compact: boolean;
  close: () => void;
  filter: string;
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
  const records = related.data?.items ?? [];
  const roles = records.filter(
    (x) => x.kind === "customer" || x.kind === "supplier",
  );
  const [role, setRole] = useState("");
  const source = roles.find((c) => `${c.kind}:${c.id}` === role);
  const [view, set] = useState<"statement" | "related" | "info" | "vouchers">(
    canRel && ["debt", "maintenance", "installment"].includes(filter)
      ? "related"
      : native
        ? "statement"
        : "info",
  );
  const [record, pick] = useState("");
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
    vouchers: t("السندات", "Vouchers", "وەصڵەکان"),
  };
  const kinds = {
    customer: t("زبون", "Customer", "کڕیار"),
    supplier: t("مورد", "Supplier", "دابینکەر"),
    debt: t("دين", "Debt", "قەرز"),
    installment: t("قسط", "Contract", "قیست"),
    maintenance: t("صيانة", "Repair", "چاککردنەوە"),
    employee: "",
    delivery: "",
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
    "vouchers",
    "info",
  ] as const;
  const unavailable = canRel && related.isError;
  return (
    <>
      <div className="pc-context">
        <b dir="auto">{item.name}</b>
        <small dir="ltr">{item.code}</small>
      </div>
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
      {!!roles.length && !unavailable && (
        <div className="pc-actions">
          <button
            aria-pressed={!role}
            onClick={() => {
              setRole("");
              set("info");
              pick("");
            }}
          >
            {t("الحساب الأساسي", "Main profile", "هەژماری سەرەکی")}
          </button>
          {roles.map((x) => (
            <button
              key={x.kind}
              aria-pressed={source === x}
              onClick={() => {
                setRole(x.kind + ":" + x.id);
                set("statement");
                pick("");
              }}
            >
              {kinds[x.kind]} · {x.name}
            </button>
          ))}
        </div>
      )}
      <div className="pc-tabs">
        {tabs.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={view === k}
            onClick={() => {
              set(k);
              pick("");
            }}
          >
            {label[k]}
          </button>
        ))}
      </div>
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
          close={close}
          related={source || unavailable ? [] : records}
        />
      ) : view === "vouchers" ? (
        <PartyVouchers
          key={scoped.key}
          lang={lang}
          name={scoped.name}
          partyKey={scoped.key}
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
                lang={lang}
                compact={compact}
              />
            </>
          ) : (
            <>
              {!records.length && (
                <p className="sh-note">
                  {t(
                    "لا توجد سجلات مرتبطة متاحة",
                    "No linked records available",
                    "تۆماری بەستراو نییە",
                  )}
                </p>
              )}
              {[...records]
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
