import { useEffect, useId, useRef, useState } from "react";
import { Search, ChevronLeft, ChevronRight } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { words } from "./words";
import type { PartyRole, UnifiedHit } from "@shared/unified";
import { unifiedRoles } from "./unifiedReportWords";
import "./unifiedSelector.css";
export const partyUrl = (id: string) =>
  `/account-statements?unified=${encodeURIComponent(id)}`;
export function useUnifiedCapabilities() {
  return trpc.unified.capabilities.useQuery(undefined, {
    retry: false,
    staleTime: 30000,
    refetchOnWindowFocus: true,
  });
}
export function GlobalPartySelector({
  role,
  disabled,
  context,
  onSelect,
}: {
  role?: PartyRole;
  disabled?: boolean;
  context?: "delivery-settlement";
  onSelect: (profileId: string, party: UnifiedHit) => void;
}) {
  const caps = useUnifiedCapabilities();
  const { locale } = useWorkspaceLanguage();
  const t = words(locale),
    roles = unifiedRoles(locale);
  const [open, show] = useState(!role),
    [q, set] = useState(""),
    [term, search] = useState(""),
    [page, go] = useState(1),
    [kind, filter] = useState<"person" | "company" | undefined>(),
    [required, requireRole] = useState<PartyRole | undefined>();
  const [checking, check] = useState(false),
    [error, fail] = useState(false);
  const key = useId();
  const utils = trpc.useUtils();
  const generation = useRef(0);
  const allowed =
    !!caps.data?.enabled &&
    !caps.isError &&
    (!context || role === "delivery") &&
    (!role || caps.data.visible?.includes(role));
  const current = allowed && open && !disabled && q.trim() === term;
  useEffect(() => {
    const timer = setTimeout(() => search(q.trim()), 200);
    return () => clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    generation.current++;
    check(false);
    fail(false);
    return () => {
      generation.current++;
    };
  }, [q, page, kind, required, role, context, allowed, open, disabled]);
  const list = trpc.unified.search.useQuery(
    {
      q: term,
      page,
      limit: 10,
      kind: role === "delivery" ? "company" : kind,
      role: context ? "delivery" : required,
      ...(context ? { context } : {}),
    },
    { enabled: current, retry: false, staleTime: 0, refetchOnMount: "always" }
  );
  if (!allowed) return null;
  const label = t(
    "البحث في الحسابات الموحدة",
    "Search unified accounts",
    "گەڕان لە هەژمارە یەکگرتووەکان"
  );
  async function choose(p: UnifiedHit, source?: string) {
    if (checking || !current || list.isFetching) return;
    if (!role) {
      onSelect(p.id, p);
      return;
    }
    const at = ++generation.current;
    check(true);
    fail(false);
    try {
      const fresh = await utils.unified.byId.fetch(
        { id: p.id, ...(context ? { context } : {}) },
        { staleTime: 0, retry: false }
      );
      if (at !== generation.current) return;
      const link = fresh.links.find(l => l.role === role);
      if (
        fresh.id !== p.id ||
        fresh.version !== p.version ||
        !link ||
        !source ||
        link.sourceKey !== source ||
        !source.startsWith(role + ":")
      )
        throw Error("Changed role");
      onSelect(source.slice(role.length + 1), fresh);
      show(false);
      set("");
      go(1);
    } catch {
      if (at === generation.current) fail(true);
    } finally {
      if (at === generation.current) check(false);
    }
  }
  return (
    <div
      className="xm-party-find"
      dir={locale === "en" ? "ltr" : "rtl"}
      data-unified-selector={role || "all"}
    >
      {role && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={key}
          disabled={disabled}
          onClick={() => show(!open)}
        >
          <Search size={16} />
          {label} · {roles[role]}
        </button>
      )}
      {open && (
        <div
          id={key}
          onKeyDown={e => {
            if (e.key === "Escape" && role) {
              e.stopPropagation();
              show(false);
            }
            if (e.key === "Enter" && e.target instanceof HTMLInputElement)
              e.preventDefault();
          }}
        >
          <input
            aria-label={label}
            placeholder={t(
              "الاسم، الهاتف، الرمز أو المعرّف",
              "Name, phone, code or ID",
              "ناو، مۆبایل، کۆد یان ناسنامە"
            )}
            type="search"
            maxLength={140}
            disabled={disabled}
            value={q}
            onChange={e => {
              set(e.target.value);
              go(1);
            }}
          />
          {!role && (
            <div className="xm-party-filters">
              <select
                aria-label={t("النوع", "Type", "جۆر")}
                value={kind || ""}
                onChange={e => {
                  filter(
                    e.target.value === "company"
                      ? "company"
                      : e.target.value === "person"
                        ? "person"
                        : undefined
                  );
                  go(1);
                }}
              >
                <option value="">{t("الكل", "All", "هەموو")}</option>
                <option value="person">
                  {t("الأشخاص", "People", "کەسەکان")}
                </option>
                <option value="company">
                  {t("الشركات", "Companies", "کۆمپانیاکان")}
                </option>
              </select>
              <select
                aria-label={t("الصفة", "Role", "سیفەت")}
                value={required || ""}
                onChange={e => {
                  requireRole(
                    caps.data?.visible.find(r => r === e.target.value)
                  );
                  go(1);
                }}
              >
                <option value="">
                  {t("كل الصفات", "All roles", "هەموو سیفەتەکان")}
                </option>
                {caps.data?.visible.map(r => (
                  <option key={r} value={r}>
                    {roles[r]}
                  </option>
                ))}
              </select>
            </div>
          )}
          {error || list.isError ? (
            <p role="alert">
              {t(
                "تعذر التحقق من الملف. حدّث البحث.",
                "Profile could not be verified. Refresh search.",
                "پڕۆفایل پشتڕاست نەکرایەوە. گەڕان نوێ بکەرەوە."
              )}
            </p>
          ) : !current || list.isFetching ? (
            <p role="status">…</p>
          ) : (
            <>
              {list.data?.items.map(p => {
                const source = role
                  ? p.links.find(l => l.role === role)?.sourceKey
                  : undefined;
                const info = (
                  <>
                    <strong>{p.name}</strong>
                    <bdi>{p.code}</bdi>
                    {p.phone && <bdi>{p.phone}</bdi>}
                    <small>{p.links.map(l => roles[l.role]).join(" · ")}</small>
                    {context && p.deliveryInactive && <small>{t(
                      "غير نشط · للتسوية فقط",
                      "Inactive · settlement only",
                      "ناچالاک · تەنها بۆ یەکلاکردنەوە"
                    )}</small>}
                  </>
                );
                return !role || source ? (
                  <button
                    type="button"
                    key={p.id}
                    className="xm-party-result"
                    disabled={checking}
                    onClick={() => void choose(p, source)}
                  >
                    {info}
                  </button>
                ) : (
                  <div className="xm-party-result" key={p.id}>
                    {info}
                    {caps.data?.roles.includes(role) ? (
                      <a href={partyUrl(p.id)} target="_blank" rel="noreferrer">
                        {t(
                          "مراجعة الصفة وإضافتها",
                          "Review & add role",
                          "پێداچوونەوە و زیادکردنی سیفەت"
                        )}
                      </a>
                    ) : (
                      <small>
                        {t(
                          "لا يوجد ملف متاح",
                          "No available profile",
                          "پڕۆفایل نییە"
                        )}
                      </small>
                    )}
                  </div>
                );
              })}
              {!list.data?.items.length && (
                <p>{t("لا توجد نتائج", "No matches", "هیچ ئەنجامێک نییە")}</p>
              )}
              {(page > 1 || list.data?.more) && (
                <div className="xm-party-filters">
                  <button
                    type="button"
                    aria-label={t("السابق", "Previous", "پێشوو")}
                    disabled={page === 1 || checking}
                    onClick={() => go(page - 1)}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <bdi>{page}</bdi>
                  <button
                    type="button"
                    aria-label={t("التالي", "Next", "دواتر")}
                    disabled={!list.data?.more || checking}
                    onClick={() => go(page + 1)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
