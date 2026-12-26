import { UnifiedOriginal } from "./UnifiedOriginal";
import { englishStatementDate, words } from "./words";
import React, {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { UnifiedReport, UnifiedSection } from "@shared/unified";
import { downloadUnifiedExcel, printUnifiedPage, openUnifiedPrintPopup } from "./unifiedReportExports";
import { unifiedViews } from "@shared/unified";
import {
  viewNames,
  initialUnifiedFilters,
  permittedUnifiedLines,
  unifiedLineFields,
  unifiedLineValue,
  unifiedRequestKey,
  unifiedRoleSection,
  unifiedScope,
  unifiedPrimaryTotalFields,
  unifiedAdditionalTotalFields,
  unifiedValue,
  validUnifiedPeriod,
  verifiedUnifiedReport,
  verifiedUnifiedFullReport,
  type UnifiedFilters,
  type UnifiedExportSnapshot,
} from "./unifiedReportModel";
import {
  unifiedRoles,
  unifiedSections,
  unifiedWords,
} from "./unifiedReportWords";
import "./unifiedReport.css";

const formalMoney: React.CSSProperties = { color: "#000", backgroundColor: "#fff", fontVariantNumeric: "tabular-nums" };
const monetaryFields = new Set(["amount", "remaining", "paid"]);

function currentStore(): string {
  try {
    return sessionStorage.getItem("currentStoreId") ?? "";
  } catch {
    return "";
  }
}
type FullExportFetch = (input: UnifiedFilters & { id: string; fullExport: true }) => Promise<UnifiedReport>;
/** Mounted only by an explicit all-filtered export action: existing profile consumers need no utilities hook. */
function UnifiedFullExportRequest({ run }: { run: (fetch: FullExportFetch) => Promise<void> }) {
  const utils = trpc.useUtils();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(input => utils.unified.statement.fetch(input, { staleTime: 0 }));
  }, [run, utils]);
  return null;
}
/** Read-only. The parent mounts this keyed by party ID and owns editing/creation. */
export function UnifiedReportView({ id }: { id: string }) {
  const { locale: lang } = useWorkspaceLanguage(),
    l = unifiedWords(lang),
    sectionLabels = unifiedSections(lang),
    roles = unifiedRoles(lang),
    uid = useId();
  const t = words(lang);
  const [storeAtMount] = useState(currentStore);
  const [state, setState] = useState({
    owner: id,
    filters: initialUnifiedFilters(),
  });
  const filters = state.owner === id ? state.filters : initialUnifiedFilters();
  const [draft, setDraft] = useState({ owner: id, from: "", to: "", q: "" });
  const input =
    draft.owner === id ? draft : { owner: id, from: "", to: "", q: "" };
  const [invalid, setInvalid] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [fullExportRun, setFullExportRun] = useState<{ run: (fetch: FullExportFetch) => Promise<void> } | null>(null);
  const reservedPopup = useRef<Window | null>(null);
  const [selected, setSelected] = useState<{
    request: string;
    row: string;
    report: UnifiedReport;
  } | null>(null);
  const request = unifiedRequestKey(id, filters, lang);
  const query = trpc.unified.statement.useQuery(
    { id, ...filters },
    {
      enabled: !!id && validUnifiedPeriod(filters.from, filters.to),
      retry: false,
      placeholderData: undefined,
      refetchOnMount: "always",
    }
  );
  const candidate: UnifiedReport | undefined = query.data;
  const verified = verifiedUnifiedReport(candidate, id);
  const badContext =
    query.isError ||
    (!!candidate && !verified) ||
    currentStore() !== storeAtMount;
  const ready = verified && !query.isFetching && !badContext;
  const report = ready ? candidate : undefined;
  const sectionAllowed =
    !filters.section || !!report?.sections.includes(filters.section);
  const exportReady = ready && sectionAllowed;
  const latest = useRef({ request, report, ready: exportReady, revision: 0 });
  const revision =
    latest.current.revision +
    (latest.current.request !== request ||
    latest.current.report !== report ||
    latest.current.ready !== exportReady
      ? 1
      : 0);
  latest.current = { request, report, ready: exportReady, revision };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (reservedPopup.current && !reservedPopup.current.closed) reservedPopup.current.close();
    };
  }, []);
  useEffect(() => {
    setError("");
    setInvalid(false);
    setSelected(null);
  }, [id, request]);
  const update = (patch: Partial<UnifiedFilters>) => {
    latest.current.revision += 1;
    setState({ owner: id, filters: { ...filters, ...patch, limit: 30 } });
    setSelected(null);
    setError("");
  };
  function apply(event: FormEvent) {
    event.preventDefault();
    if (!validUnifiedPeriod(input.from, input.to)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    update({
      from: input.from || undefined,
      to: input.to || undefined,
      q: input.q.trim() || undefined,
      page: 1,
    });
  }
  async function exportPage(kind: "excel" | "print") {
    if (!report || !exportReady || busy) return;
    const snapshot: UnifiedExportSnapshot = {
      key: request,
      report,
      filters: { ...filters },
      lang,
    };
    const capturedRevision = latest.current.revision;
    const isCurrent = () =>
      mounted.current &&
      latest.current.ready &&
      latest.current.revision === capturedRevision &&
      latest.current.request === snapshot.key &&
      latest.current.report === snapshot.report &&
      currentStore() === storeAtMount;
    setBusy(true);
    setError("");
    try {
      if (kind === "excel") await downloadUnifiedExcel(snapshot, isCurrent);
      else await printUnifiedPage(snapshot, isCurrent);
    } catch (cause) {
      if (isCurrent())
        setError(
          cause instanceof Error && cause.message === "UNIFIED_POPUP_BLOCKED"
            ? l.popup
            : l.exportFailure
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function exportAll(kind: "excel" | "print") {
    if (!report || !exportReady || busy) return;
    if (report.total > 5000) { setError(l.oversize); return; }
    const snapshot: UnifiedExportSnapshot = { key: request, report, filters: { ...filters }, lang, scope: "all-filtered" };
    const capturedRevision = latest.current.revision;
    const isCurrent = () => mounted.current && latest.current.ready &&
      latest.current.revision === capturedRevision && latest.current.request === snapshot.key &&
      latest.current.report === snapshot.report && currentStore() === storeAtMount;
    let popup: Window | undefined;
    try { if (kind === "print") popup = openUnifiedPrintPopup(); }
    catch { setError(l.popup); return; }
    reservedPopup.current = popup ?? null;
    setBusy(true);
    setError("");
    setFullExportRun({ run: async fetch => {
      let printed = false;
      try {
        if (!isCurrent()) return;
        const complete = await fetch({ id, ...snapshot.filters, page: 1, fullExport: true });
        if (!isCurrent()) return;
        if (complete.total > 5000) throw Error("UNIFIED_EXPORT_TOO_LARGE");
        if (!verifiedUnifiedFullReport(complete, snapshot)) throw Error("UNIFIED_EXPORT_INVALID");
        const fullSnapshot = { ...snapshot, report: complete };
        if (kind === "excel") await downloadUnifiedExcel(fullSnapshot, isCurrent);
        else printed = await printUnifiedPage(fullSnapshot, isCurrent, popup);
      } catch (cause) {
        if (isCurrent()) setError(cause instanceof Error && cause.message === "UNIFIED_EXPORT_TOO_LARGE" ? l.oversize :
          cause instanceof Error && cause.message === "UNIFIED_POPUP_BLOCKED" ? l.popup : l.exportFailure);
      } finally {
        if (popup && !printed && !popup.closed) popup.close();
        reservedPopup.current = null;
        if (mounted.current) { setBusy(false); setFullExportRun(null); }
      }
    } });
  }
  const lines = report ? permittedUnifiedLines(report, filters) : [];
  const detail =
    report && selected?.request === request && selected.report === report
      ? lines.find(row => row.key === selected.row)
      : undefined;
  const pages = report ? Math.max(1, Math.ceil(report.total / 30)) : 1;
  const incomplete =
    !!report &&
    (report.incomplete ||
      report.totals.some(total => total.incomplete) ||
      lines.some(row => row.incomplete));
  return (
    <article
      className="xm-unified-report"
      dir={lang === "en" ? "ltr" : "rtl"}
      lang={lang}
      aria-labelledby={`${uid}-title`}
      aria-busy={query.isFetching || busy}
    >
      <header className="xm-unified-report__header">
        <div>
          <h2 id={`${uid}-title`}>{l.title}</h2>
          {report && (
            <>
              <h3 dir="auto">{report.party.name}</h3>
              <p>
                <bdi>{report.party.code}</bdi> ·{" "}
                <span>
                  {l.identity}: <bdi>{report.party.id}</bdi>
                </span>
              </p>
            </>
          )}
        </div>
        <div className="xm-unified-report__actions">
          <button
            type="button"
            disabled={!exportReady || busy}
            onClick={() => void exportPage("print")}
          >
            {l.print}
          </button>
          <button
            type="button"
            disabled={!exportReady || busy}
            onClick={() => void exportPage("excel")}
          >
            {l.excel}
          </button>
          <button type="button" disabled={!exportReady || busy} onClick={() => exportAll("print")}>
            {l.printAll}
          </button>
          <button type="button" disabled={!exportReady || busy} onClick={() => exportAll("excel")}>
            {l.excelAll}
          </button>
        </div>
      </header>
      {fullExportRun && <UnifiedFullExportRequest run={fullExportRun.run} />}
      <p className="xm-unified-report__scope">{l.fullExportHint}</p>
      {busy && <p role="status">{l.exporting}</p>}
      {error && (
        <p role="alert" className="xm-unified-report__warning">
          {error}
        </p>
      )}
      {!report ? (
        <div
          role={badContext ? "alert" : "status"}
          className="xm-unified-report__pending"
        >
          <p>{badContext ? l.failure : l.loading}</p>
          <button
            type="button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {l.retry}
          </button>
        </div>
      ) : (
        <>
          <section
            className="xm-unified-report__profile"
            aria-label={l.identity}
          >
            <dl>
              {[
                [
                  l.kind,
                  report.party.kind === "company" ? l.company : l.person,
                ],
                [l.phone, unifiedValue(report.party.phone, lang)],
                [l.address, unifiedValue(report.address, lang)],
                [l.created, unifiedValue(englishStatementDate(report.createdAt), lang)],
                [l.version, String(report.party.version)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd dir="auto">{value}</dd>
                </div>
              ))}
            </dl>
            {report.email && (
              <p>
                <bdi>{report.email}</bdi>
              </p>
            )}
            {report.secondaryPhone && (
              <p>
                <bdi>{report.secondaryPhone}</bdi>
              </p>
            )}
            {report.note && (
              <p dir="auto">
                <strong>{l.note}: </strong>
                {report.note}
              </p>
            )}
          </section>
          {(incomplete || report.restricted) && (
            <aside
              className="xm-unified-report__warning"
              aria-label={l.status}
              role="status"
            >
              {incomplete && <p>{l.incomplete}</p>}
              {report.restricted && <p>{l.restricted}</p>}
            </aside>
          )}
          <section
            className="xm-unified-report__summary"
            aria-labelledby={`${uid}-summary`}
          >
            <h3 id={`${uid}-summary`}>{l.summary}</h3>
            <p>{l.summaryScope}</p>
            {report.sections.includes("voucher") && <p>{l.voucherScope}</p>}
            <div className="xm-unified-report__currencies">
              {(["IQD", "USD"] as const).map(currency => {
                const total = report.totals.find(
                  value => value.currency === currency
                );
                return (
                  <section
                    className="xm-unified-report__currency"
                    key={currency}
                    aria-label={`${l.summary} ${currency}`}
                  >
                    <h4>
                      <bdi>{currency}</bdi>
                      {total?.incomplete && <small className="xm-unified-report__warning"> · {l.rowIncomplete}</small>}
                    </h4>
                    {total ? (
                      <>
                        <dl>
                          {unifiedPrimaryTotalFields.map(field => (
                            <div key={field}>
                              <dt>{l[field]}</dt>
                              <dd style={formalMoney}>
                                <bdi>
                                  {unifiedValue(total[field], lang)} {currency}
                                </bdi>
                              </dd>
                            </div>
                          ))}
                        </dl>
                        <details className="xm-unified-report__additional">
                          <summary>{l.additionalTotals}</summary>
                          <dl>
                            {unifiedAdditionalTotalFields.map(field => (
                              <div key={field}>
                                <dt>{l[field]}</dt>
                                <dd style={formalMoney}>
                                  <bdi>{unifiedValue(total[field], lang)} {currency}</bdi>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      </>
                    ) : (
                      <p>{l.noTotals}</p>
                    )}
                  </section>
                );
              })}
            </div>
          </section>
          {report.deliveryPeriod?.map(c => (
            <p key={c.currency}>
              {t(
                "صافي حركات التوصيل المطابقة للمرشحات، دون الأجور",
                "Filtered delivery movement, excluding fees",
                "پوختەی جووڵەی گەیاندن بەبێ کرێ"
              )}{" "}
              ·{" "}
              <bdi style={formalMoney}>
                {c.net} {c.currency}
              </bdi>
            </p>
          ))}
          <section aria-labelledby={`${uid}-roles`}>
            <h3 id={`${uid}-roles`}>{l.roles}</h3>
            <div className="xm-unified-report__roles">
              {report.party.links.length ? (
                report.party.links.map(link => {
                  const section = unifiedRoleSection(
                    link.role,
                    report.sections
                  );
                  return (
                    <div
                      className="xm-unified-report__role"
                      key={`${link.role}:${link.sourceKey}`}
                    >
                      {section ? (
                        <a
                          href={`#${uid}-rows`}
                          onClick={() => update({ section, page: 1 })}
                        >
                          {roles[link.role]} ·{" "}
                          <span dir="auto">{link.name}</span>
                        </a>
                      ) : (
                        <strong>
                          {roles[link.role]} ·{" "}
                          <span dir="auto">{link.name}</span>
                        </strong>
                      )}
                      <small>
                        {l.source}: <bdi>{link.sourceKey}</bdi>
                      </small>
                    </div>
                  );
                })
              ) : (
                <p>{l.noRoles}</p>
              )}
            </div>
          </section>
          <nav className="xm-unified-report__sections" aria-label={l.rows}>
            <button
              type="button"
              aria-pressed={!filters.section}
              onClick={() => update({ section: undefined, page: 1 })}
            >
              {l.all}
            </button>
            {report.sections.map(section => (
              <button
                type="button"
                key={section}
                aria-pressed={filters.section === section}
                onClick={() => update({ section, page: 1 })}
              >
                {sectionLabels[section]}
              </button>
            ))}
          </nav>
        </>
      )}
      <form
        className="xm-unified-report__filters"
        onSubmit={apply}
        aria-label={l.apply}
      >
        <label>
          {t("نوع الحركة أو الذمة", "Activity or claim", "جۆری جووڵە یان قەرز")}
          <select
            value={filters.view || ""}
            onChange={event =>
              update({
                view: unifiedViews.find(v => v === event.target.value),
                page: 1,
              })
            }
          >
            <option value="">{t("الكل", "All", "هەموو")}</option>
            {unifiedViews.map(v => (
              <option key={v} value={v}>
                {viewNames(lang)[v]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {l.currency}
          <select
            value={filters.currency || ""}
            onChange={event =>
              update({
                currency:
                  event.target.value === "USD"
                    ? "USD"
                    : event.target.value === "IQD"
                      ? "IQD"
                      : undefined,
                page: 1,
              })
            }
          >
            <option value="">{t("الكل", "All", "هەموو")}</option>
            <option>IQD</option>
            <option>USD</option>
          </select>
        </label>
        <label htmlFor={`${uid}-from`}>
          {l.from}
          <input
            id={`${uid}-from`}
            type="date"
            lang="en"
            dir="ltr"
            value={input.from}
            onChange={event => setDraft({ ...input, from: event.target.value })}
          />
        </label>
        <label htmlFor={`${uid}-to`}>
          {l.to}
          <input
            id={`${uid}-to`}
            type="date"
            lang="en"
            dir="ltr"
            value={input.to}
            onChange={event => setDraft({ ...input, to: event.target.value })}
          />
        </label>
        <label className="xm-unified-report__search" htmlFor={`${uid}-search`}>
          {l.search}
          <input
            id={`${uid}-search`}
            type="search"
            maxLength={100}
            value={input.q}
            onChange={event => setDraft({ ...input, q: event.target.value })}
          />
        </label>
        <button type="submit">{l.apply}</button>
        <button
          type="button"
          onClick={() => {
            setDraft({ owner: id, from: "", to: "", q: "" });
            setInvalid(false);
            latest.current.revision += 1;
            setState({ owner: id, filters: initialUnifiedFilters() });
            setSelected(null);
          }}
        >
          {l.reset}
        </button>
        {invalid && (
          <p role="alert" className="xm-unified-report__warning">
            {l.badDates}
          </p>
        )}
      </form>
      {report && (
        <section id={`${uid}-rows`} aria-labelledby={`${uid}-rows-title`}>
          <h3 id={`${uid}-rows-title`}>{l.rows}</h3>
          <p>{l.periodScope}</p>
          {report.sections.includes("debt") && <p className="xm-unified-report__scope">{l.debtHistoryScope}</p>}
          <p role="status" className="xm-unified-report__scope">
            {unifiedScope(filters, report, lang)}
          </p>
          {lines.length ? (
            <div
              className="xm-unified-report__scroll"
              tabIndex={0}
              role="region"
              aria-label={l.rows}
            >
              <table>
                <caption className="xm-unified-report__sr-only">{l.rows}</caption>
                <thead>
                  <tr>
                    {unifiedLineFields
                      .filter(field => field !== "source")
                      .map(field => (
                        <th key={field} scope="col">
                          {l[field]}
                        </th>
                      ))}
                    <th scope="col">{l.details}</th>
                  </tr>
                </thead>
                <tbody key={request}>
                  {lines.map(row => (
                    <tr key={row.key}>
                      {unifiedLineFields
                        .filter(field => field !== "source")
                        .map(field => (
                          <td
                            key={field}
                            style={monetaryFields.has(field) ? formalMoney : undefined}
                            className={
                              field === "label"
                                ? "xm-unified-report__description"
                                : undefined
                            }
                          >
                            <bdi>{unifiedLineValue(row, field, lang)}</bdi>
                          </td>
                        ))}
                      <td>
                        <button
                          type="button"
                          onClick={() =>
                            setSelected({ request, row: row.key, report })
                          }
                          aria-label={`${l.details}: ${row.ref || row.sourceId}`}
                        >
                          {l.details}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="xm-unified-report__pending">{l.noRows}</p>
          )}
          <nav className="xm-unified-report__pagination" aria-label={l.page}>
            <button
              type="button"
              disabled={filters.page <= 1}
              onClick={() => update({ page: Math.max(1, filters.page - 1) })}
            >
              {l.previous}
            </button>
            <span>
              {l.page} {filters.page} {l.of} {pages}
            </span>
            <button
              type="button"
              disabled={filters.page >= pages}
              onClick={() => update({ page: filters.page + 1 })}
            >
              {l.next}
            </button>
          </nav>
        </section>
      )}
      <Dialog
        open={!!detail}
        onOpenChange={open => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent
          className="xm-unified-report__dialog"
          dir={lang === "en" ? "ltr" : "rtl"}
          showCloseButton={false}
        >
          <DialogTitle>
            {l.details}
            {detail ? ` · ${detail.ref || detail.sourceId}` : ""}
          </DialogTitle>
          <DialogDescription>{l.detailScope}</DialogDescription>
          {detail && (
            <dl>
              {unifiedLineFields.map(field => (
                <div key={field}>
                  <dt>{l[field]}</dt>
                  <dd dir="auto" style={monetaryFields.has(field) ? formalMoney : undefined}>{unifiedLineValue(detail, field, lang)}</dd>
                </div>
              ))}
            </dl>
          )}
          {detail && report && (
            <UnifiedOriginal
              key={detail.key}
              line={detail}
              party={report.party}
              from={filters.from || undefined}
              to={filters.to || undefined}
              lang={lang}
            />
          )}
          <DialogClose asChild>
            <button type="button">{l.close}</button>
          </DialogClose>
        </DialogContent>
      </Dialog>
    </article>
  );
}
