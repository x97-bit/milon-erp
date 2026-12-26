import React, { useEffect, useId, useMemo, useState } from "react";
import { Download, FileSpreadsheet, Printer, ShieldCheck, AlertTriangle, FileText } from "lucide-react";
import { downloadReportCsv, downloadReportExcel, printReport } from "./reportExports";
import { currentReportTemplateKey, formatReportMoney, reportDetailFields, reportDetailValue, reportDirection, reportDocumentKey, reportLabels, reportScope, reportSummaryScope, reportTemplateFlags, selectReport } from "./reportModel";
import type { Money, ReportData, ReportLanguage, ReportMode, ReportOptions } from "./reportModel";
import { englishStatementDate } from "./words";
import "./report.css";

export type { Money, ReportData, ReportLanguage, ReportMode, ReportOptions } from "./reportModel";
export { buildReportCsv, buildReportHtml, buildReportWorkbook, buildReportXlsx, downloadReportCsv, downloadReportExcel, printReport, safeReportCsvCell, escapeReportHtml, reportFilename } from "./reportExports";
export { formatReportMoney, reportDirection, reportLabels, reportScope, selectReport } from "./reportModel";
export interface ReportProps { data: ReportData; lang: ReportLanguage; compact?: boolean; exportBlocked?: boolean; }

const formalValue: React.CSSProperties = { color: "#000", backgroundColor: "#fff", fontVariantNumeric: "tabular-nums" };

