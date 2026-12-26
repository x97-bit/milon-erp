import { usePins } from '@/components/WorkspacePins';
import { CustomizeWorkspace } from '@/components/CustomizeWorkspace';
import { Star, Layers3, Settings2, ChartNoAxesCombined, UsersRound } from 'lucide-react';
import { useDisplayCopy } from "@/lib/displayCopy";
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { LauncherEntryIntent } from "@/contexts/LauncherEntryIntent";
import { Link, useLocation } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  Command,
  Search,
  X,
} from "lucide-react";
import { allNavItems, workspaceUtilityItems, type NavItem } from "@/config/storeNavigation";
import {
  workspaceLauncherGroups,
  type WorkspaceLauncherGroup,
} from "@/config/workspaceLauncherGroups";
import { usePermissions } from "@/hooks/usePermissions";
import { TrialBanner } from "@/components/TrialBanner";
import { CounterPage } from "@/components/counter/CounterPage";
import { CounterIcon } from "@/components/counter/CounterIcon";
import { LauncherAppIcon } from "@/components/launcher/LauncherAppIcon";
import { WorkspaceStatusStrip } from "@/components/launcher/WorkspaceStatusStrip";
import {
  useWorkspaceLanguage,
} from "@/contexts/WorkspaceLocale";
import {
  normalizeAppSearch,
  rankAppMatch,
  suggestApps,
} from "@/lib/launcherDiscovery";
import { prefetchRoute } from "@/lib/lazyRoute";
import { getMilonAppHue } from "@/lib/milonAppHues";
import { useSearchPrediction } from "@/lib/workspacePrediction";
import { WorkspaceLauncherState, type WorkspaceLauncherSnapshot } from "@/contexts/WorkspaceLauncherState";
import { isPlainWorkspaceClick, launcherShortcutAllowed, WORKSPACE_OPEN_OVERLAY } from "@/lib/workspaceNavigation";
import { confirmWorkspaceLeave } from "@/lib/navigationLeaveGuard";
import { workspaceHref } from "@/lib/workspaceHistory";
import "@/styles/launcher-quiet.css";
import "@/styles/pearl-01-workspace.css";
import "@/styles/workspace-launcher-layout.css";

type Locale = ReturnType<typeof useWorkspaceLanguage>["locale"];
type VisibleSection = WorkspaceLauncherGroup & { items: NavItem[] };

// Reading scroll offsets on unmount forces layout of the new DOM with old styles.
function rememberPosition(snapshot: WorkspaceLauncherSnapshot) {
  snapshot.scrollX = window.scrollX;
  snapshot.scrollY = window.scrollY;
}

function AppTile({
  item,
  locale,
  index,
}: {
  item: NavItem;
  locale: Locale;
  index: number;
}) {
  const launchIntent = useContext(LauncherEntryIntent);
  const launcherState = useContext(WorkspaceLauncherState);
  const { text } = useWorkspaceLanguage();
  const label = text(item.label, item.labelEn || item.label);
  const tileStyle = {
    "--launcher-app-hue": getMilonAppHue(item.href),
    // Stagger the artwork from first paint, without delaying links or labels.
    "--launcher-float-duration": `${3500 + ((index * 373) % 1001)}ms`,
    "--launcher-float-delay": `${-((index * 1327 + 310) % 3500)}ms`,
  } as CSSProperties;
  return (
    <Link
      href={item.href}
      aria-label={label}
      lang={locale}
      aria-keyshortcuts={item.shortcut ? `Control+${item.shortcut} Meta+${item.shortcut}` : undefined}
      onClick={event => {
        // Wouter invokes this before its own navigate, after native cancellation is known.
        if (!isPlainWorkspaceClick(event)) return;
        if (launcherState) {
          rememberPosition(launcherState.current);
          launcherState.current.openerHref = item.href;
        }
        // Remember the opener independently of motion, including kiosk/POS.
        if (!launchIntent) return;
        if (
          event.currentTarget.closest('[data-launcher-motion="off"]') ||
          window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        )
          return;
        launchIntent.current = {
          href: item.href,
          direction: "enter",
          at: performance.now(),
        };
      }}
      onPointerEnter={() => prefetchRoute(item.href)}
      onFocus={() => prefetchRoute(item.href)}
      onTouchStart={() => prefetchRoute(item.href)}
      className="launcher-tile"
      data-featured={item.href === "/new-sale" ? "true" : undefined}
      style={tileStyle}
    >
      <span className="launcher-icon-wrap" aria-hidden="true">
        <LauncherAppIcon href={item.href} icon={item.icon} eager={index < 6} />
      </span>
      {item.shortcut && <kbd className="studio-key" aria-hidden="true" dir="ltr">Ctrl {item.shortcut}</kbd>}
      <span className="launcher-tile-copy">
        <span className="launcher-tile-label">{label}</span>
      </span>
    </Link>
  );
}

