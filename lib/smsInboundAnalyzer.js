/**
 * @file lib/smsInboundAnalyzer.js
 * @description Azure OpenAI integration for analyzing freeform inbound SMS
 *              messages from parking volunteers.
 *
 * Accepts a volunteer's raw SMS body and returns a structured JSON result
 * containing a plain-English summary, category classification, suggested
 * action items, and any scheduling blackouts implied by the message.
 * All results are intended for human review — nothing is applied automatically.
 *
 * The connection is lib/aiClient.js, shared by everything that uses AI (3.33.0).
 *
 * @module lib/smsInboundAnalyzer
 */

import { askAi } from "./aiClient.js";
import { getBrand } from "./branding.js";
import { datePrompt, getConventionDates, withRealWeekdays } from "./noteDates.js";

// ─── Constants ───────────────────────────────────────────────────────────────

/** Valid category values enforced during response normalization. */
const VALID_CATEGORIES = [
  "scheduling_constraint",
  "general_message",
  "question",
  "other",
];

/**
 * System prompt for SMS analysis.
 * Scoped to freeform volunteer texts — not intake form notes.
 * Focuses on scheduling constraints, unavailability, and general requests.
 */
const SYSTEM_PROMPT = `You are a scheduling assistant for a Jehovah's Witnesses regional convention parking volunteer coordination team.

Your job: analyze a short SMS text message sent by a parking volunteer and extract any actionable scheduling information or requests.

Context:
- The convention runs Friday, Saturday, and Sunday.
- Each day has morning, afternoon, and evening sessions.
- Volunteers are assigned to parking shifts within those sessions.
- Overseers receive these messages and will follow up directly with the volunteer.
- Messages are typically brief, informal, and may contain typos or abbreviations.

Blackout types recognized by the scheduling system:
- "Full Day"    — volunteer unavailable for an entire convention day
- "Session"     — unavailable for an entire session (e.g., all of Friday morning)
- "Shift"       — unavailable for one specific shift within a session
- "Pre-session" — must leave before or cannot stay past a specific session boundary
- "Custom"      — a specific time window that does not align to standard session boundaries

Respond ONLY with a single valid JSON object. No markdown fences, no explanation, no text outside the JSON.

Required schema:
{
  "summary": "<1-2 sentence plain-English summary of what the volunteer is communicating>",
  "category": "scheduling_constraint" | "general_message" | "question" | "other",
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
  "flags": ["scheduling_constraint" | "question" | "needs_reply" | "data_correction" | "vague" | "no_action_needed"]
}

Rules:
- If the message has no scheduling content (e.g. "ok", "thanks", "sounds good"): set category to "other", empty arrays for actionItems and suggestedBlackouts, include flag "no_action_needed".
- Unavailability statements ("can't make it Friday", "I won't be there Saturday morning") → suggestedBlackout + high priority actionItem to contact the volunteer.
- General questions or requests ("can I switch shifts?", "who is my overseer?") → actionItem with priority "medium", flag "question".
- Vague messages where intent is unclear → flag "vague", actionItem to follow up for clarification.
- Do not invent or infer beyond what the message explicitly states.
- Return valid JSON only. No trailing commas. No comments inside JSON.`;

// ─── Export ───────────────────────────────────────────────────────────────────

/**
 * Analyzes a freeform inbound SMS message via Azure OpenAI and returns a
 * structured result.
 *
 * On API or parse failure, returns a result object with error populated and
 * empty arrays for actionItems, suggestedBlackouts, and flags, so the caller
 * can always persist a row regardless of success.
 *
 * @param {string}      rawBody    - The original SMS message text.
 * @param {string}      firstName  - Volunteer's first name (for context only).
 * @param {string}      lastName   - Volunteer's last name (for context only).
 * @param {number|null} volunteerId - For logging context only; not sent to the API.
 * @returns {Promise<{
 *   summary:            string|null,
 *   category:           string|null,
 *   actionItems:        Array<{ description: string, priority: string }>,
 *   suggestedBlackouts: Array<{
 *     type:        string,
 *     description: string,
 *     dayHint:     string|null,
 *     timeHint:    string|null,
 *   }>,
 *   flags:              string[],
 *   promptTokens:       number|null,
 *   completionTokens:   number|null,
 *   rawResponse:        string|null,
 *   error:              string|null,
 * }>}
 */
export async function analyzeSms(
  rawBody,
  firstName,
  lastName,
  volunteerId = null,
) {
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
          content: `Volunteer: ${firstName} ${lastName}\nSMS: ${rawBody}`,
        },
      ],
      temperature: 0,
      max_tokens: 600,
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
      rawResponse,
      error: null,
    };
  } catch (err) {
    console.error(
      `[smsInboundAnalyzer] Analysis failed for volunteer ${volunteerId ?? "unknown"}:`,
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
      rawResponse,
      error: err.message,
    };
  }
}