/** Presentational only: source reads and authoritative period balances belong to StatementBody. */
export function Report({ data, lang, compact = false, exportBlocked = false }: ReportProps) {
  const l = reportLabels(lang), id = useId();
  const [flags, setFlags] = useState<ReportOptions>({ mode: "detailed", currency: "all" });
  const [type, setType] = useState("all"), [slot, setSlot] = useState(1);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [templateNotice, setTemplateNotice] = useState("");
  const types = useMemo(() => Array.from(new Set(data.rows.map(row => row.type))).filter(value => value !== "all"), [data.rows]);
  const activeType = types.includes(type) ? type : "all";
  const options: ReportOptions = compact ? { mode: "detailed" } : { ...flags, type: activeType };
  const selected = selectReport(data, options), rows = compact ? data.rows.slice(-3) : selected.rows;
  useEffect(() => {
    setType("all");
    setFlags(previous => ({ ...previous, documentKeys: undefined }));
    setError("");
  }, [data.identity, data.period]);
  function update(patch: Partial<ReportOptions>) { setFlags(previous => ({ ...previous, ...patch })); }
  function template(action: "save" | "load" | "delete") {
    try {
      const key = currentReportTemplateKey(slot);
      if (!key) { setTemplateNotice(l.templateUnavailable); return; }
      if (action === "save") {
        localStorage.setItem(key, JSON.stringify({ version: 1, flags: reportTemplateFlags(options) }));
        setTemplateNotice(l.templateSaved);
      } else if (action === "delete") {
        localStorage.removeItem(key); setTemplateNotice(l.templateDeleted);
      } else {
        const raw = localStorage.getItem(key);
        if (!raw) { setTemplateNotice(l.templateMissing); return; }
        const saved = JSON.parse(raw);
        if (saved?.version !== 1 || !saved.flags || typeof saved.flags !== "object") { setTemplateNotice(l.templateMissing); return; }
        setFlags(reportTemplateFlags(saved.flags)); setType("all"); setTemplateNotice(l.templateApplied);
      }
    } catch { setTemplateNotice(l.templateUnavailable); }
  }
  const runExport = async (kind: "print" | "excel" | "csv") => {
    if (compact || busy || exportBlocked) return;
    setBusy(true); setError("");
    try {
      if (kind === "print") await printReport(data, lang, options);
      else if (kind === "excel") await downloadReportExcel(data, lang, options);
      else downloadReportCsv(data, lang, options);
    } catch (cause) { setError(cause instanceof Error && cause.message === l.popupError ? cause.message : l.exportError); }
    finally { setBusy(false); }
  };
  const checkbox = (label: string, checked: boolean, onChange: (checked: boolean) => void, disabled = false) => <label className="xm-report__check"><input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /><span>{label}</span></label>;
  return <article className={`xm-report${compact ? " xm-report--compact" : ""}`} dir={reportDirection(lang)} lang={lang} aria-labelledby={`${id}-title`} aria-busy={busy}>
    <header className="xm-report__header">
      <div className="xm-report__heading"><span className="xm-report__mark" aria-hidden="true"><FileText size={22} /></span><div><h2 id={`${id}-title`}>{data.title}</h2><p className="xm-report__identity"><span className="xm-report__sr">{l.identity}: </span>{data.identity}</p></div></div>
      <span className={`xm-report__status xm-report__status--${data.status}`}><ShieldCheck size={15} aria-hidden="true" /><span>{l.status}: {l[data.status]}</span></span>
    </header>
    <p className="xm-report__period"><strong>{l.period}:</strong> <bdi>{englishStatementDate(data.period)}</bdi></p>
    {(data.warnings.length > 0 || !!data.comparison?.warnings.length) && <section className="xm-report__warnings" aria-labelledby={`${id}-warnings`}><h3 id={`${id}-warnings`}><AlertTriangle size={16} aria-hidden="true" />{l.warnings}</h3><ul>{data.warnings.map((warning, i) => <li key={i}>{warning}</li>)}{data.comparison?.warnings.map((warning, i) => <li key={`comparison-${i}`}>{l.comparison} · {data.comparison!.period}: {warning}</li>)}</ul></section>}
    {!compact && <>
      <div className="xm-report__toolbar">
        <div className="xm-report__filters">
          <label htmlFor={`${id}-mode`}>{l.view}<select id={`${id}-mode`} value={selected.mode} onChange={event => update({ mode: event.target.value as ReportMode })}>{(["summary", "detailed", "comprehensive"] as const).map(value => <option key={value} value={value}>{l[value]}</option>)}</select></label>
          <label htmlFor={`${id}-currency`}>{l.currency}<select id={`${id}-currency`} value={selected.currency} onChange={event => update({ currency: event.target.value as Money | "all" })}><option value="all">{l.all}</option><option value="IQD">IQD</option><option value="USD">USD</option></select></label>
          <label htmlFor={`${id}-type`}>{l.type}<select id={`${id}-type`} value={activeType} onChange={event => setType(event.target.value)}><option value="all">{l.allTypes}</option>{types.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        </div>
        <div className="xm-report__exports" aria-label={l.exportHint}>
          <button type="button" disabled={busy || exportBlocked} onClick={() => void runExport("print")}><Printer size={16} aria-hidden="true" />{l.print}</button>
          <button type="button" disabled={busy || exportBlocked} onClick={() => void runExport("excel")}><FileSpreadsheet size={16} aria-hidden="true" />{l.excel}</button>
          <button type="button" disabled={busy || exportBlocked} onClick={() => void runExport("csv")}><Download size={16} aria-hidden="true" />{l.csv}</button>
        </div>
      </div>
      <details className="xm-report__customize"><summary>{l.customize}</summary>
        <p className="xm-report__muted">{l.requiredFields}</p>
        <div className="xm-report__option-grid">
          <fieldset><legend>{l.sections}</legend>
            {checkbox(l.summary, selected.showSummary, checked => update({ includeSummary: checked }))}
            {checkbox(l.transactions, selected.showTransactions, checked => update({ includeTransactions: checked }), selected.mode === "summary")}
            {checkbox(l.documents, selected.showDocuments, checked => update({ includeDocuments: checked }), selected.mode === "summary")}
            {data.comparison && checkbox(l.comparison, !!selected.comparison, checked => update({ includeComparison: checked }))}
          </fieldset>
          <fieldset><legend>{l.fields}</legend>{reportDetailFields.map(field => <React.Fragment key={field}>{checkbox(l[field], selected.detailFields.includes(field), checked => update({ detailFields: checked ? [...selected.detailFields, field] : selected.detailFields.filter(value => value !== field) }), field === "reference" || field === "currency")}</React.Fragment>)}</fieldset>
          <fieldset><legend>{l.summaryFields}</legend>{data.summary.length ? data.summary.map((item, index) => <React.Fragment key={index}>{checkbox(`${item.label} · ${item.value}`, flags.summaryFields === undefined || flags.summaryFields.includes(index), checked => {
            const indices = flags.summaryFields ?? data.summary.map((_, i) => i);
            update({ summaryFields: checked ? [...indices, index] : indices.filter(value => value !== index) });
          })}</React.Fragment>) : <p>{l.noSummary}</p>}</fieldset>
        </div>
        <fieldset><legend>{l.selectDocuments}</legend><p className="xm-report__muted">{l.documentsScope}</p>
          <div className="xm-report__document-kinds">{(["sale", "return", "maintenance"] as const).map(kind => <React.Fragment key={kind}>{checkbox(l[kind], flags.documentKinds === undefined || flags.documentKinds.includes(kind), checked => {
            const kinds = flags.documentKinds ?? ["sale", "return", "maintenance"];
            update({ documentKinds: checked ? [...kinds, kind] : kinds.filter(value => value !== kind) });
          })}</React.Fragment>)}</div>
          <div className="xm-report__selection-actions"><button type="button" onClick={() => update({ documentKeys: undefined })}>{l.selectAll}</button><button type="button" onClick={() => update({ documentKeys: [] })}>{l.selectNone}</button></div>
          <div className="xm-report__document-selection">{data.documents?.length ? data.documents.map(doc => <React.Fragment key={reportDocumentKey(doc)}>{checkbox(`${l[doc.kind]} · ${doc.reference} · ${doc.date}`, flags.documentKeys === undefined || flags.documentKeys.includes(reportDocumentKey(doc)), checked => {
            const keys = flags.documentKeys ?? (data.documents ?? []).map(reportDocumentKey), key = reportDocumentKey(doc);
            update({ documentKeys: checked ? [...keys, key] : keys.filter(value => value !== key) });
          })}</React.Fragment>) : <p>{l.noDocuments}</p>}</div>
        </fieldset>
        <fieldset className="xm-report__templates"><legend>{l.template}</legend><p className="xm-report__muted">{l.templateHint}</p><div className="xm-report__template-actions">
          <label htmlFor={`${id}-template`}>{l.templateSlot}<select id={`${id}-template`} value={slot} onChange={event => { setSlot(Number(event.target.value)); setTemplateNotice(""); }}>{[1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
          <button type="button" onClick={() => template("save")}>{l.saveTemplate}</button><button type="button" onClick={() => template("load")}>{l.loadTemplate}</button><button type="button" onClick={() => template("delete")}>{l.deleteTemplate}</button>
        </div><p role="status" aria-live="polite">{templateNotice}</p></fieldset>
      </details>
    </>}
    <div className="xm-report__scope" aria-live="polite"><p><strong>{l.scope}:</strong> {compact ? l.preview : reportScope(data, lang, options)}</p><p>{reportSummaryScope(data, lang)}</p><p>{l.unchanged}</p></div>
    {!compact && <p className="xm-report__export-hint">{busy ? l.exporting : l.exportHint}</p>}
    {error && <p role="alert" className="xm-report__error">{error}</p>}
    {selected.showSummary && <section className="xm-report__summary" aria-labelledby={`${id}-summary`}><h3 id={`${id}-summary`}>{l.summary}</h3>{selected.summary.length ? <dl>{selected.summary.map((item, i) => <div key={i}><dt>{item.label}</dt><dd style={formalValue}><bdi>{item.value}</bdi></dd></div>)}</dl> : <p className="xm-report__empty">{l.noSummary}</p>}</section>}
    {!compact && selected.comparison && <section className="xm-report__summary" aria-labelledby={`${id}-comparison`}><h3 id={`${id}-comparison`}>{l.comparison}</h3><p><bdi>{englishStatementDate(selected.comparison.period)}</bdi> · {l.status}: {l[selected.comparison.status]}</p><p className="xm-report__muted">{l.comparisonScope}</p>{selected.showSummary && <dl>{selected.comparisonSummary.map((item, i) => <div key={i}><dt>{item.label}</dt><dd style={formalValue}><bdi>{item.value}</bdi></dd></div>)}</dl>}</section>}
    {selected.showTransactions && <section className="xm-report__transactions" aria-labelledby={`${id}-transactions`}><h3 id={`${id}-transactions`}>{l.transactions} <span className="xm-report__count">{rows.length}</span></h3>{rows.length ? <div className="xm-report__scroll" tabIndex={0} role="region" aria-label={l.transactions}><table><caption className="xm-report__sr">{compact ? l.preview : reportScope(data, lang, options)}</caption><thead><tr>{selected.detailFields.map(field => <th scope="col" key={field}>{l[field]}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{selected.detailFields.map(field => <td key={field} style={field === "amount" || field === "balance" ? formalValue : undefined} className={field === "description" ? "xm-report__description" : field === "amount" || field === "balance" ? "xm-report__number" : ""}>{field === "type" || field === "description" ? reportDetailValue(row, field, lang) : <bdi>{reportDetailValue(row, field, lang)}</bdi>}</td>)}</tr>)}</tbody></table></div> : <p className="xm-report__empty">{l.empty}</p>}</section>}
    {!compact && selected.showDocuments && <section className="xm-report__documents" aria-labelledby={`${id}-documents`}><h3 id={`${id}-documents`}>{l.documents} <span className="xm-report__count">{selected.documents.length}</span></h3><p className="xm-report__muted">{l.documentsScope}</p>{selected.documents.length ? <div className="xm-report__scroll" tabIndex={0} role="region" aria-label={l.documents}><table><caption className="xm-report__sr">{l.documentsScope}</caption><thead><tr>{[l.id, l.type, l.date, l.reference, l.description, "IQD", "USD"].map((label, i) => <th key={i} scope="col">{label}</th>)}</tr></thead><tbody>{selected.documents.map((doc, i) => <tr key={`${doc.kind}-${doc.id}-${i}`}><td><bdi>{doc.id}</bdi></td><td>{l[doc.kind]}</td><td><bdi>{englishStatementDate(doc.date)}</bdi></td><td><bdi>{doc.reference}</bdi></td><td className="xm-report__description">{doc.description}</td><td className="xm-report__number" style={formalValue}><bdi>{formatReportMoney(doc.iqd, "IQD", lang)}</bdi></td><td className="xm-report__number" style={formalValue}><bdi>{formatReportMoney(doc.usd, "USD", lang)}</bdi></td></tr>)}</tbody></table></div> : <p className="xm-report__empty">{l.noDocuments}</p>}</section>}
    {!!data.notes?.length && <footer className="xm-report__notes" style={formalValue}><h3>{l.notes}</h3><ul>{data.notes.map((note, i) => <li key={i}><bdi>{note}</bdi></li>)}</ul></footer>}
  </article>;
}
