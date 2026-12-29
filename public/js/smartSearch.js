/**
 * @file smartSearch.js
 * @description Finding things by what someone means (3.31.0), for Find a Tool
 * (oversightTools.js) and the site map's search (sitemapSearch.js). For each
 * word typed it tries, in order, and stops at the first that finds something:
 *
 *   1. the word itself, whatever its ending ("messaging" finds "Messages"),
 *      or the start of one, together with words that mean the same (RELATED)
 *   2. a word spelled almost the same ("shedule"), or that sounds the same
 *      ("sine" finds "Signs")
 *
 * Every word has to match. When nothing has them all, the ones with the most
 * are shown. No page access here, so it can be tested in Node.
 */

/**
 * Words people use for the same thing. A word may be in several rows. They
 * are compared without their endings, so one form of each is enough.
 */
const RELATED = [
    ["message", "text", "sms", "notification", "notify", "communication"],
    ["alert", "reminder", "notification", "notify", "warning", "remind"],
    ["email", "mail"],
    ["invite", "invitation", "campaign", "rsvp"],
    ["volunteer", "person", "people", "member", "helper", "worker", "staff"],
    ["schedule", "calendar", "roster", "rota", "shift", "assignment"],
    ["timeline", "session", "shift", "program", "hours"],
    ["location", "place", "lot", "garage", "zone", "area"],
    ["rendezvous", "meet", "meetup", "meeting"],
    ["count", "tally", "vehicle", "car", "parking"],
    ["attendance", "attend", "came", "present", "absent", "noshow", "arrival", "arrive", "checkin"],
    ["capacity", "full", "occupancy"],
    ["report", "statistics", "stats", "chart", "graph", "numbers"],
    ["permission", "access", "rights", "role", "position"],
    ["password", "login", "signin", "reset", "locked"],
    ["create", "add", "new", "register"],
    ["edit", "change", "update", "modify", "correct", "profile"],
    ["export", "download"],
    ["import", "upload"],
    ["setting", "configure", "configuration", "options", "preferences", "setup"],
    ["crew", "team", "group"],
    ["sign", "signage", "placard", "arrow"],
    ["map", "directions", "route"],
    ["bug", "error", "problem", "issue", "broken"],
    ["congregation", "cong"],
    ["note", "comment", "remark"],
    ["contact", "phone", "directory", "address"],
    ["print", "pdf", "printout", "paper"],
    ["lesson", "feedback", "suggestion", "improvement"],
    ["recruit", "applicant", "application", "approve", "approval", "request"],
    ["oversight", "overseer", "hierarchy", "structure"],
    ["conflict", "clash", "overlap"],
    ["rule", "policy"],
    ["demographics", "age", "gender"],
];

/** Pairs that are one word here, so "sign in" isn't about signs. */
const JOINED = [
    [/\bsign(?:ing)?[\s-]?in\b/g, "signin"],
    [/\blog(?:ging)?[\s-]?in\b/g, "login"],
    [/\bcheck(?:ing)?[\s-]?in\b/g, "checkin"],
    [/\bset[\s-]up\b/g, "setup"],
    [/\bmeet(?:ing)?[\s-]up\b/g, "meetup"],
    [/\bno[\s-]shows?\b/g, "noshow"],
];

/** Words that say nothing about what is looked for. */
const EMPTY = new Set(("a an and the to of for from in on at by with my me i we you it is are be do does how what "
    + "where when who can want need find see show get go open page tool").split(" "));

/**
 * A word without its ending: message, messages and messaging come out alike.
 *
 * @param {string} word  Lower case.
 * @returns {string}
 */
export function stem(word) {
    // Not "set".
    if (word.length < 4 || word === "setting") return word;
    if (word === "settings") return "setting";
    const cut = word
        .replace(/ies$/, "y")
        .replace(/(?:ings?|ers?|ors?|ed|es|e|s)$/, "");
    const kept = cut.length >= 3 ? cut : word;
    // mapping, planned
    return kept.replace(/([^aeiou])\1$/, "$1");
}

/**
 * Text as its words.
 *
 * @param {string} text
 * @returns {string[]}
 */
