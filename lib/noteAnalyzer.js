/**
 * @file lib/noteAnalyzer.js
 * @description Azure OpenAI integration for volunteer intake note analysis.
 *
 * Accepts a volunteer's note text and returns a structured JSON result containing
 * a plain-English summary, category classification, suggested action items, and
 * proposed scheduling blackouts. All results are intended for human review —
 * nothing is applied automatically.
 *
 * The connection is lib/aiClient.js, shared by everything that uses AI (3.33.0).
 *
 * Hash utility: computeNoteHash() produces a SHA-256 hex digest of note text.
 * The route layer uses this to detect whether a note has changed since its last
 * analysis (staleness check), matching the HASHBYTES comparison in dbSync.js.
 *
 * @module lib/noteAnalyzer
 */

import { createHash } from "crypto";
import { askAi } from "./aiClient.js";
import { getBrand } from "./branding.js";
import { datePrompt, getConventionDates, withRealWeekdays } from "./noteDates.js";

// ─── Constants ───────────────────────────────────────────────────────────────

/** Valid category values enforced during response normalization. */
const VALID_CATEGORIES = [
  "scheduling_constraint",
  "preference",
  "personal_info",
  "data_correction",
  "other",
];

/**
 * System prompt sent with every analysis request.
 * Stable across calls — Azure OpenAI caches this on their side.
 * Describes the domain context, JSON schema, and behavioral rules.
 */
const SYSTEM_PROMPT = `You are a scheduling assistant for a Jehovah's Witnesses regional convention parking volunteer coordination team.

Your job: analyze a volunteer's intake note and extract actionable scheduling information.

Context:
- The convention runs Friday, Saturday, and Sunday.
- Each day has morning, afternoon, and evening sessions.
- Volunteers are assigned to parking shifts within those sessions.
- Overseers review notes to adjust schedules before and during the event.

Blackout types recognized by the scheduling system:
- "Full Day"    — volunteer unavailable for an entire convention day
- "Session"     — unavailable for an entire session (e.g., all of Friday morning)
- "Shift"       — unavailable for one specific shift within a session
- "Pre-session" — must leave before or cannot stay past a specific session boundary
- "Custom"      — a specific time window that does not align to standard session boundaries

Respond ONLY with a single valid JSON object. No markdown fences, no explanation, no text outside the JSON.

Required schema:
{
  "summary": "<1-2 sentence plain-English summary of the note's key information>",
  "category": "scheduling_constraint" | "preference" | "personal_info" | "data_correction" | "other",
  "actionItems": [
    { "description": "<clear action for the scheduling team>", "priority": "high" | "medium" | "low" }
  ],
  "suggestedBlackouts": [
    {
      "type": "Full Day" | "Session" | "Shift" | "Pre-session" | "Custom",
      "description": "<human-readable description of the constraint>",
      "dayHint": "Friday" | "Saturday" | "Sunday" | null,
      "timeHint": "morning" | "afternoon" | "evening" | null
    }
  ],
  "flags": ["scheduling_constraint" | "preference" | "pairing_request" | "data_correction" | "vague" | "no_action_needed"]
}

Rules:
- Notes with no actionable content (e.g. "N/a", "That's for the privilege", whitespace only): set category to "other", use empty arrays for actionItems and suggestedBlackouts, include the flag "no_action_needed".
- Soft preferences ("prefers mornings", "would rather not do back-to-back shifts") → actionItem only, not a suggestedBlackout.
- Hard constraints ("cannot do Sunday", "appointment until noon on Saturday") → suggestedBlackout, and an actionItem to confirm with the volunteer if unclear.
- Pairing requests ("my husband is Lucas Cunningham, please pair us") → actionItem with priority "medium", flag "pairing_request".
- Data corrections ("app wouldn't let me pick my birthdate") → actionItem with priority "low", flag "data_correction".
- Do not invent or infer beyond what the note explicitly states.
- Return valid JSON only. No trailing commas. No comments inside JSON.`;

// ─── Exports ──────────────────────────────────────────────────────────────────

/**
 * Computes a SHA-256 hex digest of note text, from its UTF-16 bytes as SQL
 * Server's HASHBYTES does for NVARCHAR (3.33.3; UTF-8 before, so the two never
 * agreed).
 * Used by routes to detect staleness (compare against volunteer_note_analyses.note_hash).
 * Matches the HASHBYTES('SHA2_256', ...) computation in getVolunteersWithUnanalyzedNotes().
 *
 * @param {string|null|undefined} noteText
 * @returns {string} 64-character lowercase hex string.
 */
export function computeNoteHash(noteText) {
  return createHash("sha256")
    .update(Buffer.from(noteText ?? "", "utf16le"))
    .digest("hex");
}

/**
 * Analyzes a volunteer's intake note via Azure OpenAI and returns a structured result.
 *
 * On API or parse failure, returns a result object with error populated and
 * empty arrays for actionItems, suggestedBlackouts, and flags so the caller
 * can always persist a row regardless of success.
 *
 * @param {number} volunteerId     - For logging context only; not sent to the API.
 * @param {string} firstName
 * @param {string} lastName
 * @param {string} noteText
 * @returns {Promise<{
 *   summary:            string|null,
 *   category:           string|null,
 *   actionItems:        Array<{ description: string, priority: string }>,
 *   suggestedBlackouts: Array<{ type: string, description: string, dayHint: string|null, timeHint: string|null }>,
 *   flags:              string[],
 *   promptTokens:       number|null,
 *   completionTokens:   number|null,
 *   model:              string|null,
 *   rawResponse:        string|null,
 *   error:              string|null,
 * }>}
 */
export async function analyzeNote(volunteerId, firstName, lastName, noteText) {
  let rawResponse = null;

  try {
    const dates = await getConventionDates();

    const response = await askAi({
      messages: [
        {
          role: "system",
          content: SYSTEM_PROMPT.replace(
            "a Jehovah's Witnesses regional convention",
            getBrand().aiOrgDescription,
          ) + datePrompt(dates),
        },
        {
          role: "user",
          content: `Volunteer: ${firstName} ${lastName}\nNote: ${noteText}`,
        },
      ],
      temperature: 0,
      max_tokens: 800,
      response_format: { type: "json_object" },
    });

    rawResponse = JSON.stringify(response);

    const content = response.choices?.[0]?.message?.content;
    if (!content) throw new Error("Empty content in Azure OpenAI response.");

    const parsed = JSON.parse(content);

    return {
      summary:
        typeof parsed.summary === "string" ? parsed.summary.trim() : null,
      category: VALID_CATEGORIES.includes(parsed.category)
        ? parsed.category
        : "other",
      actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
      suggestedBlackouts: withRealWeekdays(parsed.suggestedBlackouts, dates),
      flags: Array.isArray(parsed.flags) ? parsed.flags : [],
      promptTokens: response.usage?.prompt_tokens ?? null,
      completionTokens: response.usage?.completion_tokens ?? null,
      model: response.model?.slice(0, 50) || null,
      rawResponse,
      error: null,
    };
  } catch (err) {
    console.error(
      `[noteAnalyzer] Analysis failed for volunteer ${volunteerId}:`,
      err.message,
    );
    return {
      summary: null,
      category: null,
      actionItems: [],
      suggestedBlackouts: [],
      flags: ["analysis_error"],
      promptTokens: null,
      completionTokens: null,
      model: null,
      rawResponse,
      error: err.message,
    };
  }
}
