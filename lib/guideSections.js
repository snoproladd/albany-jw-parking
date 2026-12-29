/**
 * @file lib/guideSections.js
 * @description Reading docs/AI_HELPER_GUIDE.md by section (3.33.0), for the
 * dashboard's how-to steps (lib/askSite.js) and the checks in
 * scripts/auditRoutes.js.
 */

/**
 * A heading without the notes after it: "Scheduler *(Overseer+)*" is
 * "Scheduler".
 *
 * @param {string} heading
 * @returns {string}
 */
function plainHeading(heading) {
    return heading.replace(/\s*(?:\*\([^)]*\)\*|\*\(.*\)\*|\(\d[^)]*\))\s*$/, "").trim();
}

/** The AI guide's section of its own, before the Oversight Guide. */
const INSTRUCTIONS = "Instructions for the AI";

/**
 * The guide's sections (## and ### headings) by plain heading. A section runs
 * to the next such heading, #### parts included. In "Instructions for the AI"
 * each bold line starts a section as well (3.33.2).
 *
 * @param {string} markdown
 * @returns {Map<string, string>}
 */
export function guideSections(markdown) {
    const sections = new Map();
    let heading = null;
    let part = null;
    let inCode = false;
    for (const text of markdown.replace(/\r\n/g, "\n").split("\n")) {
        if (text.startsWith("```")) inCode = !inCode;
        const found = inCode ? null : text.match(/^#{2,3} (.+)$/);
        if (found) {
            heading = plainHeading(found[1]);
            // The same heading twice: both.
            sections.set(heading, sections.has(heading) ? `${sections.get(heading)}\n${text}` : text);
        } else if (heading !== null) {
            sections.set(heading, `${sections.get(heading)}\n${text}`);
        }
        if (found) part = null;
        const bold = heading === INSTRUCTIONS && text.match(/^\*\*([^*]+)\*\*$/);
        if (bold) {
            part = plainHeading(bold[1]);
            sections.set(part, text);
        } else if (part) {
            sections.set(part, `${sections.get(part)}\n${text}`);
        }
    }
    return sections;
}

/** Where the Oversight Guide starts inside the AI guide. */
const GUIDE_START = "# Oversight Guide\n";

/**
 * Lines allowed to differ between the two guides: the AI guide's wording is
 * the plainer one.
 * @type {ReadonlyArray<[string, string]>}
 */
const REWORDED = [
    ["Azure Blob Storage", "the site's file storage"],
];

/**
 * The first difference between the Oversight Guide and its copy in the AI
 * guide.
 *
 * @param {string} oversightGuide
 * @param {string} aiGuide
 * @returns {string|null} null when they agree.
 */
export function guideDrift(oversightGuide, aiGuide) {
    const ai = aiGuide.replace(/\r\n/g, "\n");
    const start = ai.indexOf(GUIDE_START);
    if (start === -1) return `docs/AI_HELPER_GUIDE.md has no "${GUIDE_START.trim()}" heading`;
    const same = (text) => REWORDED.reduce((s, [from, to]) => s.replaceAll(from, to), text).trimEnd().split("\n");
    const a = same(oversightGuide.replace(/\r\n/g, "\n"));
    const b = same(ai.slice(start));
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i] !== b[i]) return `docs/OVERSIGHT_GUIDE.md line ${i + 1} isn't the same in docs/AI_HELPER_GUIDE.md: "${(a[i] ?? "(end)").slice(0, 80)}"`;
    }
    return null;
}
