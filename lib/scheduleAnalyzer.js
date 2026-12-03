/**
 * @file lib/scheduleAnalyzer.js
 * @description Schedule violation detection combining a deterministic rule engine
 *              with Azure OpenAI enhancement for severity, confidence, and suggestions.
 *
 * Two-layer design:
 *  Rule engine — deterministic, runs first, produces raw violations.
 *    - time_overlap:         two assigned shifts overlap on the same day
 *    - double_booking:       an overlap the shifts allow (3.1.0, Timelines →
 *                            Allow double booking) — informational, still
 *                            reported because it reduces manpower on both
 *    - blackout_violation:   assigned shift overlaps a volunteer's blackout
 *    - pre_session_overload: 2+ pre-session shifts for one volunteer on one day
 *    - post_session_overload: 2+ post-session shifts (security excluded from both)
 *    - understaffed:         a crew role at a location below its Min (3.4.0:
 *                            per role; info-level flag)
 *    - missing_lead:         a lead-tier role (e.g. Keyman) below its Min (3.4.0)
 *    - role_requirement:     someone seated in a role whose requirement
 *                            (permission or position) they don't meet (3.4.0),
 *                            or whose standards they don't meet (3.16.0)
 *    - bad_shift_times:      a shift that ends at or before it starts (3.5.0)
 *    - duplicate_location:   a location attached to a shift twice (3.5.0)
 *    - back_to_back:         two shifts with no real break between them at a
 *                            different location or crew (3.12.0; the
 *                            department's back-to-back gap)
 *    - long_stretch:         a run of back-to-back shifts longer than the
 *                            crews' long-stretch limit (3.12.0)
 *
 *  AI layer — calls Azure OpenAI once with the full violation list and a
 *    schedule context payload. Returns enhanced severity/confidence/suggestions
 *    per violation and may add new ai_observation violations.
 *
 * Caching: A SHA-256 hash of all assignments + blackouts is compared against
 * the most recent run. If unchanged, the cached result is returned without
 * re-analysis unless force = true.
 *
 * @module lib/scheduleAnalyzer
 */

import crypto from "crypto";
import { AzureOpenAI } from "openai";
import { getConfig } from "../src/config/azureConfig.js";
import { getBrand } from "./branding.js";
import {
  getConventionDays,
  getConventionDaysWithSessions,
  getConflictGridData,
  getSlotStaffingForYear,
  getRoleRequirementGapsForYear,
  getShiftSetupProblemsForYear,
  getLatestScheduleViolationRun,
  insertScheduleViolationRun,
  insertScheduleViolation,
  getScheduleAnalysisRules,
  getPlacementsForChains,
  getNoAccountPlacementsForYear,
  getStandardsPlacementsForYear,
  getDepartmentStandards,
  getRoleStandards,
} from "./dbSync.js";
import { normalizeWays } from "../public/js/roleStandardsCore.js";
import { roleFit, personFromProfile } from "./roleStandards.js";
import { linkBetween, longStretches, formatHours } from "../public/js/shiftChains.js";

// ─── Constants ────────────────────────────────────────────────────────────────

const AZURE_OPENAI_API_VERSION = "2024-08-01-preview";

/** Maximum violations sent to AI in one call. Chunking not implemented for MVP. */
const AI_MAX_VIOLATIONS = 60;

// ─── Client cache ─────────────────────────────────────────────────────────────

/** @type {AzureOpenAI|null} */
let _client = null;
/** @type {string|null} */
let _deployment = null;

