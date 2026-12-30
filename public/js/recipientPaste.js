/**
 * @file recipientPaste.js
 * @description Reads a pasted list of people and finds them among the
 * volunteers (3.35.0), for Paste a list in the Campaign Center
 * (recipientPasteModal.js). Reads what the Scheduler copies ("K — Sam Smith —
 * 518-555-0142", or a name on each line), "Last, First", and lists with a
 * phone or an email.
 *
 * Only a certain match is `found`. Anything a person should look at comes back
 * as `choose`: two people with the name, only a similar name, only a phone
 * (households share them), or a name and a phone that belong to different
 * people. No page access here, so it can be tested in Node
 * (scripts/testRecipientPaste.js).
 */

import { lettersApart, sound } from "./smartSearch.js";

/**
 * @typedef {{ id: number, firstName: string, lastName: string, suffix?: string|null,
 *   phone?: string|null, email?: string|null }} Person
 * @typedef {{ raw: string, exact: string[], loose: string[], phone: string, email: string }} Line
 *   raw:   the line as pasted.
 *   exact: its possible names as "First Last", most likely first.
 *   loose: other ways to read it, only good enough to suggest someone.
 * @typedef {"several"|"similar"|"contact"|"differs"} Why
 *   several: more than one person has the name. similar: nobody has exactly
 *   this name. contact: only the phone or email fits. differs: the name is one
 *   person's and the phone or email another's.
 * @typedef {{ kind: "found", raw: string, id: number }
 *   | { kind: "choose", raw: string, ids: number[], why: Why }
 *   | { kind: "missing", raw: string }} Match
 */

/** Most people suggested for one line. */
const MOST = 5;

