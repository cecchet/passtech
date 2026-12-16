"use client";

import { ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ALL_RULESETS, CategoryGroup, DisciplineGroup, EquipmentCategory, Ruleset, getRuleset } from "@/data";
import { SourceDocument } from "@/data/types";
import { CATEGORY_META, CATEGORY_ORDER, DISCIPLINE_GROUP_ORDER, GROUP_COLORS, GROUP_LABELS, GROUP_ORDER, isPerOccupantCategory } from "@/data/categoryMeta";
import { EquipmentForm } from "@/components/EquipmentForm";
import { DISCIPLINE_GROUPS, RulesetPicker, ClassPicker } from "@/components/RulesetPicker";
import { BuyerMode } from "@/components/BuyerMode";
import { ScrutineerMode } from "@/components/ScrutineerMode";
import { TechSheetMode } from "@/components/TechSheetMode";
import { EquipmentSummary, FilledEquipmentSummary } from "@/components/EquipmentSummary";
import { GarageManager } from "@/components/GarageManager";
import { ReferenceView } from "@/components/ReferenceView";
import { ResultRow } from "@/components/ResultRow";
import {
  CategoryResults,
  EligibilityStatus,
  EquipmentEntry,
  evaluateRuleset,
  filterResultsByGroups,
  isEntryEmpty,
  isPendingConditional,
  isViolation,
  overallEligibility,
} from "@/lib/matcher";
import { gearItemLabel } from "@/components/GearItems";
import {
  GarageProfile,
  GearItem,
  UserPreferences,
  loadMyGear,
  saveMyGear,
  newGarageProfile,
  loadGarage,
  saveGarage,
  loadWorkspace,
  saveWorkspace,
  clearWorkspace,
  loadPreferences,
  savePreferences,
  isRulesetPreferred,
} from "@/lib/garage";
import { BUILD_DATE } from "@/lib/version";
import { resizeImageToDataUrl } from "@/lib/imageResize";
import { BrandLogo } from "@/components/BrandLogo";
import { DisciplineIcon } from "@/components/icons/DisciplineIcons";
import { TourId, TutorialActions, TutorialModal, hasTour } from "@/components/TutorialModal";
import { InstallPrompt } from "@/components/InstallPrompt";
import { startCloudSync } from "@/lib/cloudSync";
import { PASSTECH_PRO_URL } from "@/lib/techSheetServer";
import { AccountButton } from "@/components/AccountButton";
import { getAccountState, getServerAccountState, subscribeAccount } from "@/lib/account";

type Mode = "landing" | "reference" | "body-first" | "equipment-first" | "garage" | "buyer" | "scrutineer" | "techsheet";


const reportButtonClass = "flex items-center gap-2 rounded border border-neutral-600 px-5 py-2.5 text-sm font-semibold text-neutral-300 hover:bg-neutral-800";

interface MissingReport {
  category: EquipmentCategory;
  label: string;
  reportedAt: string;
}

// Bump this by hand whenever a new build is deployed — it's shown next to the app title so we can
// tell at a glance whether a user reporting an issue is on the latest version or a stale cached one.

const LEGACY_TUTORIAL_SEEN_KEY = "safety-gear-check:tutorial-seen";
const TOURS_SEEN_KEY = "safety-gear-check:tours-seen";