async function getClient() {
  if (_client && _deployment)
    return { client: _client, deployment: _deployment };
  const config = await getConfig();
  if (!config.AZURE_OPENAI_ENDPOINT || !config.AZURE_OPENAI_KEY) {
    throw new Error("Azure OpenAI not configured.");
  }
  _deployment = config.AZURE_OPENAI_DEPLOYMENT || "gpt-4o";
  _client = new AzureOpenAI({
    endpoint: config.AZURE_OPENAI_ENDPOINT,
    apiKey: config.AZURE_OPENAI_KEY,
    apiVersion: AZURE_OPENAI_API_VERSION,
    deployment: _deployment,
  });
  return { client: _client, deployment: _deployment };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Runs the full schedule analysis pipeline and persists results.
 *
 * Returns the cached result immediately if schedule is unchanged and
 * force is false.
 *
 * @param {{
 *   year:        number,
 *   triggeredBy: number|null,
 *   force?:      boolean,
 * }} opts
 * @returns {Promise<{
 *   runId:        number,
 *   isNew:        boolean,
 *   isUnchanged:  boolean,
 *   hash:         string,
 *   violations:   Array<object>,
 *   run:          object,
 * }>}
 */
export async function analyzeSchedule({ year, triggeredBy, force = false }) {
  // ── Fetch all schedule data ────────────────────────────────────────────────
  const [gridData, conventionDays, understaffedSlots, requirementGaps, setupProblems, chainData, noAccountPlacements,
    standardsPlacements, departmentWays, roleStandards] = await Promise.all([
    getConflictGridData(year),
    getConventionDays(year),
    getSlotStaffingForYear(year),
    getRoleRequirementGapsForYear(year),
    getShiftSetupProblemsForYear(year),
    getPlacementsForChains(year),
    // 3.14.0: people placed without a full account, when the department needs one.
    getNoAccountPlacementsForYear(year),
    // 3.16.0: every filled seat with the person's profile, and the standards.
    getStandardsPlacementsForYear(year),
    getDepartmentStandards(),
    getRoleStandards(),
  ]);

  // People seated in a role whose standards they don't meet (3.16.0).
  // Standing isn't checked (whoever is scheduled was confirmed already).
  const standardsGaps = _standardsGaps(standardsPlacements, departmentWays, roleStandards, conventionDays);

  const { shifts, volunteers, assignments, blackouts } = gridData;

  // ── Compute schedule hash ──────────────────────────────────────────────────
  // 3.12.0: locations and the back-to-back settings count too, so changing
  // the gap or a crew's limit (or moving someone to another location of the
  // same shift) runs the analysis again.
  // 3.14.0: who is placed without a full account counts too, so finishing
  // an account (or turning the switch) runs the analysis again.
  const noAccountKey = noAccountPlacements
    .map((p) => `${p.volunteer_id}:${p.schedule_assignment_id}`)
    .sort()
    .join("|");
  // 3.16.0: who misses their role's standards counts too, so changing the
  // standards runs the analysis again.
  const standardsKey = standardsGaps
    .map((g) => `${g.volunteer_id}:${g.schedule_assignment_id}:${g.role_id}`)
    .sort()
    .join("|");
  const hash = _computeHash(assignments, blackouts, `${_chainSettingsKey(chainData)};noacct=${noAccountKey};std=${standardsKey}`);

  // ── Check cache ────────────────────────────────────────────────────────────
  const latestRun = await getLatestScheduleViolationRun(year);

  if (!force && latestRun && latestRun.schedule_hash === hash) {
    return {
      runId: latestRun.id,
      isNew: false,
      isUnchanged: true,
      hash,
      violations: latestRun.violations || [],
      run: latestRun,
    };
  }

  // ── Build indices ──────────────────────────────────────────────────────────
  const shiftMap = new Map(shifts.map((s) => [s.shift_id, s]));
  const volunteerMap = new Map(volunteers.map((v) => [v.id, v]));
  const dayMap = new Map();

  /** @param {Date|null} t @returns {number|null} */
  const toMins = (t) =>
    t instanceof Date ? t.getUTCHours() * 60 + t.getUTCMinutes() : null;

  // Build session-derived program boundaries — more reliable than program_start/program_end
  // which are manually entered and prone to data entry errors.
  const daysWithSessions = await getConventionDaysWithSessions();
  const sessionBoundaries = new Map();
  for (const d of daysWithSessions) {
      if (!d.sessions.length) continue;
      sessionBoundaries.set(d.id, {
          start: Math.min(...d.sessions.map((s) => s.startMin)),
          end:   Math.max(...d.sessions.map((s) => s.endMin)),
      });
  }

  for (const d of conventionDays) {
      const bounds = sessionBoundaries.get(d.id);
      dayMap.set(d.id, {
          ...d,
          programStartMins: bounds?.start ?? toMins(d.program_start),
          programEndMins:   bounds?.end   ?? toMins(d.program_end),
      });
  }

  /** @type {Map<number, Array<object>>} volunteerId → assigned shift objects */
  const volunteerShiftMap = new Map();
  for (const a of assignments) {
    const sh = shiftMap.get(a.shift_id);
    if (!sh) continue;
    if (!volunteerShiftMap.has(a.volunteer_id))
      volunteerShiftMap.set(a.volunteer_id, []);
    volunteerShiftMap.get(a.volunteer_id).push(sh);
  }

  /** @type {Map<string, Array<{start_mins:number, end_mins:number}>>} "volId-dayId" → ranges */
  const blackoutIndex = new Map();
  for (const bk of blackouts) {
    const key = `${bk.volunteer_id}-${bk.day_id}`;
    if (!blackoutIndex.has(key)) blackoutIndex.set(key, []);
    blackoutIndex
      .get(key)
      .push({ start_mins: bk.start_mins, end_mins: bk.end_mins });
  }

  // ── Rule engine ────────────────────────────────────────────────────────────
  /** @type {Array<object>} */
  const rawViolations = [];
  let ruleId = 0;

  for (const [volId, volShifts] of volunteerShiftMap) {
    const vol = volunteerMap.get(volId);
    const volName = vol
      ? `${vol.firstName} ${vol.lastName}`
      : `Volunteer #${volId}`;

    // Group by day
    /** @type {Map<number, Array<object>>} */
    const byDay = new Map();
    for (const sh of volShifts) {
      if (!byDay.has(sh.day_id)) byDay.set(sh.day_id, []);
      byDay.get(sh.day_id).push(sh);
    }

    for (const [dayId, dayShifts] of byDay) {
      const day = dayMap.get(dayId);
      const dayLabel = day?.label ?? `Day ${dayId}`;
      const programStartMins = day?.programStartMins ?? null;
      const programEndMins = day?.programEndMins ?? null;

      // ── Time overlap ─────────────────────────────────────────────────
      for (let i = 0; i < dayShifts.length; i++) {
        for (let j = i + 1; j < dayShifts.length; j++) {
          const a = dayShifts[i],
            b = dayShifts[j];
          if (_overlaps(a.start_mins, a.end_mins, b.start_mins, b.end_mins)) {
            // Allowed double bookings (3.1.0) are still reported, as their
            // own informational type: they reduce manpower on both shifts.
            const allowed = _doubleBookingAllowed(a, b);
            const pair =
              `"${_shiftName(a)}" (${_fmt(a.start_mins)}–${_fmt(a.end_mins)}) ` +
              `and "${_shiftName(b)}" (${_fmt(b.start_mins)}–${_fmt(b.end_mins)})`;
            rawViolations.push({
              _ruleId: ++ruleId,
              volunteer_id: volId,
              volunteer_name: volName,
              shift_id: a.shift_id,
              shift_id_2: b.shift_id,
              convention_day_id: dayId,
              violation_type: allowed ? "double_booking" : "time_overlap",
              ...(allowed ? { severity: "info" } : {}),
              description: allowed
                ? `${volName} is double booked on ${dayLabel} (allowed in Timelines): ${pair}. ` +
                  `This reduces manpower on both shifts.`
                : `${volName} is assigned to overlapping shifts on ${dayLabel}: ${pair}.`,
              shift_a_label: _shiftName(a),
              shift_b_label: _shiftName(b),
            });
          }
        }
      }

      // ── Blackout violation ───────────────────────────────────────────
      const bks = blackoutIndex.get(`${volId}-${dayId}`) || [];
      for (const sh of dayShifts) {
        for (const bk of bks) {
          if (
            _overlaps(sh.start_mins, sh.end_mins, bk.start_mins, bk.end_mins)
          ) {
            rawViolations.push({
              _ruleId: ++ruleId,
              volunteer_id: volId,
              volunteer_name: volName,
              shift_id: sh.shift_id,
              convention_day_id: dayId,
              violation_type: "blackout_violation",
              description:
                `${volName} is assigned to "${_shiftName(sh)}" ` +
                `(${_fmt(sh.start_mins)}–${_fmt(sh.end_mins)}) on ${dayLabel} ` +
                `which overlaps a blackout window ` +
                `(${_fmt(bk.start_mins)}–${_fmt(bk.end_mins)}).`,
            });
          }
        }
      }

      // ── Pre/post session overload ────────────────────────────────────
      if (programStartMins !== null && programEndMins !== null) {
        const preShifts = dayShifts.filter(
          (sh) =>
            sh.end_mins <= programStartMins && sh.department !== "security",
        );
        const postShifts = dayShifts.filter(
          (sh) =>
            sh.start_mins >= programEndMins && sh.department !== "security",
        );

        if (preShifts.length > 1) {
          rawViolations.push({
            _ruleId: ++ruleId,
            volunteer_id: volId,
            volunteer_name: volName,
            shift_id: preShifts[0].shift_id,
            convention_day_id: dayId,
            violation_type: "pre_session_overload",
            description:
              `${volName} has ${preShifts.length} pre-session shifts on ${dayLabel}: ` +
              preShifts
                .map(
                  (s) =>
                    `"${_shiftName(s)}" (${_fmt(s.start_mins)}–${_fmt(s.end_mins)})`,
                )
                .join(", ") +
              ".",
            shift_list: preShifts.map((s) => _shiftName(s)),
          });
        }

        if (postShifts.length > 1) {
          rawViolations.push({
            _ruleId: ++ruleId,
            volunteer_id: volId,
            volunteer_name: volName,
            shift_id: postShifts[0].shift_id,
            convention_day_id: dayId,
            violation_type: "post_session_overload",
            description:
              `${volName} has ${postShifts.length} post-session shifts on ${dayLabel}: ` +
              postShifts
                .map(
                  (s) =>
                    `"${_shiftName(s)}" (${_fmt(s.start_mins)}–${_fmt(s.end_mins)})`,
                )
                .join(", ") +
              ".",
            shift_list: postShifts.map((s) => _shiftName(s)),
          });
        }
      }
    }
  }

  // ── Back-to-back shifts and long stretches (3.12.0) ───────────────────────
  // Same rules as the Scheduler's badges (public/js/shiftChains.js). "Stays
  // on" (same crew and location, no gap) isn't reported: it is how a
  // location keeps its people.
  const gapMinutes = chainData.gapMinutes;
  /** @param {string} crew @returns {number} */
  const limitFor = (crew) => chainData.crewLimits.get(crew) ?? 0;
  /** @type {Map<string, Array<import("../public/js/shiftChains.js").Placement>>} "volId-dayId" → placements */
  const chainPlacements = new Map();
  for (const p of chainData.placements) {
    const sh = shiftMap.get(p.shift_id);
    if (!sh || sh.start_mins == null || sh.end_mins == null || sh.end_mins <= sh.start_mins) continue;
    const key = `${p.volunteer_id}-${sh.day_id}`;
    if (!chainPlacements.has(key)) chainPlacements.set(key, []);
    chainPlacements.get(key).push({
      start: sh.start_mins,
      end: sh.end_mins,
      crew: sh.department,
      location: p.location_task_id ?? null,
      ref: sh,
    });
  }

  for (const [key, list] of chainPlacements) {
    const [volId, dayId] = key.split("-").map(Number);
    const vol = volunteerMap.get(volId);
    const volName = vol ? `${vol.firstName} ${vol.lastName}` : `Volunteer #${volId}`;
    const dayLabel = dayMap.get(dayId)?.label ?? `Day ${dayId}`;
    const sorted = [...list].sort((a, b) => a.start - b.start || a.end - b.end);

    /** @type {Set<string>} shift pairs already reported */
    const seenPairs = new Set();
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        const link = linkBetween(a, b, gapMinutes);
        if (!link || link.kind !== "back_to_back") continue;
        const pairKey = `${a.ref.shift_id}-${b.ref.shift_id}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);
        const why = a.crew !== b.crew ? "a different crew" : "a different location";
        rawViolations.push({
          _ruleId: ++ruleId,
          volunteer_id: volId,
          volunteer_name: volName,
          shift_id: a.ref.shift_id,
          shift_id_2: b.ref.shift_id,
          convention_day_id: dayId,
          violation_type: "back_to_back",
          severity: "low",
          description:
            `${volName} goes straight from "${_shiftName(a.ref)}" (${_fmt(a.start)}–${_fmt(a.end)}) ` +
            `to "${_shiftName(b.ref)}" (${_fmt(b.start)}–${_fmt(b.end)}) on ${dayLabel}, ` +
            (link.gap ? `${link.gap} min later, ` : "with no break, ") +
            `at ${why}.`,
          shift_a_label: _shiftName(a.ref),
          shift_b_label: _shiftName(b.ref),
        });
      }
    }

    for (const st of longStretches(sorted, gapMinutes, limitFor)) {
      rawViolations.push({
        _ruleId: ++ruleId,
        volunteer_id: volId,
        volunteer_name: volName,
        shift_id: st.members[0].ref.shift_id,
        shift_id_2: st.members[st.members.length - 1].ref.shift_id,
        convention_day_id: dayId,
        violation_type: "long_stretch",
        severity: "medium",
        description:
          `${volName} is on duty ${_fmt(st.start)}–${_fmt(st.end)} on ${dayLabel} ` +
          `(${formatHours(st.minutes)} h) across ${st.members.length} shifts with no real break: ` +
          st.members.map((m) => `"${_shiftName(m.ref)}" (${_fmt(m.start)}–${_fmt(m.end)})`).join(", ") +
          `. The limit is ${st.limitHours} h.`,
        shift_list: st.members.map((m) => _shiftName(m.ref)),
      });
    }
  }

  // ── Roles below their Min (3.4.0: per crew role) ───────────────────────────
  // A lead-tier role short is 'missing_lead' (the location has no one in
  // charge); any other role short stays 'understaffed'.
  for (const slot of understaffedSlots) {
    const isLead = slot.role_tier === "lead";
    const place = slot.location_name || slot.shift_label;
    rawViolations.push({
      _ruleId: ++ruleId,
      volunteer_id: null,
      shift_id: slot.shift_id,
      convention_day_id: slot.day_id,
      violation_type: isLead ? "missing_lead" : "understaffed",
      severity: isLead ? "high" : "info",
      description: isLead
        ? `"${place}" (${slot.shift_label}) on ${slot.day_label} has no ` +
          `${slot.role_name}: ${slot.assigned_count} of ${slot.min_count} placed.`
        : `"${place}" (${slot.shift_label}) on ${slot.day_label} is short of ` +
          `${slot.role_name}: ${slot.assigned_count} of ${slot.min_count} minimum.`,
      role_name: slot.role_name,
      assigned_count: slot.assigned_count,
      min_count: slot.min_count,
      // For the finding's "Go fix it" link (3.5.0): which seats to highlight.
      schedule_assignment_id: slot.slot_id,
      role_id: slot.role_id,
    });
  }

  // ── People in roles they don't qualify for (3.4.0) ─────────────────────────
  for (const gap of requirementGaps) {
    const needs = gap.required_position
      ? `the ${gap.required_position} position`
      : `the "${gap.required_permission}" permission`;
    rawViolations.push({
      _ruleId: ++ruleId,
      volunteer_id: gap.volunteer_id,
      volunteer_name: gap.volunteer_name,
      shift_id: gap.shift_id,
      convention_day_id: gap.day_id,
      violation_type: "role_requirement",
      severity: "medium",
      description:
        `${gap.volunteer_name} is the ${gap.role_name} at ` +
        `"${gap.location_name || gap.shift_label}" (${gap.shift_label}) on ` +
        `${gap.day_label} but doesn't have ${needs}.`,
      role_name: gap.role_name,
      schedule_assignment_id: gap.schedule_assignment_id,
      role_id: gap.role_id,
    });
  }

  // ── People in roles whose standards they don't meet (3.16.0) ───────────────
  for (const gap of standardsGaps) {
    rawViolations.push({
      _ruleId: ++ruleId,
      volunteer_id: gap.volunteer_id,
      volunteer_name: gap.volunteer_name,
      shift_id: gap.shift_id,
      convention_day_id: gap.day_id,
      violation_type: "role_requirement",
      severity: "medium",
      description:
        `${gap.volunteer_name} is the ${gap.role_name} at ` +
        `"${gap.location_name || gap.shift_label}" (${gap.shift_label}) on ` +
        `${gap.day_label} but doesn't meet the role's standards` +
        (gap.misses.length ? ` (${gap.misses.join(", ")}).` : "."),
      role_name: gap.role_name,
      schedule_assignment_id: gap.schedule_assignment_id,
      role_id: gap.role_id,
    });
  }

  // ── Placed without a full account (3.14.0) ─────────────────────────────────
  // The department's Scheduling needs a password, and these people were
  // placed before the switch was on (or before 3.14.0).
  for (const p of noAccountPlacements) {
    rawViolations.push({
      _ruleId: ++ruleId,
      volunteer_id: p.volunteer_id,
      volunteer_name: p.volunteer_name,
      shift_id: p.shift_id,
      convention_day_id: p.day_id,
      violation_type: "no_account",
      severity: "high",
      description:
        `${p.volunteer_name} is placed at "${p.location_name || p.shift_label}" (${p.shift_label}) on ` +
        `${p.day_label} but has a Standard account (no password). Send them a link from the home page's ` +
        `Accounts to upgrade card, or take them off the shift.`,
      schedule_assignment_id: p.schedule_assignment_id,
    });
  }

  // ── Shift set-up problems (3.5.0) ──────────────────────────────────────────
  // Both break the Scheduler grid, so they are reported first-class: a
  // backwards shift draws collapsed, and a location attached twice draws on
  // top of itself (one person can then be placed in both copies).
  for (const p of setupProblems) {
    const shiftName = `${p.crew_name ? `${p.crew_name} · ` : ""}${p.shift_label}`;
    if (p.kind === "bad_times") {
      rawViolations.push({
        _ruleId: ++ruleId,
        volunteer_id: null,
        shift_id: p.shift_id,
        convention_day_id: p.day_id,
        violation_type: "bad_shift_times",
        severity: "high",
        description:
          `"${shiftName}" on ${p.day_label} ends at ${p.end_time}, before it ` +
          `starts at ${p.start_time}. Its seats can't be reached in the Scheduler.`,
      });
    } else {
      rawViolations.push({
        _ruleId: ++ruleId,
        volunteer_id: null,
        shift_id: p.shift_id,
        convention_day_id: p.day_id,
        violation_type: "duplicate_location",
        severity: "high",
        description:
          `"${p.location_name || "A location"}" is on "${shiftName}" (${p.day_label}) ` +
          `more than once` +
          (p.seated_count
            ? ` — the extra copy has ${p.seated_count} ${p.seated_count === 1 ? "person" : "people"} placed in it.`
            : "."),
        schedule_assignment_id: p.schedule_assignment_id,
      });
    }
  }

  // ── Build volunteer context for AI ─────────────────────────────────────────
  const violatedVolIds = new Set(
    rawViolations.filter((v) => v.volunteer_id).map((v) => v.volunteer_id),
  );

  const volunteerContext = [];
  for (const volId of violatedVolIds) {
    const vol = volunteerMap.get(volId);
    const volShifts = volunteerShiftMap.get(volId) || [];
    volunteerContext.push({
      id: volId,
      name: vol ? `${vol.firstName} ${vol.lastName}` : `Volunteer #${volId}`,
      allShifts: volShifts.map((sh) => ({
        day: dayMap.get(sh.day_id)?.label ?? `Day ${sh.day_id}`,
        label: _shiftName(sh),
        dept: sh.department,
        start: sh.start_mins,
        end: sh.end_mins,
      })),
    });
  }

  // ── AI enhancement ─────────────────────────────────────────────────────────
  const violationsToSend = rawViolations.slice(0, AI_MAX_VIOLATIONS);
  const activeRules = await getScheduleAnalysisRules({ activeOnly: true });
  let aiEnhanced = null;

  try {
    aiEnhanced = await _callAI({
      year,
      conventionDays: [...dayMap.values()].map((d) => ({
        id: d.id,
        label: d.label,
        programStartMins: d.programStartMins,
        programEndMins: d.programEndMins,
      })),
      violations: violationsToSend,
      volunteerContext,
      customRules: activeRules.map((r) => r.rule_text),
      understaffedSlots: understaffedSlots.map((s) => ({
        day: s.day_label,
        shift: s.shift_label,
        location: s.location_name,
        role: s.role_name,
        roleTier: s.role_tier,
        assigned: s.assigned_count,
        minimum: s.min_count,
      })),
    });
  } catch (err) {
    console.error("[scheduleAnalyzer] AI call failed:", err.message);
    // Fall through — persist rule-engine violations without AI enhancement
  }

  // ── Merge AI results ───────────────────────────────────────────────────────
  const finalViolations = _mergeAiResults(rawViolations, aiEnhanced);

  // ── Persist ────────────────────────────────────────────────────────────────
  const runId = await insertScheduleViolationRun({
    year,
    scheduleHash: hash,
    triggeredBy: triggeredBy ?? null,
    violationCount: finalViolations.length,
  });

  const savedViolations = [];
  for (const v of finalViolations) {
    const id = await insertScheduleViolation({
      runId,
      volunteerId: v.volunteer_id ?? null,
      shiftId: v.shift_id ?? null,
      shiftId2: v.shift_id_2 ?? null,
      conventionDayId: v.convention_day_id,
      violationType: v.violation_type,
      severity: v.severity ?? null,
      confidence: v.confidence ?? null,
      description: v.description,
      aiSuggestion: v.ai_suggestion ?? null,
      aiQuestion: v.ai_question ?? null,
      scheduleAssignmentId: v.schedule_assignment_id ?? null,
      roleId: v.role_id ?? null,
    });
    savedViolations.push({ ...v, id });
  }

  return {
    runId,
    isNew: true,
    isUnchanged: false,
    hash,
    violations: savedViolations,
    run: {
      id: runId,
      year,
      schedule_hash: hash,
      triggered_by: triggeredBy,
      violation_count: finalViolations.length,
    },
  };
}