const EMAIL = /[^\s<>(),;:"]+@[^\s<>(),;:"]+\.[^\s<>(),;:"]+/;
const PHONE = /(?<!\d)(?:\+?1[\s.\-–—]*)?\(?\d{3}\)?[\s.\-–—]*\d{3}[\s.\-–—]*\d{4}(?!\d)/;
/** Bullets, tick boxes and numbering in front of a line. */
const MARKER = /^\s*(?:(?:[-–—•*·▪◦‣☐☑✓]|\[[ xX]?\]|\(?\d{1,3}[.)](?=\s))\s*)+/;
const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

/**
 * A name's words, without accents, capitals, apostrophes or anything in
 * brackets. Hyphens count as spaces.
 *
 * @param {string|null|undefined} text
 * @returns {string[]}
 */
function nameWords(text) {
    return String(text || "")
        .replace(/\([^)]*\)/g, " ")
        .normalize("NFD")
        .replace(/[\u0300-\u036f'’‘`.]/g, "")
        .toLowerCase()
        .split(/[^\p{L}]+/u)
        .filter(Boolean);
}

/**
 * A name's words with Jr, Sr and the like taken off.
 *
 * @param {string|null|undefined} text
 * @returns {{ words: string[], suffix: string }}
 */
function splitSuffix(text) {
    const words = nameWords(text);
    const suffix = words.length > 1 && SUFFIXES.has(words[words.length - 1]) ? words.pop() : "";
    return { words, suffix: suffix || "" };
}

/**
 * The last ten digits of a phone, or "" when there aren't ten.
 *
 * @param {string|null|undefined} phone
 * @returns {string}
 */
function tenDigits(phone) {
    const digits = String(phone || "").replace(/\D/g, "");
    return digits.length >= 10 ? digits.slice(-10) : "";
}

/**
 * The ways to read one part of a line as a name.
 *
 * @param {string} part
 * @returns {{ exact: string[], loose: string[] }}
 */
function readName(part) {
    const pieces = part.split(",").map((p) => p.trim()).filter((p) => nameWords(p).length);
    if (!pieces.length) return { exact: [], loose: [] };
    if (pieces.length === 1) return { exact: pieces, loose: [] };

    // "Smith, Jr, Sam" and "Smith, Sam, Jr": the suffix goes at the end.
    const isSuffix = (/** @type {string} */ p) => {
        const w = nameWords(p);
        return w.length === 1 && SUFFIXES.has(w[0]);
    };
    const suffix = pieces.find(isSuffix) || "";
    const names = pieces.filter((p) => !isSuffix(p));
    if (names.length === 1) return { exact: [`${names[0]} ${suffix}`], loose: [] };

    // "Smith Jr, Sam": the suffix is with the last name.
    const last = splitSuffix(names[0]);
    const swapped = [names[1], last.words.join(" "), last.suffix || suffix].filter(Boolean).join(" ");
    return {
        // The whole of "Last, First" first; then a full name beside something
        // else, as in "Sam Smith, Keyman".
        exact: [swapped, ...names.filter((p) => nameWords(p).length > 1)],
        loose: [names.join(" ")],
    };
}

/**
 * Read a pasted list: one entry per line, or per semicolon.
 *
 * @param {string} text
 * @returns {Line[]}
 */
export function readList(text) {
    return String(text || "")
        .split(/[\r\n;]+/)
        .map((raw) => raw.trim())
        .filter((raw) => /[\p{L}\d]/u.test(raw))
        .map((raw) => {
            let rest = raw.replace(MARKER, "").replace(/[\u2010\u2011]/g, "-");
            const email = (rest.match(EMAIL)?.[0] || "").toLowerCase();
            if (email) rest = rest.replace(EMAIL, "\t");
            const phone = tenDigits(rest.match(PHONE)?.[0]);
            if (phone) rest = rest.replace(PHONE, "\t");

            const parts = rest
                .split(/\s+[-–—]+\s+|\s*[–—|:]\s*|\t/)
                .map((p) => p.trim())
                .filter((p) => nameWords(p).length);
            const read = parts.map(readName);
            const exact = read.flatMap((r) => r.exact);
            const loose = read.flatMap((r) => r.loose);
            // First and last names in columns of their own.
            const columns = rest.split("\t").map((p) => p.trim());
            for (let i = 0; i + 1 < columns.length; i++) {
                if (nameWords(columns[i]).length && nameWords(columns[i + 1]).length) {
                    exact.push(`${columns[i]} ${columns[i + 1]}`);
                    loose.push(`${columns[i + 1]} ${columns[i]}`);
                }
            }
            return { raw, exact, loose, phone, email };
        })
        // Page numbers, dates and the like.
        .filter((line) => line.exact.length || line.phone || line.email);
}

/**
 * How far apart two words or names are, or null when they aren't alike.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number|null}
 */
function apart(a, b) {
    if (a === b) return 0;
    const longest = Math.max(a.length, b.length);
    if (Math.abs(a.length - b.length) > 2) return null;
    const letters = lettersApart(a, b);
    if (letters <= (longest >= 8 ? 2 : longest >= 4 ? 1 : 0)) return letters;
    return letters <= 2 && sound(a).length > 1 && sound(a) === sound(b) ? letters : null;
}

/**
 * How well a reading fits someone who doesn't have exactly that name; lower
 * is closer, null is not at all.
 *
 * @param {string[]} typed
 * @param {{ first: string[], last: string[] }} person
 * @returns {number|null}
 */
function similarity(typed, person) {
    const { first, last } = person;
    if (!first.length || !last.length || !typed.length) return null;
    const whole = [...first, ...last].join(" ");
    const joined = typed.join(" ");
    // The same name (another suffix), or the last name first.
    if (joined === whole) return 0;
    if (joined === [...last, ...first].join(" ")) return 1;
    // Only a first or a last name.
    if (typed.length === 1) {
        return joined === last.join(" ") || joined === first.join(" ") ? 4 : null;
    }
    // Something in front of or after the name.
    if (` ${joined} `.includes(` ${whole} `)) return 1;
    // A middle name, or one left out.
    if (typed[0] === first[0] && typed[typed.length - 1] === last[last.length - 1]) return 1;

    let best = null;
    for (let i = 1; i < typed.length; i++) {
        const typedFirst = typed.slice(0, i).join("");
        const typedLast = typed.slice(i).join("");
        const lastApart = apart(typedLast, last.join(""));
        if (lastApart === null) continue;
        // "S. Smith"
        const firstApart = typedFirst.length === 1 && first[0].startsWith(typedFirst)
            ? 1
            : apart(typedFirst, first.join(""));
        if (firstApart === null) continue;
        const score = 1 + firstApart + lastApart;
        if (best === null || score < best) best = score;
    }
    return best;
}

/**
 * Find each line's person.
 *
 * @param {Line[]} lines
 * @param {Person[]} people
 * @returns {{ matches: Match[], repeats: number }} One match for each line, in
 *   order, without lines that repeat one already found or not found (`repeats`).
 */
export function matchList(lines, people) {
    const known = people.map((p) => {
        const last = splitSuffix(p.lastName);
        return {
            id: p.id,
            first: nameWords(p.firstName),
            last: last.words,
            suffix: nameWords(p.suffix)[0] || last.suffix,
            phone: tenDigits(p.phone),
            email: String(p.email || "").trim().toLowerCase(),
        };
    });
    /** @type {Map<string, typeof known>} */
    const byName = new Map();
    for (const k of known) {
        const key = [...k.first, ...k.last].join(" ");
        if (key) byName.set(key, [...(byName.get(key) || []), k]);
    }

    /**
     * The people with exactly this name. Without a suffix it can be any of
     * them: a list may say "Sam Smith" and mean Sam Smith Jr.
     *
     * @param {string} name
     * @returns {typeof known}
     */
    const named = (name) => {
        const { words, suffix } = splitSuffix(name);
        const same = byName.get(words.join(" ")) || [];
        return suffix ? same.filter((k) => k.suffix === suffix) : same;
    };

    /**
     * People with a similar name, closest first.
     *
     * @param {Line} line
     * @returns {number[]}
     */
    const similar = (line) => {
        const readings = [...line.exact, ...line.loose].map((n) => splitSuffix(n).words);
        // Beside a full name, one word is a role or a crew.
        const full = readings.filter((w) => w.length > 1);
        const tried = full.length ? full : readings;
        return known
            .map((k) => {
                const scores = tried.map((w) => similarity(w, k)).filter((s) => s !== null);
                return { id: k.id, score: scores.length ? Math.min(...scores) : null };
            })
            .filter((s) => s.score !== null)
            .sort((a, b) => a.score - b.score)
            .slice(0, MOST)
            .map((s) => s.id);
    };

    /**
     * @param {Line} line
     * @returns {Match}
     */
    const find = (line) => {
        const { raw } = line;
        const contact = known.filter((k) =>
            (line.email && k.email === line.email) || (line.phone && k.phone === line.phone));
        const contactIds = new Set(contact.map((k) => k.id));

        let people = [];
        for (const name of line.exact) {
            people = named(name);
            if (people.length) break;
        }

        if (people.length) {
            const both = people.filter((k) => contactIds.has(k.id));
            if (both.length === 1) return { kind: "found", raw, id: both[0].id };
            if (!both.length && contact.length) {
                return choose(raw, [...people, ...contact].map((k) => k.id), "differs");
            }
            if (people.length === 1) return { kind: "found", raw, id: people[0].id };
            return choose(raw, (both.length ? both : people).map((k) => k.id), "several");
        }

        // An email by itself is one person's; with a name that isn't theirs, ask.
        if (!line.exact.length && line.email) {
            const owners = known.filter((k) => k.email === line.email);
            if (owners.length === 1) return { kind: "found", raw, id: owners[0].id };
        }
        const alike = similar(line);
        if (contact.length) {
            return choose(raw, [...contactIds, ...alike], alike.some((id) => contactIds.has(id)) ? "similar" : "contact");
        }
        return alike.length ? choose(raw, alike, "similar") : { kind: "missing", raw };
    };

    /**
     * A line with several people's full names ("Sam Smith, Ann Jones") as a
     * line for each, so nobody is lost. "Last, First" is one person.
     *
     * @param {Line} line
     * @returns {Line[]}
     */
    const apiece = (line) => {
        const hits = line.exact.filter((name) => named(name).length);
        if (hits.length < 2 || !line.raw.includes(hits[0])) return [line];
        const ids = new Set(hits.map((name) => named(name).map((k) => k.id).join()));
        return ids.size < 2 ? [line] : hits.map((name) => ({ ...line, raw: name, exact: [name], loose: [] }));
    };

    /** @type {Match[]} */
    const matches = [];
    const foundIds = new Set();
    const missing = new Set();
    let repeats = 0;
    for (const line of lines.flatMap(apiece)) {
        const m = find(line);
        // Two lines to choose for can be two people with one name, so both stay.
        const seen = m.kind === "found" ? foundIds : m.kind === "missing" ? missing : null;
        const key = m.kind === "found" ? m.id : m.raw.toLowerCase();
        if (seen?.has(key)) {
            repeats++;
            continue;
        }
        seen?.add(key);
        matches.push(m);
    }
    return { matches, repeats };
}

/**
 * A line someone has to choose for.
 *
 * @param {string} raw
 * @param {number[]} ids
 * @param {Why} why
 * @returns {Match}
 */
function choose(raw, ids, why) {
    return { kind: "choose", raw, ids: [...new Set(ids)].slice(0, Math.max(MOST, why === "several" ? ids.length : 0)), why };
}
