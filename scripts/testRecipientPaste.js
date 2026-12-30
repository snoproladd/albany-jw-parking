/**
 * @file testRecipientPaste.js
 * @description Checks how Paste a list in the Campaign Center reads lines and
 * finds people (public/js/recipientPaste.js, 3.35.0). Made-up people; no
 * database and no .env needed.
 *
 * Usage: node scripts/testRecipientPaste.js
 */

import assert from "node:assert/strict";
import { matchList, readList } from "../public/js/recipientPaste.js";

/** @type {import("../public/js/recipientPaste.js").Person[]} */
const PEOPLE = [
    { id: 1, firstName: "Sam", lastName: "Smith", phone: "(518) 555-0142", email: "sam@example.com" },
    { id: 2, firstName: "Ann", lastName: "Smith", phone: "518-555-0142", email: "ann@example.com" },
    { id: 3, firstName: "Mary Ann", lastName: "Van Dyke", phone: "5185550103", email: "ma@example.com" },
    { id: 4, firstName: "José", lastName: "O'Brien-López", phone: "+15185550104", email: null },
    { id: 5, firstName: "Paul", lastName: "Reed", suffix: "Jr", phone: "5185550105" },
    { id: 6, firstName: "Paul", lastName: "Reed", phone: "5185550106" },
    { id: 7, firstName: "Chris", lastName: "Young", phone: "5185550107" },
    { id: 8, firstName: "Chris", lastName: "Young", phone: "5185550108" },
    { id: 9, firstName: "Jonathan", lastName: "Schmidt", phone: null, email: "jon@example.com" },
    { id: 10, firstName: "James", lastName: "Thomas", phone: "5185550110" },
    { id: 11, firstName: "Dave", lastName: "Hill Jr.", phone: "5185550111" },
];

/**
 * One line's match, short: "1", "?several:7,8" or "-".
 *
 * @param {string} text
 * @returns {string}
 */
function one(text) {
    return matchList(readList(text), PEOPLE).matches
        .map((m) => m.kind === "found" ? String(m.id) : m.kind === "choose" ? `?${m.why}:${m.ids.join(",")}` : "-")
        .join(" ");
}

/** Pasted text and what it should give. @type {Array<[string, string]>} */
const CASES = [
    // What the Scheduler copies
    ["K — Sam Smith — 518-555-0142", "1"],
    ["Sam Smith — 518-555-0142", "1"],
    ["Keyman — Mary Ann Van Dyke", "3"],
    ["Sam Smith\nMary Ann Van Dyke", "1 3"],
    ["V — Paul Reed Jr — 5185550105", "5"],
    // Other shapes
    ["Smith, Sam", "1"],
    ["Van Dyke, Mary Ann (518) 555-0103", "3"],
    ["Sam Smith, Keyman", "1"],
    ["Keyman: Sam Smith", "1"],
    ["1. Sam Smith\n2) Ann Smith\n- Chris Young 518.555.0108\n[ ] James Thomas", "1 2 8 10"],
    ["Sam Smith; Ann Smith", "1 2"],
    ["Sam Smith, Ann Smith", "1 2"],
    ["Sam Smith — Chris Young", "1 ?several:7,8"],
    ["Sam\tSmith\tsam@example.com", "1"],
    ["Sam Smith <sam@example.com>", "1"],
    ["  sam   SMITH  ", "1"],
    ["Jose OBrien Lopez", "4"],
    ["José O’Brien-López", "4"],
    // Suffixes
    ["Reed, Paul, Jr", "5"],
    ["Reed Jr., Paul", "5"],
    ["Dave Hill", "11"],
    ["Paul Reed", "?several:5,6"],
    ["Paul Reed — 518-555-0106", "6"],
    ["Sam Smith Sr", "?similar:1"],
    // Two people with one name
    ["Chris Young", "?several:7,8"],
    ["Chris Young\nChris Young", "?several:7,8 ?several:7,8"],
    ["Chris Young 5185550107", "7"],
    // The phone or email
    ["518-555-0142", "?contact:1,2"],
    ["518-555-0110", "?contact:10"],
    ["jon@example.com", "9"],
    ["Somebody Else jon@example.com", "?contact:9"],
    ["Sam Smith 518-555-0107", "?differs:1,7"],
    ["Sam Smith 518-555-9999", "1"],
    // Similar names are never found by themselves
    ["Jonathon Schmitt", "?similar:9"],
    ["Sam J. Smith", "?similar:1"],
    ["Smith Sam", "?similar:1"],
    ["Thomas James", "?similar:10"],
    ["S. Smith", "?similar:1"],
    ["Schmidt", "?similar:9"],
    // Nobody
    ["Someone Unknown", "-"],
    ["Volunteers", "-"],
    ["", ""],
    ["123\n7/2/2027", ""],
    ["\n \n—\n", ""],
    // Repeats
    ["Sam Smith\nSmith, Sam\nNobody Here\nnobody here", "1 -"],
];

let failed = 0;
for (const [text, expected] of CASES) {
    try {
        assert.equal(one(text), expected);
    } catch {
        failed++;
        console.error(`FAIL ${JSON.stringify(text)}\n  expected ${expected || "(nothing)"}\n  got      ${one(text) || "(nothing)"}`);
    }
}

// A long list stays quick, even when nobody on it is known.
const many = Array.from({ length: 600 }, (_, i) => ({
    id: 100 + i, firstName: `First${String.fromCharCode(97 + (i % 26))}`, lastName: `Lastname${String.fromCharCode(97 + (i % 25))}x`,
}));
const started = performance.now();
matchList(readList(Array.from({ length: 400 }, (_, i) => `Unknown${"abcdefgh"[i % 8]} Persona${i}`).join("\n")), many);
const took = Math.round(performance.now() - started);
if (took > 1500) {
    failed++;
    console.error(`FAIL 400 unknown names took ${took} ms`);
}

console.log(failed ? `${failed} failed.` : `All ${CASES.length} passed. 400 unknown names against 600 people: ${took} ms.`);
process.exit(failed ? 1 : 0);