// ─── AI call ──────────────────────────────────────────────────────────────────

/**
 * @param {object} context
 * @returns {Promise<Array<object>>} Enhanced violation array from AI.
 */
async function _callAI(context) {
  const { client, deployment } = await getClient();

  const rulesBlock = context.customRules?.length
    ? `MANDATORY SCHEDULING RULES — set by the scheduling team. ` +
      `You MUST apply these when assessing every violation. ` +
      `When a rule directly changes your assessment, begin ai_suggestion with "Per rule N:" ` +
      `so overseers can verify it was applied.\n\n` +
      context.customRules.map((r, i) => `Rule ${i + 1}: ${r}`).join("\n") +
      `\n\n`
    : "";

  const systemPrompt =
    `You are a scheduling expert for ${getBrand().aiOrgDescription} ` +
    `parking volunteer team.\n\n` +
    rulesBlock +
    `You will receive a list of potential scheduling violations detected by a rule engine, ` +
    `plus full schedule context for the volunteers involved.\n\n` +
    `For EACH violation in the input:\n` +
    `  - Assign severity: "critical" (must fix now), "high" (strongly recommended), ` +
    `    "medium" (should review), "low" (minor), or "info" (informational only).\n` +
    `  - Assign confidence (0.0–1.0): how certain are you this is genuinely a problem ` +
    `    given all context? e.g. a 5-minute overlap between adjacent shifts might be 0.3, ` +
    `    while a 2-hour double-booking is 0.95.\n` +
    `  - ai_suggestion: a specific, actionable resolution if you can determine one. ` +
    `    Include shift names and days. Null if not determinable.\n` +
    `  - ai_question: a clarifying question for the overseer if the situation is ambiguous ` +
    `    and you need more context to assess it. Keep it short. Null if not needed.\n\n` +
    `Additionally, if you identify significant scheduling issues NOT in the provided list ` +
    `(e.g. an entire department has no coverage on a day), add them as new items with ` +
    `violation_type = "ai_observation" and id = null.\n\n` +
    `Context notes:\n` +
    `- Pre/post session shifts = shifts that occur before or after the main program sessions.\n` +
    `- Security department shifts during sessions are NOT counted toward shift-load violations.\n` +
    `- "double_booking" items are overlaps the scheduling team has allowed between those ` +
    `  crews in Timelines. They are not errors, but each one reduces manpower on both shifts: ` +
    `  keep severity "info" or "low" unless it leaves a shift short.\n` +
    `- Seats on each shift location belong to crew roles, named by each crew ` +
    `  (roleTier tells them apart). Lead-tier roles are in charge of the location; ` +
    `  assistant-tier roles back them up; member-tier roles are the rest of the crew.\n` +
    `- "understaffed" violations are a role below its minimum and are informational; ` +
    `  upgrade severity only if the role is critically short (0 placed, or a ` +
    `  critical-path department).\n` +
    `- "missing_lead" violations are a location without enough people in its lead role. ` +
    `  Keep them "high" unless context shows the location is covered another way.\n` +
    `- "bad_shift_times" (a shift that ends before it starts) and "duplicate_location" ` +
    `  (a location attached to a shift twice) are set-up errors in Timelines; keep them ` +
    `  "high" and suggest fixing the shift's times or removing the extra location.\n` +
    `- "role_requirement" violations are someone placed in a role they are not ` +
    `  qualified for (missing permission or position). Suggest either giving them the ` +
    `  position or moving them to a member seat.\n` +
    `- "back_to_back" violations are two shifts with little or no break between them ` +
    `  at a different location or crew: the person must get there on time. Keep them ` +
    `  "low" unless the places are far apart or the person also has a long stretch.\n` +
    `- "long_stretch" violations are a run of back-to-back shifts longer than the ` +
    `  crews' limit. Keep them "medium"; suggest giving one of the shifts to someone ` +
    `  else or adding a break.\n\n` +
    `Respond ONLY with this JSON — no markdown fences, no explanation:\n` +
    `{ "violations": [ { "id": <_ruleId from input or null>, "violation_type": "...", ` +
    `"severity": "...", "confidence": 0.0, "description": "...", ` +
    `"ai_suggestion": "..."|null, "ai_question": "..."|null } ] }`;

  // customRules are already in the system prompt — exclude from user content
  // to keep the payload clean and avoid the AI treating them as data rather than policy.
  const { customRules: _omit, ...contextForUser } = context;
  const userContent = JSON.stringify(contextForUser, null, 2);

  const response = await client.chat.completions.create({
    model: deployment,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userContent },
    ],
    temperature: 0.1,
    max_tokens: 3000,
    response_format: { type: "json_object" },
  });

  const content = response.choices?.[0]?.message?.content;
  if (!content) throw new Error("Empty AI response");

  const parsed = JSON.parse(content);
  return parsed.violations || [];
}