function words(text) {
    let t = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’]/g, "");
    for (const [pattern, one] of JOINED) t = t.replace(pattern, one);
    return t.split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * A word by how it sounds. Vowels count only at the start.
 *
 * @param {string} word
 * @returns {string}
 */
function sound(word) {
    const s = word
        .replace(/sch|sc(?![eiy])/g, "sk").replace(/ph/g, "f")
        .replace(/igh/g, "i").replace(/gh/g, "").replace(/gn/g, "n")
        .replace(/^wr/, "r").replace(/^kn/, "n").replace(/^wh/, "w")
        .replace(/ck|q/g, "k").replace(/c(?=[eiy])/g, "s").replace(/ch/g, "C").replace(/sh/g, "S")
        .replace(/c/g, "k").replace(/x/g, "ks").replace(/z/g, "s");
    return (s[0] || "") + s.slice(1).replace(/[aeiouyhw]/g, "").replace(/(.)\1+/g, "$1");
}

/**
 * How many letters to add, drop, change or swap to turn one word into another.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function lettersApart(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
            }
        }
    }
    return d[a.length][b.length];
}

/** RELATED by stem: each word's stem to the stems that mean the same. @type {Map<string, Set<string>>} */
const SAME_MEANING = new Map();
for (const row of RELATED) {
    const stems = row.map(stem);
    for (const s of stems) {
        const all = SAME_MEANING.get(s) || new Set();
        stems.forEach((other) => all.add(other));
        SAME_MEANING.set(s, all);
    }
}

/**
 * @typedef {{ names: Set<string>, raw: string[], all: Set<string>, allRaw: string[] }} Entry
 *   names / raw: the words of its name, as stems and as written.
 *   all / allRaw: those and its description's.
 */

/**
 * Make something findable.
 *
 * @param {string} name   Its name, its group and words people may use for it.
 * @param {string} [text] Its description.
 * @returns {Entry}
 */
export function entry(name, text = "") {
    const raw = words(name);
    const allRaw = [...raw, ...words(text)];
    return { names: new Set(raw.map(stem)), raw, all: new Set(allRaw.map(stem)), allRaw };
}

/**
 * Which entries one typed word finds.
 *
 * @param {string} word
 * @param {Entry[]} entries
 * @returns {Set<Entry>}
 */
function findWord(word, entries) {
    const s = stem(word);

    // Itself in any form, or its beginning; and what means the same, by name.
    const same = SAME_MEANING.get(s) || new Set();
    let found = entries.filter((e) => e.all.has(s)
        || e.allRaw.some((w) => word.length >= 2 && w.startsWith(word))
        || [...same].some((other) => e.names.has(other)));
    if (found.length) return new Set(found);
    if (word.length < 4) return new Set();

    // Close in spelling, or the same in sound; by name first.
    const most = word.length >= 8 ? 2 : 1;
    const key = sound(s);
    const isLike = (w) => (w.length >= 4 && w[0] === word[0]
            && Math.min(lettersApart(word, w), lettersApart(s, stem(w))) <= most)
        || (key.length >= 2 && sound(stem(w)) === key);
    const known = [...SAME_MEANING.keys()].filter(isLike);
    found = entries.filter((e) => e.raw.some(isLike) || known.some((k) => e.names.has(k)));
    if (!found.length) found = entries.filter((e) => e.allRaw.some(isLike));
    if (!found.length) {
        // A misspelled word that only means the same as something here.
        const meant = new Set(known.flatMap((k) => [...SAME_MEANING.get(k)]));
        found = entries.filter((e) => [...meant].some((m) => e.names.has(m)));
    }
    return new Set(found);
}

/**
 * The entries that fit what was typed.
 *
 * @param {string} query
 * @param {Entry[]} entries
 * @returns {Set<Entry>} All of them when nothing was typed.
 */
export function search(query, entries) {
    const typed = words(query);
    const useful = typed.filter((w) => !EMPTY.has(w));
    const asked = useful.length ? useful : typed;
    if (!asked.length) return new Set(entries);

    const hits = new Map();
    for (const word of asked) {
        for (const e of findWord(word, entries)) hits.set(e, (hits.get(e) || 0) + 1);
    }
    const best = Math.max(0, ...hits.values());
    return new Set([...hits].filter(([, n]) => n === best).map(([e]) => e));
}