function LauncherGrid({
  items,
  locale,
  labelledBy,
  indexOffset,
}: {
  items: NavItem[];
  locale: Locale;
  labelledBy: string;
  indexOffset: number;
}) {
  return (
    <div
      className="launcher-grid"
      role="group"
      aria-labelledby={labelledBy}
      data-card-count={items.length}
      style={{"--studio-n":items.length} as CSSProperties}
    >
      {items.map((item, index) => (
        <AppTile
          key={item.href}
          item={item}
          locale={locale}
          index={indexOffset + index}
        />
      ))}
    </div>
  );
}

export default function StoreAppLauncher() {
  const uiCopy = useDisplayCopy();
  const {pins} = usePins();
  const [, setLocation] = useLocation();
  const launcherState = useContext(WorkspaceLauncherState);
  const { canView, isAdmin, isLoading } = usePermissions();
  const { locale, language, isRtl, text } = useWorkspaceLanguage();
  const [query, setQuery] = useState(() => launcherState?.current.query ?? "");
  const [category, setCategory] = useState(() => launcherState?.current.category ?? "all");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionHref, setActiveSuggestionHref] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const initialFocusAttempted = useRef(false);
  const displayName =
    sessionStorage.getItem("authDisplayName") || text("المستخدم", "User");
  const storeName = sessionStorage.getItem("authStoreName") || "Milon";
  useEffect(() => {
    if (isLoading || initialFocusAttempted.current) return;
    initialFocusAttempted.current = true;
    const input = searchRef.current;
    const active = document.activeElement;
    // The route is mounted: don't queue a second focus or displace work in
    // the header, a dialog, or a background tab during lazy navigation.
    if (
      !input || document.visibilityState === "hidden" ||
      (active instanceof HTMLElement && active !== document.body && active !== document.documentElement && !active.closest('[hidden], [inert], [aria-hidden="true"]')) ||
      input.closest('[inert], [aria-hidden="true"]') ||
      document.querySelector(WORKSPACE_OPEN_OVERLAY)
    ) return;
    const opener = launcherState?.current.openerHref;
    const tile = opener ? [...(containerRef.current?.querySelectorAll<HTMLAnchorElement>('a.launcher-tile') ?? [])].find(link => link.getAttribute("href") === opener) : null;
    // A revoked/filtered opener cannot be focused: use the visible combobox.
    // A virtual keyboard must not cover the app grid on first entry.
    if (tile || !navigator.maxTouchPoints || !window.matchMedia?.('(pointer: coarse)')?.matches) (tile ?? input).focus({ preventScroll: true });
    if (launcherState && opener) window.scrollTo(launcherState.current.scrollX, launcherState.current.scrollY);
  }, [isLoading, launcherState]);
  useEffect(() => {
    if (!launcherState) return;
    launcherState.current.query = query;
    launcherState.current.category = category;
  }, [query, category, launcherState]);
  useEffect(() => {
    if (!launcherState) return;
    const save = () => {
      if (containerRef.current?.isConnected) rememberPosition(launcherState.current);
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => window.removeEventListener("scroll", save);
  }, [launcherState]);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    media.addListener?.(update);
    return () => media.removeListener?.(update);
  }, []);
  const accessibleItems = useMemo(() => {
    if (isLoading) return [];
    return [...allNavItems, ...workspaceUtilityItems].filter(item => {
      if (item.href === "/dashboard") return false;
      if (item.adminOnly && !isAdmin) return false;
      if (item.employeeOnly && isAdmin) return false;
      if (item.permission && !canView(item.permission)) return false;
      return true;
    });
  }, [canView, isAdmin, isLoading]);
  // All discovery surfaces are derived after the permission boundary.
  const availableSections = useMemo<VisibleSection[]>(
    () =>
      workspaceLauncherGroups
        .map(section => ({
          ...section,
          items: section.hrefs
            .map(href => accessibleItems.find(item => item.href === href))
            .filter((item): item is NavItem => Boolean(item)),
        }))
        .filter(section => section.items.length > 0),
    [accessibleItems]
  );
  // Keep the draft/category during hydration. Once settled, a revoked category
  // must not leave a native select showing All while the grid is actually empty.
  const effectiveCategory =
    isLoading ||
    category === "all" ||
    availableSections.some(section => section.id === category)
      ? category
      : "all";
  useEffect(() => {
    if (effectiveCategory !== category) {
      setCategory(effectiveCategory);
      setActiveSuggestionHref(null);
    }
  }, [effectiveCategory, category]);
  const normalizedQuery = normalizeAppSearch(query);
  const categorySections = availableSections.filter(
    section => effectiveCategory === "all" || section.id === effectiveCategory
  );
  const selectedSection = availableSections.find(
    section => section.id === effectiveCategory
  );
  const searchScope = selectedSection
    ? text(selectedSection.title, selectedSection.titleEn)
    : text("كل التطبيقات المتاحة", "All available applications");
  const searchLabel = selectedSection
    ? `${text("البحث في", "Search in")} ${searchScope}`
    : text("البحث في تطبيقات Milon", "Search Milon applications");
  const accessibleUtilities = accessibleItems.filter(item => workspaceUtilityItems.some(utility => utility.href === item.href));
  const eligibleItems = [...categorySections.flatMap(section => section.items), ...(effectiveCategory === "all" ? accessibleUtilities : [])];
  const suggestions = !isLoading ? suggestApps(eligibleItems, query) : [];
  const activeSuggestion = suggestions.findIndex(item => item.href === activeSuggestionHref);
  const showSuggestions =
    suggestionsOpen && normalizedQuery.length > 0 && suggestions.length > 0;
  const matchedSections: VisibleSection[] = categorySections
    .map(section => ({
      ...section,
      items: section.items.filter(item =>
        Number.isFinite(rankAppMatch(item, normalizedQuery))
      ),
    }))
    .filter(section => section.items.length > 0);
  const matchingUtilities = effectiveCategory === "all" && normalizedQuery ? accessibleUtilities.filter(item => Number.isFinite(rankAppMatch(item, normalizedQuery))) : [];
  if (matchingUtilities.length) matchedSections.push({ id: "account-tools", title: uiCopy("الحساب وأدوات المتجر"), titleEn: "Account and store tools", hrefs: matchingUtilities.map(item => item.href), items: matchingUtilities });
  const pinnable = availableSections.flatMap(group=>group.items);
  const favorites = effectiveCategory==='all' && !normalizedQuery ? pins.map(path=>pinnable.find(item=>item.href===path)).filter((item):item is NavItem=>!!item) : [];
  const sections = !favorites.length ? matchedSections : [
    {id:'favorites',title:'المفضلة',titleEn:'Favorites',items:favorites,hrefs:favorites.map(item=>item.href)},
    ...matchedSections.map(group=>({...group,items:group.items.filter(item=>!favorites.includes(item))})).filter(group=>group.items.length),
  ];
  const visibleItems = sections.flatMap(section => section.items);
  const visibleCount = visibleItems.length;
  useSearchPrediction(showSuggestions && !isLoading
    ? (activeSuggestion >= 0 ? suggestions[activeSuggestion]?.href : visibleCount === 1 ? visibleItems[0].href : undefined)
    : undefined);
  const clearSearch = () => {
    setQuery("");
    setSuggestionsOpen(false);
    setActiveSuggestionHref(null);
    searchRef.current?.focus();
  };
  const openApp = (href: string) => {
    if (!confirmWorkspaceLeave(workspaceHref(), href)) return;
    if (launcherState) {
      rememberPosition(launcherState.current);
      launcherState.current.openerHref = href;
    }
    setSuggestionsOpen(false);
    setLocation(href);
  };
  const handleSearchKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || document.querySelector(WORKSPACE_OPEN_OVERLAY)) return;
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
      return;
    }
    if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      suggestions.length > 0
    ) {
      event.preventDefault();
      setSuggestionsOpen(true);
      setActiveSuggestionHref(currentHref => {
        const index = suggestions.findIndex(item => item.href === currentHref);
        const nextIndex = event.key === "ArrowDown"
          ? (index + 1) % suggestions.length
          : index <= 0
            ? suggestions.length - 1
            : index - 1;
        return suggestions[nextIndex]?.href ?? null;
      });
      return;
    }
    // Do not silently replace a highlighted app when its suggestion disappears.
    if (event.key === "Enter" && activeSuggestionHref !== null && activeSuggestion < 0) {
      event.preventDefault();
      setActiveSuggestionHref(null);
      return;
    }
    // A single unique visible match is unambiguous even before arrow selection.
    if (event.key === "Enter" && activeSuggestion < 0 && normalizedQuery && visibleCount === 1 && !isLoading) {
      event.preventDefault();
      openApp(visibleItems[0].href);
      return;
    }
    if (
      event.key === "Enter" &&
      showSuggestions &&
      activeSuggestion >= 0 &&
      suggestions[activeSuggestion]
    ) {
      event.preventDefault();
      openApp(suggestions[activeSuggestion].href);
    }
  };
  useEffect(() => {
    const list = suggestionsRef.current;
    const option = list?.querySelector<HTMLButtonElement>(
      '[aria-selected="true"]'
    );
    if (!showSuggestions || activeSuggestion < 0 || !list || !option) return;
    // Scroll only the local list, never the workspace or an embedding frame.
    const listBounds = list.getBoundingClientRect();
    const optionBounds = option.getBoundingClientRect();
    const visibleTop = listBounds.top + list.clientTop;
    const visibleBottom = visibleTop + list.clientHeight;
    if (optionBounds.top < visibleTop)
      list.scrollTop += optionBounds.top - visibleTop;
    else if (optionBounds.bottom > visibleBottom)
      list.scrollTop += optionBounds.bottom - visibleBottom;
  }, [showSuggestions, activeSuggestion]);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!launcherShortcutAllowed(event, searchRef.current)) return;
      if ((event.ctrlKey || event.metaKey) && (event.code === "KeyK" || event.key.toLowerCase() === "k")) {
        event.preventDefault();
        searchRef.current?.focus();
        if (query) setSuggestionsOpen(true);
        return;
      }
      if (event.key === "Escape" && query && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        setQuery("");
        setSuggestionsOpen(false);
        setActiveSuggestionHref(null);
        searchRef.current?.focus();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && /^[0-9]$/.test(event.key)) {
        const target = accessibleItems.find(
          item => item.shortcut === event.key
        );
        if (target) {
          event.preventDefault();
          openApp(target.href);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [accessibleItems, query, setLocation]);
  const Arrow = isRtl ? ArrowLeft : ArrowRight;
  return (
    <CounterPage
      page="store-launcher"
      className="launcher-page counter-launcher-page milon-v8-page"
    >
      <div
        ref={containerRef}
        className="launcher-container"
        data-milon-page="StoreAppLauncher"
        data-dashboard-contract="launcher-only"
        data-workspace-launcher-layout="grouped"
        data-launcher-motion={reducedMotion ? "off" : "on"}
        dir={isRtl ? "rtl" : "ltr"}
        lang={locale}
      >
        <header className="launcher-counter-header">
          <div className="launcher-heading">
            <h1 className="launcher-title milon-v8-title">{text("مساحة العمل", "Your workspace")}</h1>
            <p className="launcher-eyebrow"><bdi>{storeName}</bdi></p>
          </div>
          <CustomizeWorkspace items={pinnable} onSaved={()=>{
            setCategory('all');setQuery('');setSuggestionsOpen(false);setActiveSuggestionHref(null);
          }}/>
        </header>
        <div className="launcher-trial-slot">
          <TrialBanner enabled={isAdmin} locale={language} />
        </div>
        <div className="launcher-discovery" data-search-open={showSuggestions}>
          <div
            className="launcher-search-area"
            role="search"
            onBlur={event => {
              // Do not move a result under the pointer between pointerdown and click.
              if (event.relatedTarget instanceof Element && event.relatedTarget.closest('.launcher-tile')) return;
              if (
                !event.currentTarget.contains(
                  event.relatedTarget as Node | null
                )
              ) {
                setSuggestionsOpen(false);
                setActiveSuggestionHref(null);
              }
            }}
          >
            <label className="sr-only" htmlFor="app-launcher-search">
              {searchLabel}
            </label>
            <p id="launcher-search-scope" className="sr-only">
              {text("نطاق البحث", "Search scope")}: {searchScope}
            </p>
            <div className="launcher-search-box">
              <Search
                size={20}
                className="launcher-search-icon"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                id="app-launcher-search"
                name="appLauncherSearch"
                type="search"
                value={query}
                onFocus={() => setSuggestionsOpen(true)}
                onChange={event => {
                  setQuery(event.target.value);
                  setActiveSuggestionHref(null);
                  setSuggestionsOpen(true);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={
                  selectedSection
                    ? `${text("ابحث في", "Search in")} ${searchScope}...`
                    : text("ابحث عن تطبيق...", "Search applications...")
                }
                aria-describedby="launcher-search-scope"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showSuggestions}
                aria-controls={
                  showSuggestions ? "launcher-suggestions" : undefined
                }
                aria-activedescendant={
                  showSuggestions && suggestions[activeSuggestion]
                    ? `launcher-option-${suggestions[activeSuggestion].href.slice(1)}`
                    : undefined
                }
                autoComplete="off"
              />
              {query ? (
                <button
                  type="button"
                  className="launcher-search-clear"
                  onClick={clearSearch}
                  aria-label={text("مسح البحث", "Clear search")}
                >
                  <X size={17} aria-hidden="true" />
                </button>
              ) : (
                <kbd
                  className="launcher-search-shortcut"
                  dir="ltr"
                  aria-hidden="true"
                >
                  Ctrl K
                </kbd>
              )}
            </div>
            {showSuggestions && (
              <div
                ref={suggestionsRef}
                className="launcher-suggestions"
                id="launcher-suggestions"
                role="listbox"
                aria-label={text(
                  "اقتراحات التطبيقات",
                  "Application suggestions"
                )}
              >
                <span
                  className="launcher-suggestions-caption"
                  aria-hidden="true"
                >
                  {text("انتقال سريع", "Quick access")}
                </span>
                {suggestions.map((item, index) => {
                  const Icon = item.icon;
                  const group = categorySections.find(section =>
                    section.hrefs.includes(item.href)
                  );
                  return (
                    <button
                      key={item.href}
                      type="button"
                      id={`launcher-option-${item.href.slice(1)}`}
                      role="option"
                      aria-selected={activeSuggestion === index}
                      aria-label={text(item.label, item.labelEn || item.label)}
                      className="launcher-suggestion"
                      onMouseDown={event => event.preventDefault()}
                      onMouseEnter={() => setActiveSuggestionHref(item.href)}
                      onClick={() => {
                        openApp(item.href);
                      }}
                    >
                      <span
                        className="launcher-suggestion-icon"
                        aria-hidden="true"
                      >
                        <CounterIcon
                          icon={Icon}
                          style={{ color: getMilonAppHue(item.href) }}
                        />
                      </span>
                      <span className="launcher-suggestion-name">
                        <strong>
                          {text(item.label, item.labelEn || item.label)}
                        </strong>
                        <small
                          lang={isRtl ? "en" : "ar"}
                          dir={isRtl ? "ltr" : "rtl"}
                        >
                          {isRtl
                            ? item.labelEn || item.label
                            : item.label}
                        </small>
                      </span>
                      <span className="launcher-suggestion-category">
                        {group ? text(group.title, group.titleEn) : ""}
                      </span>
                      <Arrow size={16} aria-hidden="true" />
                    </button>
                  );
                })}
                <span className="launcher-suggestions-hint">
                  {text(
                    "استخدم الأسهم للتنقل و Enter للفتح",
                    "Use arrow keys to navigate and Enter to open"
                  )}
                </span>
              </div>
            )}
          </div>
          <div className="launcher-category-field" data-chosen={effectiveCategory!=="all"}>
            <label className="sr-only" htmlFor="launcher-category">
              {text(
                "تصفية التطبيقات حسب الفئة",
                "Filter applications by category"
              )}
            </label>
            <select
              id="launcher-category"
              name="appLauncherCategory"
              className="launcher-category-select"
              value={effectiveCategory}
              disabled={isLoading || availableSections.length === 0}
              onChange={event => {
                setCategory(event.target.value);
                setSuggestionsOpen(false);
                setActiveSuggestionHref(null);
              }}
            >
              <option value="all">
                {text("كل الأقسام", "All categories")}
              </option>
              {availableSections.map(section => (
                <option key={section.id} value={section.id}>
                  {text(section.title, section.titleEn)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="launcher-main" aria-busy={isLoading}>
          {!isLoading && availableSections.length > 0 && (
            <p className="launcher-result-count sr-only" aria-live="polite">
              {normalizedQuery
                ? text("نتائج البحث", "Search results")
                : text("التطبيقات المعروضة", "Shown applications")}
              : <bdi>{visibleCount}</bdi> · {searchScope}
            </p>
          )}
          {isLoading ? (
            <div role="status" className="launcher-loading">
              <span className="sr-only">
                {text(
                  "جارٍ تحميل التطبيقات المتاحة",
                  "Loading available applications"
                )}
              </span>
              <div className="workspace-launcher-groups" aria-hidden="true">
                {workspaceLauncherGroups.map(group => (
                  <div key={group.id} className="workspace-launcher-group">
                    <div className="workspace-launcher-group-label-slot" />
                    <div className="launcher-grid workspace-launcher-loading-grid">
                      {Array.from({ length: group.hrefs.length }).map((_, index) => (
                        <div key={index} className="launcher-skeleton" />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : visibleItems.length > 0 ? (
            <div className="launcher-apps">
              <h2 id="launcher-apps-label" className="sr-only">
                {text("تطبيقات المتجر", "Store applications")}
              </h2>
              <div className="workspace-launcher-groups">
                {sections.map((section, index) => (
                  <section
                    key={section.id}
                    className="workspace-launcher-group"
                    data-launcher-group={section.id}
                    aria-labelledby={`launcher-group-${section.id}`}
                  >
                    <h3
                      id={`launcher-group-${section.id}`}
                      className="workspace-launcher-group-label"
                    >
                      <span className="studio-section-mark" aria-hidden="true">
                        {section.id === 'favorites' ? <Star size={17}/> : section.id === 'daily' ? <Layers3 size={17}/> : section.id === 'finance' ? <ChartNoAxesCombined size={17}/> : section.id === 'service' ? <UsersRound size={17}/> : <Settings2 size={17}/>}
                      </span>
                      {text(section.title, section.titleEn)}
                      <span className="studio-quantity" aria-hidden="true" data-count={section.items.length} />
                    </h3>
                    <LauncherGrid
                      items={section.items}
                      locale={locale}
                      labelledBy={`launcher-group-${section.id}`}
                      indexOffset={sections
                        .slice(0, index)
                        .reduce(
                          (count, group) => count + group.items.length,
                          0
                        )}
                    />
                  </section>
                ))}
              </div>
            </div>
          ) : (
            <div className="launcher-empty" role="status">
              <Command size={28} aria-hidden="true" />
              <h2>
                {query
                  ? text("لا توجد تطبيقات مطابقة", "No matching applications")
                  : category !== "all"
                    ? text(
                        "لا توجد تطبيقات في هذه الفئة",
                        "No applications in this category"
                      )
                    : text(
                        "لا توجد تطبيقات متاحة",
                        "No applications available"
                      )}
              </h2>
              <p>
                {query
                  ? text(
                      "جرّب اسماً آخر أو امسح عبارة البحث.",
                      "Try another name or clear your search."
                    )
                  : category !== "all"
                    ? text(
                        "اختر فئة أخرى أو اعرض جميع التطبيقات.",
                        "Choose another category or show all applications."
                      )
                    : text(
                        "ستظهر التطبيقات هنا عند منحك صلاحية الوصول إليها.",
                        "Applications will appear once you are granted access."
                      )}
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                {query && (
                  <button
                    type="button"
                    className="launcher-reset-button"
                    onClick={clearSearch}
                  >
                    {text(
                      "مسح البحث مع إبقاء الفئة",
                      "Clear search, keep category"
                    )}
                  </button>
                )}
                {(query || category !== "all") && (
                  <button
                    type="button"
                    className="launcher-reset-button"
                    onClick={() => {
                      setQuery("");
                      setCategory("all");
                      setSuggestionsOpen(false);
                      setActiveSuggestionHref(null);
                      searchRef.current?.focus();
                    }}
                  >
                    {text("عرض جميع التطبيقات", "Show all applications")}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <WorkspaceStatusStrip storeName={storeName} displayName={displayName} />
    </CounterPage>
  );
}