/**
 * Performs a targeted single-violation AI re-analysis incorporating
 * the overseer's response to a previous AI question.
 *
 * @param {{
 *   violationDescription: string,
 *   originalAiQuestion:   string,
 *   overseerResponse:     string,
 *   volunteerName?:       string,
 *   dayLabel?:            string,
 * }} context
 * @returns {Promise<{
 *   aiSuggestion: string|null,
 *   aiQuestion:   string|null,
 *   confidence:   number|null,
 * }>}
 */
export async function reanalyzeViolation(context) {
    const { client, deployment } = await getClient();

    // Inject current active rules so re-analysis reflects the latest policy,
    // including any rule just created from this overseer response.
    const activeRules = await getScheduleAnalysisRules({ activeOnly: true });
    const rulesSection = activeRules.length > 0
        ? `\n\nCustom organizational rules (treat as authoritative policy):\n` +
          activeRules.map((r, i) => `${i + 1}. ${r.rule_text}`).join("\n") + "\n"
        : "";

    const systemPrompt =
        `You are a scheduling expert.${rulesSection} A scheduling violation was flagged, you asked a ` +
    `clarifying question, and the overseer has now responded.\n\n` +
    `Based on the original violation and the overseer's response, provide:\n` +
    `  - Updated ai_suggestion: a specific actionable resolution, or null.\n` +
    `  - Updated ai_question: a follow-up question if still unclear, or null.\n` +
    `  - Updated confidence: your confidence that this is a real problem (0.0–1.0).\n\n` +
    `Respond ONLY with JSON: { "ai_suggestion": "..."|null, "ai_question": "..."|null, "confidence": 0.0 }`;

  const response = await client.chat.completions.create({
    model: deployment,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: JSON.stringify({
          violation: context.violationDescription,
          volunteer: context.volunteerName,
          day: context.dayLabel,
          originalQuestion: context.originalAiQuestion,
          overseerResponse: context.overseerResponse,
        }),
      },
    ],
    temperature: 0.1,
    max_tokens: 400,
    response_format: { type: "json_object" },
  });

  const content = response.choices?.[0]?.message?.content;
  if (!content) throw new Error("Empty AI re-analysis response");

  const parsed = JSON.parse(content);
  return {
    aiSuggestion: parsed.ai_suggestion ?? null,
    aiQuestion: parsed.ai_question ?? null,
    confidence:
      typeof parsed.confidence === "number" ? parsed.confidence : null,
  };
}