export default function Home() {
  const [mode, setMode] = useState<Mode>("landing");
  const [rulesetId, setRulesetId] = useState<string>(ALL_RULESETS[0]?.id ?? "");
  const [classId, setClassId] = useState<string | undefined>(undefined);
  const [entries, setEntries] = useState<Partial<Record<EquipmentCategory, EquipmentEntry>>>({});
  const [codriverEntries, setCodriverEntries] = useState<Partial<Record<EquipmentCategory, EquipmentEntry>>>({});
  const [hasCodriver, setHasCodriver] = useState(false);
  const [carPhotoDataUrl, setCarPhotoDataUrl] = useState<string | undefined>(undefined);
  const [carNote, setCarNote] = useState<string | undefined>(undefined);
  const [activeGroups, setActiveGroups] = useState<Set<CategoryGroup>>(new Set(["driver", "car", "rollcage"]));
  const [missingReports, setMissingReports] = useState<MissingReport[]>([]);
  const [onlyHaveEquipment, setOnlyHaveEquipment] = useState(false);
  const [hideNotRequired, setHideNotRequired] = useState(false);
  const [activeDisciplines, setActiveDisciplines] = useState<Set<DisciplineGroup>>(new Set(DISCIPLINE_GROUP_ORDER));
  /** "My preferred sanctioning bodies" — set in My Gear, seeds body-first's ruleset/class on load and narrows equipment-first's results (see usePreferredBodiesFilter below). */
  const [preferences, setPreferences] = useState<UserPreferences>({});
  /** Session-only override for the preferred-bodies narrowing below — lets a user see everything in equipment-first without leaving the page to edit their preferences. Not persisted; always starts true. */
  const [usePreferredBodiesFilter, setUsePreferredBodiesFilter] = useState(true);
  /** Whether the user has actually narrowed anything down in My Gear's per-discipline body list — an empty/absent preferences object means there's nothing for usePreferredBodiesFilter to apply. */
  const hasPreferredBodies = Object.keys(preferences.preferredBodiesByDiscipline ?? {}).length > 0;
  const [hydrated, setHydrated] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [activeTour, setActiveTour] = useState<TourId | null>(null);
  const [toursSeen, setToursSeen] = useState<Partial<Record<TourId, boolean>>>({});
  /** Bumped by the Buyer/Scrutineer tours' startDemoItem action — each mode watches this itself and fills in a demo item, since their scanned-item state is local to those components, not reachable from page.tsx the way the ruleset/class actions are. */
  const [demoItemTrigger, setDemoItemTrigger] = useState(0);
  /** True while My Gear is mid-way through creating a new gear set (mode choice or Automatic mode) — blocks navigating away so Cancel/Save to My Gear are the only two ways out. */
  const [blockMainMenuNav, setBlockMainMenuNav] = useState(false);
  /** Set when body-first/equipment-first mode was entered by loading a saved gear set from My Gear
   * (see handleLoadGarageProfile) — a snapshot of that profile's content as of the moment it was
   * loaded, so later edits can be compared against it to detect unsaved changes. Null when the
   * workspace was built from scratch (no saved profile backing it), in which case the old
   * "Save this gear to My Gear" (create new) flow still applies. */
  const [loadedGarageProfile, setLoadedGarageProfile] = useState<{
    id: string;
    name: string;
    entries: Partial<Record<EquipmentCategory, EquipmentEntry>>;
    codriverEntries: Partial<Record<EquipmentCategory, EquipmentEntry>>;
    hasCodriver: boolean;
    carPhotoDataUrl?: string;
    carNote?: string;
    /** Set when one piece of gear was loaded on its own (not a gear set): its id and category. */
    itemId?: string;
    category?: EquipmentCategory;
  } | null>(null);
  /** Arms the Discard/Save/Cancel choice on Back to My Gear once there are unsaved changes — mirrors the pattern in GarageManager's own Cancel button. */
  const [confirmingBackNav, setConfirmingBackNav] = useState(false);
  /** Set when "Save changes to this gear set" (from the Back to My Gear choice) fails, so the choice stays open with an explanation instead of silently losing the changes. */
  const [backNavSaveError, setBackNavSaveError] = useState<string | null>(null);
  /** Which gear set's action menu to reopen the next time GarageManager mounts — set right before navigating back to My Gear from body-first/equipment-first, so returning lands back on the same gear set instead of a blank list. Consumed once by GarageManager (see onReopenConsumed). */
  const [reopenGarageProfileId, setReopenGarageProfileId] = useState<string | null>(null);

  // Signed in on a Pro plan: PassTech Pro (its logo and PRO badge in the header).
  const account = useSyncExternalStore(subscribeAccount, getAccountState, getServerAccountState);

  // Cloud sync of My gear and tech sheets, for Pro accounts (lib/cloudSync.ts).
  useEffect(() => {
    startCloudSync();
  }, []);

  // One-time hydration on mount (must run client-side only, after SSR's default-state render).
  useEffect(() => {
    void (async () => {
      try {
        const saved = await loadWorkspace();
        if (saved) {
          if (saved.entries) setEntries(saved.entries);
          if (saved.codriverEntries) setCodriverEntries(saved.codriverEntries);
          if (typeof saved.hasCodriver === "boolean") setHasCodriver(saved.hasCodriver);
          if (saved.carPhotoDataUrl) setCarPhotoDataUrl(saved.carPhotoDataUrl);
          if (saved.carNote) setCarNote(saved.carNote);
          if (saved.activeGroups) setActiveGroups(new Set(saved.activeGroups as CategoryGroup[]));
          if (saved.rulesetId) setRulesetId(saved.rulesetId);
          if (saved.classId) setClassId(saved.classId);
          if (saved.mode) setMode(saved.mode as Mode);
          if (saved.missingReports) setMissingReports(saved.missingReports);
          if (typeof saved.onlyHaveEquipment === "boolean") setOnlyHaveEquipment(saved.onlyHaveEquipment);
          if (typeof saved.hideNotRequired === "boolean") setHideNotRequired(saved.hideNotRequired);
          if (saved.activeDisciplines) setActiveDisciplines(new Set(saved.activeDisciplines as DisciplineGroup[]));
        }
      } catch {
        // ignore corrupt/unavailable storage
      }
      try {
        const rawToursSeen = window.localStorage.getItem(TOURS_SEEN_KEY);
        if (rawToursSeen) {
          setToursSeen(JSON.parse(rawToursSeen));
        } else if (window.localStorage.getItem(LEGACY_TUTORIAL_SEEN_KEY)) {
          // Pre-dates the per-page tours — the visitor has already seen the landing intro, but every
          // page-specific tour below is new to them and should still auto-launch on first visit.
          setToursSeen({ landing: true });
        }
      } catch {
        // ignore corrupt/unavailable storage
      }
      try {
        setPreferences(loadPreferences());
      } catch {
        // ignore corrupt/unavailable storage
      }
      setHydrated(true);
    })();
  }, []);

  // Auto-launches each page's own tour the first time it's visited — but never interrupts a tour
  // already in progress, and garage/My Gear (opt-in via the button below) and Buyer/Scrutineer
  // mode (no tour of their own yet) are excluded.
  /* eslint-disable react-hooks/set-state-in-effect -- opens a tour in response to a mode change (an external-ish navigation event), not something derivable during render */
  useEffect(() => {
    if (!hydrated || activeTour || mode === "garage" || !hasTour(mode)) return;
    if (!toursSeen[mode]) setActiveTour(mode);
  }, [mode, hydrated, activeTour, toursSeen]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Switching mode swaps in an entirely different page of content, but the browser keeps whatever
  // scroll offset it had — on a long My Gear list that can leave the new page scrolled to (or past)
  // its own bottom instead of showing it from the top.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [mode]);

  const closeTutorial = () => {
    if (activeTour) {
      setToursSeen((prev) => {
        const next = { ...prev, [activeTour]: true };
        window.localStorage.setItem(TOURS_SEEN_KEY, JSON.stringify(next));
        return next;
      });
    }
    setActiveTour(null);
  };

  const showTutorialForCurrentPage = () => {
    if (hasTour(mode)) setActiveTour(mode);
  };

  useEffect(() => {
    if (!hydrated) return;
    void saveWorkspace({
      entries,
      codriverEntries,
      hasCodriver,
      carPhotoDataUrl,
      carNote,
      rulesetId,
      classId,
      mode,
      missingReports,
      onlyHaveEquipment,
      hideNotRequired,
      activeGroups: Array.from(activeGroups),
      activeDisciplines: Array.from(activeDisciplines),
    });
  }, [
    entries,
    codriverEntries,
    hasCodriver,
    carPhotoDataUrl,
    carNote,
    rulesetId,
    classId,
    mode,
    missingReports,
    onlyHaveEquipment,
    hideNotRequired,
    activeGroups,
    activeDisciplines,
    hydrated,
  ]);

  const toggleDiscipline = (group: DisciplineGroup) => {
    setActiveDisciplines((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  };
  const selectAllDisciplines = () => setActiveDisciplines(new Set(DISCIPLINE_GROUP_ORDER));
  const deselectAllDisciplines = () => setActiveDisciplines(new Set());

  const handleRulesetChange = (id: string) => {
    setRulesetId(id);
    setClassId(undefined);
  };

  const handlePreferencesChange = (next: UserPreferences) => {
    setPreferences(next);
    savePreferences(next);
  };

  const tutorialActions: TutorialActions = {
    selectRuleset: handleRulesetChange,
    selectClass: setClassId,
    startDemoItem: () => setDemoItemTrigger((n) => n + 1),
  };

  const handleChange = (category: EquipmentCategory, entry: EquipmentEntry) => {
    setEntries((prev) => ({ ...prev, [category]: entry }));
  };

  const handleCodriverChange = (category: EquipmentCategory, entry: EquipmentEntry) => {
    setCodriverEntries((prev) => ({ ...prev, [category]: entry }));
  };

  const handleReportMissing = (category: EquipmentCategory, label: string) => {
    setMissingReports((prev) => [...prev, { category, label, reportedAt: new Date().toISOString() }]);
  };

  const handleCodriverReportMissing = (category: EquipmentCategory, label: string) => handleReportMissing(category, `Codriver — ${label}`);

  const handleLoadGarageProfile = (profile: GarageProfile, target: "body-first" | "equipment-first", item?: GearItem) => {
    setEntries({ ...profile.entries });
    setCodriverEntries({ ...(profile.codriverEntries ?? {}) });
    setHasCodriver(!!profile.hasCodriver);
    setCarPhotoDataUrl(profile.carPhotoDataUrl);
    setCarNote(profile.carNote);
    setLoadedGarageProfile({
      id: profile.id,
      name: profile.name,
      entries: { ...profile.entries },
      codriverEntries: { ...(profile.codriverEntries ?? {}) },
      hasCodriver: !!profile.hasCodriver,
      carPhotoDataUrl: profile.carPhotoDataUrl,
      carNote: profile.carNote,
      itemId: item?.id,
      category: item?.category,
    });
    setConfirmingBackNav(false);
    setBackNavSaveError(null);
    if (target === "body-first" && preferences.preferredRulesetId) {
      const preferred = getRuleset(preferences.preferredRulesetId);
      if (preferred) {
        setRulesetId(preferred.id);
        setClassId(preferred.classes?.some((c) => c.id === preferences.preferredClassId) ? preferences.preferredClassId : undefined);
      }
    }
    setMode(target);
  };

  // One piece of gear from My Gear checked on its own: a workspace holding just it.
  const handleCheckGarageItem = (item: GearItem, target: "body-first" | "equipment-first") =>
    handleLoadGarageProfile({ ...newGarageProfile(gearItemLabel(item)), id: item.id, entries: { [item.category]: item.entry } }, target, item);

  const handleSaveToGarage = async (name: string): Promise<boolean> => {
    const profile = {
      ...newGarageProfile(name),
      entries: { ...entries },
      hasCodriver,
      codriverEntries: { ...codriverEntries },
      carPhotoDataUrl,
      carNote,
    };
    return saveGarage([...(await loadGarage()), profile]);
  };

  // Writes the workspace's current entries back into the specific gear set that was loaded from My
  // Gear (see loadedGarageProfile), instead of creating a new one — this is what "Update this gear"
  // does in body-first/equipment-first mode once the user has actually changed something.
  const handleUpdateLoadedProfile = async (): Promise<boolean> => {
    if (!loadedGarageProfile) return false;
    if (loadedGarageProfile.itemId && loadedGarageProfile.category) {
      // One piece of gear: its entry goes back on the item (every set using it sees the change).
      const { itemId, category } = loadedGarageProfile;
      const entry = entries[category] ?? { category };
      const gear = await loadMyGear();
      const ok = await saveMyGear({ ...gear, items: gear.items.map((i) => (i.id === itemId ? { ...i, entry, updatedAt: new Date().toISOString() } : i)) });
      if (ok) setLoadedGarageProfile((prev) => (prev ? { ...prev, entries: { ...entries } } : prev));
      return ok;
    }
    const all = await loadGarage();
    const patch = { entries: { ...entries }, hasCodriver, codriverEntries: { ...codriverEntries }, carPhotoDataUrl, carNote };
    const updated = all.map((p) => (p.id === loadedGarageProfile.id ? { ...p, ...patch, updatedAt: new Date().toISOString() } : p));
    const ok = await saveGarage(updated);
    if (ok) setLoadedGarageProfile((prev) => (prev ? { ...prev, ...patch } : prev));
    return ok;
  };

  const handleCarPhotoChange = async (file: File) => {
    setCarPhotoDataUrl(await resizeImageToDataUrl(file, 1600, 0.85));
  };

  const clearAll = () => {
    setEntries({});
    setCodriverEntries({});
    setCarPhotoDataUrl(undefined);
    setCarNote(undefined);
    setLoadedGarageProfile(null);
    void clearWorkspace();
  };

  const copyMissingReports = async () => {
    const text = missingReports.map((r) => `- [${r.category}] ${r.label} (reported ${r.reportedAt})`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Copied!");
    } catch {
      setCopyStatus("Couldn't copy — select and copy manually.");
    }
    setTimeout(() => setCopyStatus(null), 3000);
  };

  const missingReportsMailto = useMemo(() => {
    const subject = `PassTech — certification report (${missingReports.length})`;
    const body = missingReports.map((r) => `- [${r.category}] ${r.label} (reported ${r.reportedAt})`).join("\n");
    return `mailto:passtech@frogracing.us?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }, [missingReports]);

  const ruleset = getRuleset(rulesetId);
  // Ignore a stale classId left over from a different ruleset (e.g. after switching bodies, or
  // loading an older saved session) rather than silently applying another body's class overrides.
  const activeClassId = ruleset?.classes?.some((c) => c.id === classId) ? classId : undefined;
  // One piece of gear checked on its own (from My Gear): only its category counts, whatever the groups.
  const onlyCategory = (mode === "body-first" || mode === "equipment-first") && loadedGarageProfile?.category ? loadedGarageProfile.category : undefined;
  const scopeResults = (results: CategoryResults): CategoryResults => {
    if (!onlyCategory) return filterResultsByGroups(results, activeGroups);
    return results[onlyCategory] ? { [onlyCategory]: results[onlyCategory] } : {};
  };
  const resultsForSelected = useMemo(
    () => (ruleset ? scopeResults(evaluateRuleset(ruleset, entries, undefined, activeClassId)) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scopeResults reads onlyCategory/activeGroups
    [ruleset, entries, activeGroups, activeClassId, onlyCategory]
  );
  const showCodriver = !!ruleset?.supportsCodriver;
  const codriverResultsForSelected = useMemo(() => {
    if (!ruleset || !showCodriver || !hasCodriver) return {};
    const raw = filterResultsByGroups(evaluateRuleset(ruleset, codriverEntries, undefined, activeClassId), activeGroups);
    // The codriver only has their own gear (helmet...shoes, seat, belts, window net) — evaluateRuleset
    // computes every category against codriverEntries, so shared car items (fuel cell, rollover
    // protection, etc.) would otherwise show up as bogus codriver violations since nothing is entered
    // for them there.
    const perOccupant: CategoryResults = {};
    (Object.keys(raw) as EquipmentCategory[]).forEach((category) => {
      if (isPerOccupantCategory(category)) perOccupant[category] = raw[category];
    });
    return perOccupant;
  }, [ruleset, showCodriver, hasCodriver, codriverEntries, activeGroups, activeClassId]);

  const allResults = useMemo(
    () => ALL_RULESETS.map((rs) => {
      const results = scopeResults(evaluateRuleset(rs, entries));

      // Codriver gear only matters for rulesets that actually have a codriver — everywhere else
      // it's simply not part of that body's tech inspection, so it can't affect eligibility there.
      const codriverApplicable = hasCodriver && !!rs.supportsCodriver;
      let codriverResults: CategoryResults | undefined;
      if (codriverApplicable) {
        const rawCodriver = filterResultsByGroups(evaluateRuleset(rs, codriverEntries), activeGroups);
        const perOccupant: CategoryResults = {};
        (Object.keys(rawCodriver) as EquipmentCategory[]).forEach((category) => {
          if (isPerOccupantCategory(category)) perOccupant[category] = rawCodriver[category];
        });
        codriverResults = perOccupant;
      }

      if (!onlyHaveEquipment) {
        const status = codriverApplicable ? worseEligibility(overallEligibility(results), overallEligibility(codriverResults!)) : overallEligibility(results);
        return { rs, results, codriverResults, status, needsMoreGear: false };
      }

      // "Only check the equipment I have": drop categories with no data entered from eligibility
      // entirely, instead of letting them fail the ruleset outright. Missing *required*
      // categories are flagged separately below, as a caveat rather than a hard failure.
      const dropEmpty = (all: CategoryResults, entrySource: Partial<Record<EquipmentCategory, EquipmentEntry>>): [CategoryResults, boolean] => {
        const have: CategoryResults = {};
        let missingRequired = false;
        (Object.keys(all) as EquipmentCategory[]).forEach((category) => {
          if (isEntryEmpty(category, entrySource[category])) {
            if (all[category]!.requirement === "required") missingRequired = true;
            return;
          }
          have[category] = all[category];
        });
        return [have, missingRequired];
      };

      const [haveResults, missingRequired] = dropEmpty(results, entries);
      let status = overallEligibility(haveResults);
      let anyMissingRequired = missingRequired;
      if (codriverApplicable) {
        const [haveCodriverResults, codriverMissingRequired] = dropEmpty(codriverResults!, codriverEntries);
        status = worseEligibility(status, overallEligibility(haveCodriverResults));
        anyMissingRequired = anyMissingRequired || codriverMissingRequired;
      }
      return { rs, results, codriverResults, status, needsMoreGear: anyMissingRequired && status !== "not_eligible" };
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scopeResults reads onlyCategory/activeGroups
    [entries, codriverEntries, hasCodriver, activeGroups, onlyHaveEquipment, onlyCategory]
  );

  // The preferred-bodies list (My Gear) replaces the coarse discipline checkboxes when active — it's
  // a finer-grained version of the same idea, not an additional AND'd-together restriction, so a
  // discipline the checkboxes have narrowed away wouldn't silently hide preferred bodies within it.
  const disciplineFilteredResults = useMemo(
    () =>
      allResults.filter((r) =>
        usePreferredBodiesFilter && hasPreferredBodies ? isRulesetPreferred(r.rs, preferences) : activeDisciplines.has(r.rs.disciplineGroup)
      ),
    [allResults, activeDisciplines, preferences, usePreferredBodiesFilter, hasPreferredBodies]
  );

  const hasAnyEquipmentEntered =
    CATEGORY_ORDER.some((c) => !isEntryEmpty(c, entries[c])) || (hasCodriver && CATEGORY_ORDER.some((c) => !isEntryEmpty(c, codriverEntries[c])));

  const eligible = disciplineFilteredResults.filter((r) => r.status === "eligible");
  const eligibleConditional = disciplineFilteredResults.filter((r) => r.status === "eligible_conditional");
  const notEligible = disciplineFilteredResults.filter((r) => r.status === "not_eligible");

  // For each provided category: how many of the currently-filtered rulesets accept it (status
  // ok/recommended_only) — the little green badge on the Equipment Summary icons in Option 3.
  // Driver and codriver items are counted independently since they're different physical pieces
  // of gear that can each satisfy a different set of bodies.
  const filledCategoryEligibility = useMemo(() => {
    const counts: Partial<Record<EquipmentCategory, number>> = {};
    CATEGORY_ORDER.forEach((category) => {
      if (isEntryEmpty(category, entries[category])) return;
      counts[category] = disciplineFilteredResults.filter(({ results }) => {
        const result = results[category];
        return result && (result.status === "ok" || result.status === "recommended_only");
      }).length;
    });
    return counts;
  }, [disciplineFilteredResults, entries]);

  const codriverFilledEligibility = useMemo(() => {
    if (!hasCodriver) return {};
    const counts: Partial<Record<EquipmentCategory, number>> = {};
    CATEGORY_ORDER.forEach((category) => {
      if (isEntryEmpty(category, codriverEntries[category])) return;
      counts[category] = disciplineFilteredResults.filter(({ codriverResults }) => {
        const result = codriverResults?.[category];
        return result && (result.status === "ok" || result.status === "recommended_only");
      }).length;
    });
    return counts;
  }, [disciplineFilteredResults, codriverEntries, hasCodriver]);

  // jsPDF is only needed once someone actually asks for a report, so it's dynamically imported
  // here rather than pulled into the main bundle for every visitor.
  const handleDownloadReferenceReport = async () => {
    if (!ruleset) return;
    const { downloadReferenceReport } = await import("@/lib/pdfReport");
    await downloadReferenceReport(ruleset, activeClassId, activeGroups);
  };

  const handleDownloadBodyFirstReport = async () => {
    if (!ruleset) return;
    const { downloadBodyFirstReport } = await import("@/lib/pdfReport");
    const withCodriver = showCodriver && hasCodriver;
    await downloadBodyFirstReport(
      ruleset,
      resultsForSelected ?? {},
      withCodriver,
      codriverResultsForSelected,
      withCodriver,
      entries,
      codriverEntries,
      carPhotoDataUrl,
      carNote,
      hideNotRequired
    );
  };

  const handleDownloadEquipmentFirstReport = async () => {
    const { downloadEquipmentFirstReport } = await import("@/lib/pdfReport");
    await downloadEquipmentFirstReport(disciplineFilteredResults, onlyHaveEquipment, entries, codriverEntries, carPhotoDataUrl, carNote, hideNotRequired);
  };

  // Whether the workspace has actually diverged from the My Gear profile it was loaded from —
  // drives the Discard/Save/Cancel choice on Back to My Gear below.
  const hasGarageChanges =
    !!loadedGarageProfile &&
    JSON.stringify({ entries, hasCodriver, codriverEntries, carPhotoDataUrl, carNote }) !==
      JSON.stringify({
        entries: loadedGarageProfile.entries,
        hasCodriver: loadedGarageProfile.hasCodriver,
        codriverEntries: loadedGarageProfile.codriverEntries,
        carPhotoDataUrl: loadedGarageProfile.carPhotoDataUrl,
        carNote: loadedGarageProfile.carNote,
      });

  // body-first/equipment-first are only ever entered by loading a saved gear set from My Gear (see
  // handleLoadGarageProfile) — there's no other way in — so for those two modes "back" always means
  // My Gear specifically, not the landing page.
  const isGarageCheckMode = mode === "body-first" || mode === "equipment-first";
  const backLabel = isGarageCheckMode ? "← Back to My Gear" : "← Back to main menu";
  const backTarget: Mode = isGarageCheckMode ? "garage" : "landing";

  const navigateToGarage = (reopenId: string | null) => {
    setConfirmingBackNav(false);
    setBackNavSaveError(null);
    setReopenGarageProfileId(reopenId);
    setMode("garage");
  };

  const requestBackNav = () => {
    if (!isGarageCheckMode) {
      setMode(backTarget);
      return;
    }
    if (hasGarageChanges) {
      setConfirmingBackNav(true);
    } else {
      navigateToGarage(loadedGarageProfile?.id ?? null);
    }
  };

  const discardBackNav = () => navigateToGarage(loadedGarageProfile?.id ?? null);

  const saveAndBackNav = async () => {
    const ok = await handleUpdateLoadedProfile();
    if (ok) {
      navigateToGarage(loadedGarageProfile?.id ?? null);
    } else {
      setBackNavSaveError("Couldn't save — browser storage is full. Free up space (delete an old gear set, or remove some photos) and try again.");
    }
  };

  const cancelBackNav = () => {
    setConfirmingBackNav(false);
    setBackNavSaveError(null);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-3">
            <BrandLogo />
            <div>
              <h1 className="flex items-center gap-2 text-2xl font-bold">
                PassTech{account.pro && <span className="rounded bg-red-600 px-1.5 text-sm font-black text-white">PRO</span>}{" "}
                <span className="text-xs font-normal text-neutral-500">({BUILD_DATE} release)</span>
              </h1>
              <p className="text-xs text-neutral-400">
                Racer Safety Gear Checker — by{" "}
                <a href="https://www.frogracing.us" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-neutral-300">
                  Frog Racing
                </a>
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <AccountButton />
            <a
              href="https://youtu.be/VSg-Xk5ujWg"
              target="_blank"
              rel="noopener noreferrer"
              title="PassTech highlight video"
              aria-label="PassTech highlight video"
              className="block h-[30px] shrink-0 overflow-hidden rounded border border-neutral-600 bg-white hover:border-neutral-400"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
              <img src="/frog-racing-video.jpg" alt="" className="block h-full w-auto" />
            </a>
            {hasTour(mode) && (
              <button
                type="button"
                onClick={showTutorialForCurrentPage}
                className="rounded border border-neutral-600 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"
              >
                How it works
              </button>
            )}
            <a
              href="https://cecchet.github.io/passtech/passtech-user-manual.html"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded border border-neutral-600 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"
            >
              User manual
            </a>
            {(mode === "body-first" || mode === "equipment-first") && (
              <button
                type="button"
                onClick={clearAll}
                className="rounded border border-neutral-600 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"
              >
                Clear all entries
              </button>
            )}
          </div>
        </div>
        {isGarageCheckMode && (
          <div className="mt-2 rounded-lg border border-amber-700 bg-amber-950 p-3 text-sm text-amber-200">
            <p>
              <strong>This is a pre-screening tool, not a certification.</strong> It checks the standard number and dates
              you enter against each sanctioning body&apos;s published rules as of the &quot;last reviewed&quot; date shown
              per result. A tech inspector/scrutineer still makes the final call at the event — always verify against the
              current official rulebook before you rely on this.
            </p>
          </div>
        )}
      </header>

      {mode === "landing" && <InstallPrompt />}

      {mode === "landing" && (
        <>
          <p className="mb-3 text-sm font-semibold text-neutral-200">Click on one of the following options:</p>
          <section className="grid gap-4 sm:grid-cols-2">
            <LandingCard
              number={1}
              title="Check the rules"
              description="Check the rulebook and see what is required for each safety gear category based on the current rules."
              icon="/frog-option1.jpg"
              onClick={() => setMode("reference")}
            />
            <LandingCard
              number={2}
              title="My gear"
              description="Keep your helmet and other safety gear, alone or in gear sets, apply for tech stickers, and check it against a sanctioning body's rules or see everywhere it's eligible to race."
              icon="/frog-mygear.jpg"
              onClick={() => setMode("garage")}
            />
            <LandingCard
              number={3}
              title="Buyer mode"
              description="Check the gear before you buy it! Photograph or describe one item — a helmet for sale, say — and see every sanctioning body it's eligible for."
              icon="/buyer-mode.jpg"
              onClick={() => setMode("buyer")}
            />
            <LandingCard
              number={4}
              title="Scrutineer mode"
              description="Check if the gear is good for an event. Pick a discipline/body/class, then scan gear one piece at a time for a quick pass/fail call."
              icon="/scrutineer-mode.jpg"
              onClick={() => setMode("scrutineer")}
            />
            <LandingCard
              number={5}
              title="Pre-fill my tech sheet"
              description="Fill in your car's tech inspection sheet from My gear, with photos, then submit it to the event or export it for the scrutineer."
              icon="/tech-sheets/ara-tech-form.jpg"
              onClick={() => setMode("techsheet")}
            />
            <LandingCard
              number={6}
              title="Find a fabricator or scrutineer"
              description="Roll cage fabricators and scrutineers near you, from the directory on PassTech Pro (opens in a new tab)."
              icon="/passtech-pro-logo.png"
              onClick={() => window.open(`${PASSTECH_PRO_URL}/?directory`, "_blank", "noopener")}
            />
          </section>
        </>
      )}

      {mode !== "landing" && !confirmingBackNav && (
        <button
          type="button"
          disabled={blockMainMenuNav}
          onClick={requestBackNav}
          title={blockMainMenuNav ? "Finish entering this gear set first — Cancel or Save to My Gear." : undefined}
          className="mb-4 text-sm font-semibold text-amber-400 hover:text-amber-300 disabled:cursor-not-allowed disabled:text-neutral-600 disabled:hover:text-neutral-600"
        >
          {backLabel}
        </button>
      )}

      {mode !== "landing" && confirmingBackNav && (
        <div className="mb-4 flex flex-col gap-3">
          <span className="text-base font-semibold text-red-400">
            You have unsaved changes to &quot;{loadedGarageProfile?.name}&quot; — what do you want to do?
          </span>
          {backNavSaveError && <span className="text-sm text-red-400">{backNavSaveError}</span>}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={saveAndBackNav}
              className="rounded border border-emerald-700 bg-emerald-950 px-4 py-2 text-sm font-semibold text-emerald-200 hover:bg-emerald-900"
            >
              💾 Save changes to this gear set
            </button>
            <button
              type="button"
              onClick={discardBackNav}
              className="rounded border border-red-500 bg-red-900 px-4 py-2 text-sm font-semibold text-red-100 hover:bg-red-800"
            >
              Discard changes
            </button>
            <button
              type="button"
              onClick={cancelBackNav}
              className="rounded border border-neutral-600 px-4 py-2 text-sm text-neutral-300 hover:bg-neutral-800"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {(mode === "reference" || (isGarageCheckMode && !onlyCategory)) && (
        <GroupFilter
          active={activeGroups}
          onChange={setActiveGroups}
          extra={
            mode === "equipment-first" ? (
              <>
                <label
                  id="tutorial-only-have-equipment"
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium ${
                    onlyHaveEquipment ? "border-amber-700 text-amber-400 bg-neutral-900" : "border-neutral-700 text-neutral-500"
                  }`}
                >
                  <input type="checkbox" checked={onlyHaveEquipment} onChange={(e) => setOnlyHaveEquipment(e.target.checked)} />
                  Only check the equipment I have
                </label>
                <label
                  id="tutorial-hide-not-required"
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium ${
                    hideNotRequired ? "border-amber-700 text-amber-400 bg-neutral-900" : "border-neutral-700 text-neutral-500"
                  }`}
                >
                  <input type="checkbox" checked={hideNotRequired} onChange={(e) => setHideNotRequired(e.target.checked)} />
                  Hide <b>Not Required</b> Gear
                </label>
              </>
            ) : mode === "body-first" ? (
              <label
                id="tutorial-hide-not-required"
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium ${
                  hideNotRequired ? "border-amber-700 text-amber-400 bg-neutral-900" : "border-neutral-700 text-neutral-500"
                }`}
              >
                <input type="checkbox" checked={hideNotRequired} onChange={(e) => setHideNotRequired(e.target.checked)} />
                Hide <b>Not Required</b> Gear
              </label>
            ) : undefined
          }
        />
      )}

      {mode === "reference" && (
        <section>
          <h2 className="mb-4 flex items-center gap-3 text-xl font-semibold text-amber-400">
            {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
            <img src="/frog-option1.jpg" alt="" className="h-12 w-12 shrink-0 rounded-lg bg-neutral-800 object-cover" />
            Sanctioning body requirements
          </h2>

          <RulesetPicker value={rulesetId} onChange={handleRulesetChange} />

          {ruleset?.classes && <ClassPicker classes={ruleset.classes} value={activeClassId} onChange={setClassId} />}

          {ruleset && <SourceLine ruleset={ruleset} showTechSheet />}

          {ruleset && (
            <EquipmentSummary
              ruleset={ruleset}
              classId={activeClassId}
              activeGroups={activeGroups}
              footerActions={
                <button type="button" onClick={handleDownloadReferenceReport} className={reportButtonClass}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
                  <img src="/pdf-export.png" alt="" className="h-5 w-5 shrink-0 object-contain" />
                  Download PDF report
                </button>
              }
            />
          )}

          {ruleset && <ReferenceView ruleset={ruleset} activeGroups={activeGroups} classId={activeClassId} />}
        </section>
      )}

      {mode === "body-first" && (
        <section>
          <h2 className="mb-4 flex items-center gap-3 text-xl font-semibold text-amber-400">
            {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
            <img src="/frog-option2.jpg" alt="" className="h-12 w-12 shrink-0 rounded-lg bg-neutral-800 object-cover" />
            Will my {onlyCategory ? CATEGORY_META[onlyCategory].label.toLowerCase() : "equipment"} pass tech?
          </h2>

          <RulesetPicker value={rulesetId} onChange={handleRulesetChange} />

          {ruleset?.classes && <ClassPicker classes={ruleset.classes} value={activeClassId} onChange={setClassId} />}

          {showCodriver && !onlyCategory && (
            <label className="mb-4 flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
              <input type="checkbox" checked={hasCodriver} onChange={(e) => setHasCodriver(e.target.checked)} />
              {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
              <img src="/frog-codriver.jpg" alt="" className="h-12 w-auto shrink-0 rounded-lg bg-neutral-800 object-contain" />
              Add codriver gear
            </label>
          )}

          {ruleset && <SourceLine ruleset={ruleset} showTechSheet />}

          {ruleset && (
            <EquipmentSummary
              ruleset={ruleset}
              classId={activeClassId}
              activeGroups={activeGroups}
              results={resultsForSelected}
              entries={entries}
              hasCodriver={showCodriver && hasCodriver}
              codriverResults={codriverResultsForSelected}
              codriverEntries={codriverEntries}
              carPhotoDataUrl={carPhotoDataUrl}
              carNote={carNote}
              onCarPhotoChange={handleCarPhotoChange}
              onRemoveCarPhoto={() => setCarPhotoDataUrl(undefined)}
              onCarNoteChange={(note) => setCarNote(note || undefined)}
              gearName={loadedGarageProfile?.name}
              actions={!loadedGarageProfile && <SaveToGarageButton onSave={handleSaveToGarage} />}
              footerActions={
                <button type="button" onClick={handleDownloadBodyFirstReport} className={reportButtonClass}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
                  <img src="/pdf-export.png" alt="" className="h-5 w-5 shrink-0 object-contain" />
                  Download PDF report
                </button>
              }
            />
          )}

          {ruleset && (
            <div id="tutorial-verdict">
              <PassTechVerdict
                results={resultsForSelected ?? {}}
                codriverResults={showCodriver && hasCodriver ? codriverResultsForSelected : undefined}
                perOccupantAsDriverGroup={showCodriver && hasCodriver}
              />
            </div>
          )}

          {showCodriver ? (
            <>
              <EquipmentForm
                onlyCategory={onlyCategory}
                entries={entries}
                onChange={handleChange}
                onReportMissing={handleReportMissing}
                results={resultsForSelected}
                activeGroups={intersectGroups(activeGroups, ["driver"])}
                orderResetKey={rulesetId}
                perOccupantAsDriverGroup={hasCodriver}
                showPhotoUpload
                hideNotRequired={hideNotRequired && !onlyCategory}
                showMediaLinks
                sourceDocuments={ruleset?.sourceDocuments}
              />
              {hasCodriver && (
                <CodriverGearSection
                  entries={codriverEntries}
                  onChange={handleCodriverChange}
                  onReportMissing={handleCodriverReportMissing}
                  results={codriverResultsForSelected}
                  activeGroups={activeGroups}
                  orderResetKey={rulesetId}
                  hideNotRequired={hideNotRequired && !onlyCategory}
                  showMediaLinks
                  sourceDocuments={ruleset?.sourceDocuments}
                />
              )}
              <EquipmentForm
                onlyCategory={onlyCategory}
                entries={entries}
                onChange={handleChange}
                onReportMissing={handleReportMissing}
                results={resultsForSelected}
                activeGroups={intersectGroups(activeGroups, ["car", "rollcage"])}
                orderResetKey={rulesetId}
                perOccupantAsDriverGroup={hasCodriver}
                showPhotoUpload
                hideNotRequired={hideNotRequired && !onlyCategory}
                showMediaLinks
                sourceDocuments={ruleset?.sourceDocuments}
              />
            </>
          ) : (
            <EquipmentForm
              onlyCategory={onlyCategory}
              entries={entries}
              onChange={handleChange}
              onReportMissing={handleReportMissing}
              results={resultsForSelected}
              activeGroups={activeGroups}
              orderResetKey={rulesetId}
              showPhotoUpload
              hideNotRequired={hideNotRequired && !onlyCategory}
              showMediaLinks
              sourceDocuments={ruleset?.sourceDocuments}
            />
          )}
        </section>
      )}

      {mode === "equipment-first" && (
        <section>
          <h2 className="mb-4 flex items-center gap-3 text-xl font-semibold text-amber-400">
            {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
            <img src="/frog-option3.jpg" alt="" className="h-12 w-12 shrink-0 rounded-lg bg-neutral-800 object-cover" />
            Where can my {onlyCategory ? CATEGORY_META[onlyCategory].label.toLowerCase() : "equipment"} race?
          </h2>

          {!onlyCategory && (
          <label id="tutorial-codriver-toggle" className="mb-4 flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
            <input type="checkbox" checked={hasCodriver} onChange={(e) => setHasCodriver(e.target.checked)} />
            {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
            <img src="/frog-codriver.jpg" alt="" className="h-12 w-auto shrink-0 rounded-lg bg-neutral-800 object-contain" />
            Add codriver gear (only affects rally bodies that require one)
          </label>
          )}

          <div id="tutorial-discipline-filter" className="mb-4 rounded-lg border border-neutral-700 p-3">
            {hasPreferredBodies && (
              <label className="mb-2 flex cursor-pointer items-center gap-2 text-xs text-neutral-400">
                <input type="checkbox" checked={usePreferredBodiesFilter} onChange={(e) => setUsePreferredBodiesFilter(e.target.checked)} />
                Only show my preferred sanctioning bodies (set in My Gear)
              </label>
            )}
            {!(usePreferredBodiesFilter && hasPreferredBodies) && (
              <>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Pick the disciplines you are interested in</p>
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={selectAllDisciplines}
                      className="text-neutral-400 underline underline-offset-2 hover:text-neutral-200"
                    >
                      Select all
                    </button>
                    <span className="text-neutral-700">|</span>
                    <button
                      type="button"
                      onClick={deselectAllDisciplines}
                      className="text-neutral-400 underline underline-offset-2 hover:text-neutral-200"
                    >
                      Deselect all
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {DISCIPLINE_GROUPS.map(({ group }) => {
                    const isActive = activeDisciplines.has(group);
                    return (
                      <label
                        key={group}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[21px] font-medium ${
                          isActive ? "border-neutral-500 text-neutral-200 bg-neutral-900" : "border-neutral-700 text-neutral-500"
                        }`}
                      >
                        <input type="checkbox" checked={isActive} onChange={() => toggleDiscipline(group)} />
                        <DisciplineIcon group={group} className="h-9 w-9" />
                        {group}
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <FilledEquipmentSummary
            entries={entries}
            codriverEntries={codriverEntries}
            hasCodriver={hasCodriver}
            activeGroups={activeGroups}
            eligibilityCounts={filledCategoryEligibility}
            codriverEligibilityCounts={codriverFilledEligibility}
            carPhotoDataUrl={carPhotoDataUrl}
            carNote={carNote}
            onCarPhotoChange={handleCarPhotoChange}
            onRemoveCarPhoto={() => setCarPhotoDataUrl(undefined)}
            onCarNoteChange={(note) => setCarNote(note || undefined)}
            gearName={loadedGarageProfile?.name}
            actions={!loadedGarageProfile && <SaveToGarageButton onSave={handleSaveToGarage} />}
            footerActions={
              <button type="button" onClick={handleDownloadEquipmentFirstReport} className={reportButtonClass}>
                {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
                <img src="/pdf-export.png" alt="" className="h-5 w-5 shrink-0 object-contain" />
                Download PDF report
              </button>
            }
          />

          {onlyHaveEquipment && hasAnyEquipmentEntered && (
            <p className="mb-4 text-xs font-bold italic text-yellow-400">
              Uncheck &ldquo;Only check the equipment I have&rdquo; above if you want to add new equipment — items with nothing entered stay hidden below
              until then.
            </p>
          )}

          {hasCodriver ? (
            <>
              <EquipmentForm
                onlyCategory={onlyCategory}
                entries={entries}
                onChange={handleChange}
                onReportMissing={handleReportMissing}
                activeGroups={intersectGroups(activeGroups, ["driver"])}
                perOccupantAsDriverGroup
                showPhotoUpload
                hideEmpty={onlyHaveEquipment}
                showMediaLinks
              />
              <CodriverGearSection
                entries={codriverEntries}
                onChange={handleCodriverChange}
                onReportMissing={handleCodriverReportMissing}
                activeGroups={activeGroups}
                hideEmpty={onlyHaveEquipment}
                showMediaLinks
              />
              <EquipmentForm
                onlyCategory={onlyCategory}
                entries={entries}
                onChange={handleChange}
                onReportMissing={handleReportMissing}
                activeGroups={intersectGroups(activeGroups, ["car", "rollcage"])}
                perOccupantAsDriverGroup
                showPhotoUpload
                hideEmpty={onlyHaveEquipment}
                showMediaLinks
              />
            </>
          ) : (
            <EquipmentForm
              onlyCategory={onlyCategory}
              entries={entries}
              onChange={handleChange}
              onReportMissing={handleReportMissing}
              activeGroups={activeGroups}
              showPhotoUpload
              hideEmpty={onlyHaveEquipment}
              showMediaLinks
            />
          )}

          <div className="mt-6 space-y-6">
            <p id="tutorial-eligibility-results" className="text-xs font-medium uppercase tracking-wide text-neutral-500">
              Results, grouped by discipline
            </p>
            <ResultGroup
              title={`Eligible (${eligible.length})`}
              items={eligible}
              accent="border-emerald-700"
              titleColor="text-emerald-400"
              hideNotRequired={hideNotRequired && !onlyCategory}
              onlyHaveEquipment={onlyHaveEquipment}
              entries={entries}
              codriverEntries={codriverEntries}
            />
            <ResultGroup
              title={`Eligible under condition (${eligibleConditional.length})`}
              items={eligibleConditional}
              accent="border-yellow-700"
              titleColor="text-yellow-400"
              hideNotRequired={hideNotRequired && !onlyCategory}
              onlyHaveEquipment={onlyHaveEquipment}
              entries={entries}
              codriverEntries={codriverEntries}
            />
            <ResultGroup
              title={`Does not meet the requirements (${notEligible.length})`}
              items={notEligible}
              accent="border-red-700"
              titleColor="text-red-400"
              hideNotRequired={hideNotRequired && !onlyCategory}
              onlyHaveEquipment={onlyHaveEquipment}
              entries={entries}
              codriverEntries={codriverEntries}
            />
          </div>
        </section>
      )}

      {mode === "garage" && (
        <section>
          <h2 className="mb-4 flex items-center gap-3 text-xl font-semibold text-amber-400">
            {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, see CategoryIcons.tsx for why plain <img> */}
            <img src="/frog-mygear.jpg" alt="" className="h-12 w-12 shrink-0 rounded-lg bg-neutral-800 object-cover" />
            My Gear
          </h2>
          <GarageManager
            onLoadProfile={handleLoadGarageProfile}
            onCheckItem={handleCheckGarageItem}
            onBlockNavChange={setBlockMainMenuNav}
            initialActionMenuId={reopenGarageProfileId}
            onInitialActionMenuConsumed={() => setReopenGarageProfileId(null)}
            preferences={preferences}
            onPreferencesChange={handlePreferencesChange}
          />
        </section>
      )}

      {mode === "buyer" && <BuyerMode demoItemTrigger={demoItemTrigger} tourActive={activeTour === "buyer"} />}
      {mode === "scrutineer" && <ScrutineerMode demoItemTrigger={demoItemTrigger} tourActive={activeTour === "scrutineer"} />}
      {mode === "techsheet" && <TechSheetMode preferences={preferences} onOpenGarage={() => setMode("garage")} />}

      {missingReports.length > 0 && (
        <section className="mt-10 rounded-lg border border-orange-700 bg-orange-950 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-orange-200">
              Reported certifications not yet in our list ({missingReports.length})
            </h2>
            <div className="flex gap-2">
              <a
                href={missingReportsMailto}
                className="rounded border border-orange-600 px-2 py-1 text-xs text-orange-200 hover:bg-orange-900"
              >
                Email report
              </a>
              <button
                type="button"
                onClick={copyMissingReports}
                className="rounded border border-orange-600 px-2 py-1 text-xs text-orange-200 hover:bg-orange-900"
              >
                {copyStatus ?? "Copy report"}
              </button>
              <button
                type="button"
                onClick={() => setMissingReports([])}
                className="rounded border border-orange-600 px-2 py-1 text-xs text-orange-200 hover:bg-orange-900"
              >
                Clear
              </button>
            </div>
          </div>
          <ul className="mt-2 space-y-1 text-xs text-orange-200">
            {missingReports.map((r, i) => (
              <li key={i}>
                <span className="font-mono">[{r.category}]</span> {r.label}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-orange-300/80">
            These are saved in this browser and treated as not accepted until reviewed. Click &quot;Email report&quot;
            to send it to <span className="font-mono">passtech@frogracing.us</span> so the standard can be checked and
            added if it&apos;s legitimate.
          </p>
        </section>
      )}

      <footer className="mt-10 text-xs text-neutral-500">
        <p>
          Covers {DISCIPLINE_GROUPS.length} disciplines across {ALL_RULESETS.length} rulesets: SCCA (Solo, RallyCross,
          Road Racing), NASA (Road Racing, RallySport), American Rally Association, CARS (Canadian Rally Championship),
          SCCNH (Gravel Trials, Climb to the Clouds), NEHA, Pikes Peak, SCCA Time Trial (PHA, Appalachian HillClimb Series), 24 Hours of
          Lemons, ChampCar, American Endurance Racing, World Racing League, SCDA, PCA, Hooked on Driving, NEQ,
          MassTuning, Northeast GT, AMEC Ice Racing, GRIDLIFE, BMW CCA Club Racing, BMW CCA
          Driving Events (HPDE, Autocross, Ice Autocross), NHRA, WDRA, IHRA, and PDRA (Drag
          Racing), NKA, SKUSA, USPKS, AKRA, and WKA (Karting), and Klutch Kickers and Formula
          Drift (PRO, PROSPEC, PRO/AM) (Drifting).
        </p>
        <p className="mt-2">
          Know a ruleset we should add, or spot a missing certification or an error in one we already cover? Email{" "}
          <a href="mailto:passtech@frogracing.us" className="underline hover:text-neutral-300">
            passtech@frogracing.us
          </a>
          .
        </p>
        <p className="mt-2">
          Want to advertise on this webpage? Contact us at{" "}
          <a href="mailto:sales@frogracing.us" className="underline hover:text-neutral-300">
            sales@frogracing.us
          </a>
          .
        </p>
        <p className="mt-2">
          PassTech is provided to you for free by{" "}
          <a href="https://www.frogracing.us" target="_blank" rel="noopener noreferrer" className="underline hover:text-neutral-300">
            Frog Racing
          </a>
          .
        </p>

        <div className="mt-6 flex flex-col items-center gap-2 border-t border-neutral-800 pt-6">
          <a href="https://www.anrdoezrs.net/click-101708275-10376887" target="_blank" rel="noopener noreferrer sponsored">
            {/* eslint-disable-next-line @next/next/no-img-element -- affiliate network banner, must be served from their domain for click tracking */}
            <img
              src="https://www.awltovhc.com/image-101708275-10376887"
              width={88}
              height={31}
              alt="Tirerack.com - Revolutionizing Tire Buying"
              className="border-0"
            />
          </a>
          <p className="max-w-md text-center text-[11px] text-neutral-600">
            Frog Racing is an affiliate of TireRack.com and earns a commission on sales made through the link above. Support us by using
            this{" "}
            <a href="https://www.anrdoezrs.net/click-101708275-10376887" target="_blank" rel="noopener noreferrer sponsored" className="underline hover:text-neutral-300">
              link
            </a>{" "}
            if you purchase from TireRack, no extra cost to you.
          </p>
        </div>
      </footer>

      <TutorialModal tour={activeTour ?? "landing"} open={activeTour !== null} onClose={closeTutorial} actions={tutorialActions} />
    </div>
  );
}

function GroupFilter({
  active,
  onChange,
  extra,
}: {
  active: Set<CategoryGroup>;
  onChange: (next: Set<CategoryGroup>) => void;
  extra?: ReactNode;
}) {
  const toggle = (group: CategoryGroup) => {
    const next = new Set(active);
    if (next.has(group)) next.delete(group);
    else next.add(group);
    onChange(next);
  };

  return (
    <div id="tutorial-group-filter" className="mb-4">
      <p className="mb-1.5 text-xs font-medium text-neutral-400">Which safety gear sections do you want to check?</p>
      <div className="flex flex-wrap gap-2">
        {GROUP_ORDER.map((group) => {
          const isActive = active.has(group);
          const color = GROUP_COLORS[group];
          return (
            <label
              key={group}
              className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium ${color.border} ${
                isActive ? `${color.text} bg-neutral-900` : "text-neutral-500"
              }`}
            >
              <input type="checkbox" checked={isActive} onChange={() => toggle(group)} />
              {GROUP_LABELS[group]}
              {group === "rollcage" && <span className="text-xs font-normal text-neutral-500">(beta)</span>}
            </label>
          );
        })}
        {extra}
      </div>
    </div>
  );
}

function LandingCard({
  number,
  title,
  description,
  icon,
  onClick,
}: {
  number: number;
  title: string;
  description: string;
  icon: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      id={`tutorial-option-${number}`}
      onClick={onClick}
      className="flex flex-col items-start gap-2 rounded-lg border border-neutral-700 p-5 text-left hover:border-neutral-400 hover:bg-neutral-900"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- small static bundled icon, optimizer unreliable on these (see CategoryIcons.tsx) */}
      <img src={icon} alt="" className="h-16 w-16 rounded-lg bg-neutral-800 object-cover" />
      <span className="flex items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold text-black">
          {number}
        </span>
        <span className="text-sm font-semibold">{title}</span>
      </span>
      <span className="text-xs text-neutral-400">{description}</span>
    </button>
  );
}

type VerdictState = "pass" | "conditional" | "fail";

const VERDICT_FLAG: Record<VerdictState, string> = {
  pass: "/frog-green-flag.jpg",
  conditional: "/frog-yellow-flag.jpg",
  fail: "/frog-red-flag.jpg",
};

const VERDICT_LABEL: Record<VerdictState, string> = {
  pass: "Pass",
  conditional: "Conditional",
  fail: "Fail",
};

const VERDICT_BOX_STYLE: Record<VerdictState, string> = {
  pass: "border-emerald-700 bg-emerald-950",
  conditional: "border-yellow-700 bg-yellow-950",
  fail: "border-red-700 bg-red-950",
};

const VERDICT_LABEL_STYLE: Record<VerdictState, string> = {
  pass: "text-emerald-300",
  conditional: "text-yellow-300",
  fail: "text-red-300",
};

const VERDICT_LIST_STYLE: Record<VerdictState, string> = {
  pass: "",
  conditional: "text-yellow-200",
  fail: "text-red-200",
};

function PassTechVerdict({
  results,
  codriverResults,
  perOccupantAsDriverGroup,
}: {
  results: CategoryResults;
  codriverResults?: CategoryResults;
  /** When the codriver toggle is on, the driver's own seat/belts/window net (normally "car" group) should list under "Driver Safety Gear" here too, matching how EquipmentForm displays them. */
  perOccupantAsDriverGroup?: boolean;
}) {
  const toEntries = (r: CategoryResults, anchorSuffix: string) =>
    (Object.keys(r) as EquipmentCategory[]).map((category) => ({ category, result: r[category]!, anchorSuffix }));
  const entries = [...toEntries(results, ""), ...toEntries(codriverResults ?? {}, "-codriver")];
  const violations = entries.filter(({ result }) => isViolation(result));
  const pendingConditionals = entries.filter(({ result }) => isPendingConditional(result));

  const state: VerdictState = violations.length > 0 ? "fail" : pendingConditionals.length > 0 ? "conditional" : "pass";
  const list = state === "fail" ? violations : state === "conditional" ? pendingConditionals : [];

  const driverList = list.filter((i) => i.anchorSuffix === "");
  const codriverList = list.filter((i) => i.anchorSuffix === "-codriver");

  const driverGroupFor = (category: EquipmentCategory): CategoryGroup =>
    perOccupantAsDriverGroup && isPerOccupantCategory(category) ? "driver" : CATEGORY_META[category].group;

  // Order: Driver, then Codriver (if any), then Car/Rollcage — codriver's own gear reads more
  // naturally right after the driver's than tacked on at the end, after the shared car items.
  const groupedList: { group: string; label: string; color: string; items: typeof driverList }[] = [
    {
      group: "driver",
      label: GROUP_LABELS.driver,
      color: GROUP_COLORS.driver.text,
      items: driverList.filter(({ category }) => driverGroupFor(category) === "driver"),
    },
    ...(codriverList.length > 0 ? [{ group: "codriver", label: "Codriver Safety Gear", color: "text-teal-400", items: codriverList }] : []),
    ...GROUP_ORDER.filter((group) => group !== "driver").map((group) => ({
      group,
      label: GROUP_LABELS[group],
      color: GROUP_COLORS[group].text,
      items: driverList.filter(({ category }) => driverGroupFor(category) === group),
    })),
  ].filter((g) => g.items.length > 0);

  return (
    <div className={`mb-4 rounded-lg border p-4 ${VERDICT_BOX_STYLE[state]}`}>
      <div className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- small static flag icon */}
        <img src={VERDICT_FLAG[state]} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
        <span className="font-bold">PassTech</span>
        <span className={`text-sm font-semibold ${VERDICT_LABEL_STYLE[state]}`}>{VERDICT_LABEL[state]}</span>
      </div>
      {groupedList.length > 0 && (
        <div className={`mt-2 space-y-3 text-sm ${VERDICT_LIST_STYLE[state]}`}>
          {groupedList.map(({ group, label, color, items }) => (
            <div key={group}>
              <h3 className={`text-xs font-semibold uppercase tracking-wide ${color}`}>{label}</h3>
              <ul className="mt-1 space-y-1">
                {items.map(({ category, result, anchorSuffix }) => (
                  <li key={category}>
                    •{" "}
                    <a href={`#category-${category}${anchorSuffix}`} className="underline underline-offset-2 hover:text-white">
                      {CATEGORY_META[category].label}
                    </a>
                    : {result.reason}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SaveToGarageButton({ onSave }: { onSave: (name: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  // "error" doesn't auto-clear and doesn't hide the form — the underlying problem (usually
  // storage full) likely still needs the user to do something before Save will work.
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const ok = await onSave(trimmed);
    if (ok) {
      setResult({ ok: true, message: `Saved "${trimmed}" to My Gear.` });
      setOpen(false);
      setName("");
      setTimeout(() => setResult(null), 4000);
    } else {
      setResult({
        ok: false,
        message: "Couldn't save — browser storage is full. Free up space (delete an old gear set, or remove some photos) and try again.",
      });
    }
  };

  if (result?.ok) {
    return <p className="mb-4 text-sm text-emerald-400">{result.message}</p>;
  }

  const errorNotice = result && !result.ok && <p className="mb-2 text-sm text-red-400">{result.message}</p>;

  if (!open) {
    return (
      <div className="mb-4">
        {errorNotice}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded border border-neutral-600 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"
        >
          💾 Save this gear to My Gear
        </button>
      </div>
    );
  }

  return (
    <div className="mb-4">
      {errorNotice}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          autoFocus
          placeholder="Name this gear set (e.g. My road racing kit)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && save()}
          className="min-w-[220px] flex-1 rounded border border-neutral-500 bg-neutral-900 p-2 text-sm text-neutral-100 placeholder:text-neutral-500"
        />
        <button type="button" onClick={save} className="rounded border border-emerald-700 bg-emerald-950 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-900">
          Save
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setName("");
          }}
          className="rounded border border-neutral-600 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function intersectGroups(base: ReadonlySet<CategoryGroup>, allowed: CategoryGroup[]): Set<CategoryGroup> {
  return new Set(allowed.filter((g) => base.has(g)));
}

const ELIGIBILITY_RANK: Record<EligibilityStatus, number> = { eligible: 0, eligible_conditional: 1, not_eligible: 2 };

/** Combines a driver's and codriver's eligibility for the same ruleset — both have to pass for the pair to compete, so the worse of the two wins. */
function worseEligibility(a: EligibilityStatus, b: EligibilityStatus): EligibilityStatus {
  return ELIGIBILITY_RANK[b] > ELIGIBILITY_RANK[a] ? b : a;
}

function CodriverGearSection({
  entries,
  onChange,
  onReportMissing,
  results,
  activeGroups,
  orderResetKey,
  hideNotRequired,
  hideEmpty,
  showMediaLinks,
  sourceDocuments,
}: {
  entries: Partial<Record<EquipmentCategory, EquipmentEntry>>;
  onChange: (category: EquipmentCategory, entry: EquipmentEntry) => void;
  onReportMissing?: (category: EquipmentCategory, label: string) => void;
  results?: CategoryResults;
  activeGroups: ReadonlySet<CategoryGroup>;
  orderResetKey?: string;
  hideNotRequired?: boolean;
  hideEmpty?: boolean;
  showMediaLinks?: boolean;
  sourceDocuments?: SourceDocument[];
}) {
  return (
    <details open className="group/section my-6">
      <summary className="mb-1 flex cursor-pointer list-none items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-teal-400 marker:content-none [&::-webkit-details-marker]:hidden">
        <span className="inline-block transition-transform group-open/section:rotate-90">▶</span>
        Codriver Safety Gear
      </summary>
      <EquipmentForm
        entries={entries}
        onChange={onChange}
        onReportMissing={onReportMissing}
        results={results}
        activeGroups={activeGroups}
        orderResetKey={orderResetKey}
        occupant="codriver"
        showPhotoUpload
        hideNotRequired={hideNotRequired}
        hideEmpty={hideEmpty}
        showMediaLinks={showMediaLinks}
        sourceDocuments={sourceDocuments}
      />
    </details>
  );
}

function SourceLine({ ruleset, showTechSheet = false }: { ruleset: Ruleset; showTechSheet?: boolean }) {
  return (
    <>
      <p id="tutorial-source-line" className="mb-6 mt-4 rounded-lg border border-sky-900 bg-sky-950/40 p-3 text-sm text-sky-200">
        Source:{" "}
        {ruleset.sourceDocuments.map((d, i) => (
          <span key={i}>
            {i > 0 && "; "}
            {d.url ? (
              <a href={d.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-white">
                {d.title}
                {d.version ? ` (${d.version})` : ""}
              </a>
            ) : (
              <>
                {d.title}
                {d.version ? ` (${d.version})` : ""}
              </>
            )}
          </span>
        ))}{" "}
        — last reviewed {ruleset.lastReviewed}
      </p>
      {showTechSheet && ruleset.techSheet && (
        <p id="tutorial-tech-sheet-link" className="-mt-4 mb-6 rounded-lg border border-violet-800 bg-violet-950/40 p-3 text-sm text-violet-200">
          <a href={ruleset.techSheet.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-white">
            View sample tech sheet ({ruleset.techSheet.format})
          </a>
        </p>
      )}
      {ruleset.knownGaps && ruleset.knownGaps.length > 0 && (
        <div className="-mt-4 mb-6 rounded-lg border border-amber-800 bg-amber-950/40 p-3 text-sm text-amber-200">
          <p className="font-semibold">⚠️ Not tracked by this app:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {ruleset.knownGaps.map((gap, i) => (
              <li key={i}>{gap}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** Keeps a category row if it has a result at all, and — unless hideNotRequired is on — unless this ruleset doesn't mark it required or conditional. Same rule EquipmentForm's "Hide Not Required Gear" uses for the single-ruleset form. */
function keepForHideNotRequired(result: CategoryResults[EquipmentCategory] | undefined, hideNotRequired?: boolean): boolean {
  if (!result) return false;
  return !hideNotRequired || result.requirement === "required" || result.requirement === "conditional";
}

/**
 * "Only check the equipment I have" splits a body's result grid into what's actually owned vs.
 * what's still missing, since with that filter on the point is figuring out what to buy next —
 * mixing owned items in with the gaps makes that harder to scan. Required/conditional gaps and
 * not-required gaps get their own bucket too so "still need for THIS body" doesn't get lost among
 * items nobody's asking for; both start collapsed since the point of this view is what you already
 * have.
 */
function partitionByOwnership(
  categories: EquipmentCategory[],
  results: CategoryResults,
  entrySource: Partial<Record<EquipmentCategory, EquipmentEntry>>
) {
  const have: EquipmentCategory[] = [];
  const missingRequired: EquipmentCategory[] = [];
  const missingNotRequired: EquipmentCategory[] = [];
  for (const category of categories) {
    if (!isEntryEmpty(category, entrySource[category])) have.push(category);
    else if (results[category]?.requirement === "required" || results[category]?.requirement === "conditional") missingRequired.push(category);
    else missingNotRequired.push(category);
  }
  return { have, missingRequired, missingNotRequired };
}

function OwnershipSplitResults({
  categories,
  results,
  entrySource,
  sourceDocuments,
}: {
  categories: EquipmentCategory[];
  results: CategoryResults;
  entrySource: Partial<Record<EquipmentCategory, EquipmentEntry>>;
  sourceDocuments: SourceDocument[];
}) {
  const { have, missingRequired, missingNotRequired } = partitionByOwnership(categories, results, entrySource);
  const grid = (items: EquipmentCategory[]) => (
    <div className="grid gap-2 sm:grid-cols-2">
      {items.map((category) => (
        <ResultRow key={category} result={results[category]!} sourceDocuments={sourceDocuments} />
      ))}
    </div>
  );
  return (
    <div className="space-y-3">
      {have.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-400">Equipment you have ({have.length})</h4>
          {grid(have)}
        </div>
      )}
      {missingRequired.length > 0 && (
        <details className="rounded border border-amber-800 bg-amber-950/20">
          <summary className="cursor-pointer list-none px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-amber-400 marker:content-none [&::-webkit-details-marker]:hidden">
            Additional equipment required to compete ({missingRequired.length}) — click to expand
          </summary>
          <div className="px-2 pb-2 pt-1">{grid(missingRequired)}</div>
        </details>
      )}
      {missingNotRequired.length > 0 && (
        <details className="rounded border border-neutral-700">
          <summary className="cursor-pointer list-none px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500 marker:content-none [&::-webkit-details-marker]:hidden">
            Not required ({missingNotRequired.length}) — click to expand
          </summary>
          <div className="px-2 pb-2 pt-1">{grid(missingNotRequired)}</div>
        </details>
      )}
    </div>
  );
}

function ResultGroup({
  title,
  items,
  accent,
  titleColor,
  hideNotRequired,
  onlyHaveEquipment,
  entries,
  codriverEntries,
}: {
  title: string;
  items: {
    rs: (typeof ALL_RULESETS)[number];
    results: ReturnType<typeof evaluateRuleset>;
    codriverResults?: CategoryResults;
    needsMoreGear?: boolean;
  }[];
  accent: string;
  titleColor: string;
  hideNotRequired?: boolean;
  /** Splits each body's result grid into "have" / "still need" / "not required" sections — see OwnershipSplitResults. */
  onlyHaveEquipment?: boolean;
  entries?: Partial<Record<EquipmentCategory, EquipmentEntry>>;
  codriverEntries?: Partial<Record<EquipmentCategory, EquipmentEntry>>;
}) {
  if (items.length === 0) return null;
  const groups = DISCIPLINE_GROUP_ORDER.map((discipline) => ({ discipline, items: items.filter((i) => i.rs.disciplineGroup === discipline) })).filter(
    (g) => g.items.length > 0
  );
  return (
    <div>
      <h2 className={`mb-2 text-lg font-bold ${titleColor}`}>{title}</h2>
      <div className="space-y-5">
        {groups.map(({ discipline, items }) => (
          <div key={discipline}>
            <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold uppercase tracking-wide text-neutral-500">
              <DisciplineIcon group={discipline} className="h-[30px] w-[30px]" />
              {discipline}
            </h3>
            <div className="space-y-3">
              {items.map(({ rs, results, codriverResults, needsMoreGear }) => {
                const shownCategories = CATEGORY_ORDER.filter((category) => keepForHideNotRequired(results[category], hideNotRequired));
                const shownCodriverCategories = codriverResults
                  ? CATEGORY_ORDER.filter((category) => keepForHideNotRequired(codriverResults[category], hideNotRequired))
                  : [];
                return (
                  <details key={rs.id} className={`rounded-lg border p-3 ${accent}`}>
                    <summary className="cursor-pointer text-sm font-medium">
                      {rs.bodyName} — {rs.disciplineName}
                      {needsMoreGear && (
                        <span className="ml-2 rounded border border-amber-700 bg-amber-950 px-1.5 py-0.5 text-xs font-normal text-amber-300">
                          Additional equipment required to compete
                        </span>
                      )}
                    </summary>
                    {shownCategories.length > 0 ? (
                      <div className="mt-3">
                        {onlyHaveEquipment ? (
                          <OwnershipSplitResults categories={shownCategories} results={results} entrySource={entries ?? {}} sourceDocuments={rs.sourceDocuments} />
                        ) : (
                          <div className="grid gap-2 sm:grid-cols-2">
                            {shownCategories.map((category) => (
                              <ResultRow key={category} result={results[category]!} sourceDocuments={rs.sourceDocuments} />
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="mt-3 text-xs text-neutral-400">
                        Nothing required or conditional for this body — uncheck &ldquo;Hide Not Required Gear&rdquo; to see the rest.
                      </p>
                    )}
                    {codriverResults && shownCodriverCategories.length > 0 && (
                      <div className="mt-3">
                        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-teal-400">Codriver</h3>
                        {onlyHaveEquipment ? (
                          <OwnershipSplitResults
                            categories={shownCodriverCategories}
                            results={codriverResults}
                            entrySource={codriverEntries ?? {}}
                            sourceDocuments={rs.sourceDocuments}
                          />
                        ) : (
                          <div className="grid gap-2 sm:grid-cols-2">
                            {shownCodriverCategories.map((category) => (
                              <ResultRow key={`${category}-codriver`} result={codriverResults[category]!} sourceDocuments={rs.sourceDocuments} />
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </details>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