// ─── Internals ────────────────────────────────────────────────────────────────

/**
 * Merges AI-enhanced violation data into the raw rule-engine array.
 * AI may enhance existing items (matched by _ruleId) or add new ai_observation rows.
 *
 * @param {Array<object>} raw
 * @param {Array<object>|null} aiResults
 * @returns {Array<object>}
 */
function _mergeAiResults(raw, aiResults) {
  if (!aiResults) return raw;

  const byRuleId = new Map(raw.map((v) => [v._ruleId, v]));
  const merged = [...raw];

  for (const ai of aiResults) {
    if (ai.id !== null && ai.id !== undefined) {
      const existing = byRuleId.get(ai.id);
      if (existing) {
        if (ai.severity) existing.severity = ai.severity;
        if (ai.confidence != null) existing.confidence = ai.confidence;
        if (ai.description) existing.description = ai.description;
        existing.ai_suggestion = ai.ai_suggestion ?? null;
        existing.ai_question = ai.ai_question ?? null;
      }
    } else if (ai.violation_type === "ai_observation") {
      // New observation from AI — needs a convention_day_id
      // Use day 0 from the convention if not determinable
      merged.push({
        volunteer_id: null,
        shift_id: null,
        convention_day_id: raw[0]?.convention_day_id ?? 1,
        violation_type: "ai_observation",
        severity: ai.severity ?? "info",
        confidence: ai.confidence ?? null,
        description: ai.description ?? "",
        ai_suggestion: ai.ai_suggestion ?? null,
        ai_question: ai.ai_question ?? null,
      });
    }
  }

  return merged;
}

/**
 * Computes a SHA-256 hash of the current schedule state (assignments + blackouts).
 * Used to detect whether a re-analysis is needed.
 *
 * @param {Array<{volunteer_id:number, shift_id:number}>}                        assignments
 * @param {Array<{volunteer_id:number, day_id:number, start_mins:number, end_mins:number}>} blackouts
 * @param {string} [extra]  Anything else the findings depend on (3.12.0:
 *                          _chainSettingsKey()).
 * @returns {string} Hex digest.
 */
function _computeHash(assignments, blackouts, extra = "") {
  const aStr = assignments
    .map((a) => `${a.volunteer_id}:${a.shift_id}`)
    .sort()
    .join("|");
  const bStr = blackouts
    .map((b) => `${b.volunteer_id}:${b.day_id}:${b.start_mins}:${b.end_mins}`)
    .sort()
    .join("|");
  return crypto.createHash("sha256").update(`${aStr}||${bStr}||${extra}`).digest("hex");
}

/**
 * People seated in a role whose standards they don't meet (3.16.0). A
 * role's standards are its own when its switch is off, otherwise the
 * department's; ages are counted on the year's first convention day.
 *
 * @param {Array<object>} placements  getStandardsPlacementsForYear() rows.
 * @param {any[]} departmentWays
 * @param {Array<{ id: number, useDepartmentStandards: boolean, ways: any[] }>} roles
 * @param {Array<{ convention_date: Date|string }>} conventionDays
 * @returns {Array<object>}  The placement rows that miss, with `misses`.
 */
function _standardsGaps(placements, departmentWays, roles, conventionDays) {
  const clean = (w) => {
    const out = normalizeWays(w);
    return out.ok ? out.ways : [];
  };
  const deptWays = clean(departmentWays);
  const byId = new Map(roles.map((r) => [r.id, { ...r, ways: clean(r.ways) }]));
  const firstDay = conventionDays[0]?.convention_date ? new Date(conventionDays[0].convention_date) : null;
  const gaps = [];
  for (const p of placements) {
    const role = byId.get(p.role_id);
    if (!role) continue;
    const fit = roleFit(deptWays, role, personFromProfile(p.profile, firstDay));
    if (!fit.fits) gaps.push({ ...p, misses: fit.misses });
  }
  return gaps;
}

/**
 * The back-to-back inputs as one string for the schedule hash (3.12.0):
 * placements with their locations, the department's gap and the crews'
 * long-stretch limits.
 *
 * @param {{ placements: Array<{volunteer_id:number, shift_id:number, location_task_id:number|null}>,
 *           crewLimits: Map<string, number>, gapMinutes: number }} chainData
 * @returns {string}
 */
function _chainSettingsKey(chainData) {
  const places = chainData.placements
    .map((p) => `${p.volunteer_id}:${p.shift_id}:${p.location_task_id ?? ""}`)
    .sort()
    .join("|");
  const limits = [...chainData.crewLimits.entries()]
    .map(([k, h]) => `${k}=${h}`)
    .sort()
    .join(",");
  return `gap=${chainData.gapMinutes};limits=${limits};${places}`;
}

/** @param {number} aS @param {number} aE @param {number} bS @param {number} bE @returns {boolean} */
/**
 * "Crew · Shift" name for messages, so shifts with the same label in
 * different crews (e.g. two "Morning" shifts) can be told apart.
 *
 * @param {{ department_name?: string|null, department?: string|null, shift_label?: string }} sh
 * @returns {string}
 */
function _shiftName(sh) {
  const crew = sh.department_name || sh.department || "";
  return crew ? `${crew} · ${sh.shift_label}` : String(sh.shift_label ?? "");
}

/**
 * Whether two overlapping shifts are an allowed double booking (3.1.0):
 * either shift lists the other's crew (Timelines → Allow double booking;
 * shift_double_booking). Allowed overlaps are reported as "double_booking"
 * (informational) instead of "time_overlap".
 *
 * @param {{ department?: string, double_booking?: string[] }} a
 * @param {{ department?: string, double_booking?: string[] }} b
 * @returns {boolean}
 */
function _doubleBookingAllowed(a, b) {
  const aKeys = a.double_booking || [];
  const bKeys = b.double_booking || [];
  return aKeys.includes(b.department) || bKeys.includes(a.department);
}

/**
 * Whether two time ranges overlap (exclusive endpoints).
 *
 * @param {number} aS
 * @param {number} aE
 * @param {number} bS
 * @param {number} bE
 * @returns {boolean}
 */
function _overlaps(aS, aE, bS, bE) {
  return aS < bE && bS < aE;
}

/** @param {number} mins @returns {string} */
function _fmt(mins) {
  const h = Math.floor(mins / 60),
    m = mins % 60,
    ap = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${ap}`;
}
