/**
 * @file lib/congregationCsv.js
 * @description Reading an uploaded list of congregations (3.26.0): the file's
 * bytes to text, the text to rows, and each row checked. No database here.
 */

/** Two-letter codes: US states and territories, and Canadian provinces. */
const STATES = Object.freeze({
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
    CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
    HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
    LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
    MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
    NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
    OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
    SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
    WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico",
    VI: "Virgin Islands", GU: "Guam",
    AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick",
    NL: "Newfoundland and Labrador", NS: "Nova Scotia", ON: "Ontario", PE: "Prince Edward Island",
    QC: "Quebec", SK: "Saskatchewan",
});

/** Code by lower-case full name. */
const CODE_BY_NAME = new Map(Object.entries(STATES).map(([code, name]) => [name.toLowerCase(), code]));

/** Longest name allowed: what the database column holds (3.26.1; was 100). */
export const MAX_NAME = 50;

/** Most rows one file may have. */
export const MAX_ROWS = 2000;

/**
 * @typedef {{ name: string, state: string }} Congregation
 */

/**
 * Tidy a congregation's name: single spaces, no ends.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function cleanName(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * A state as its two-letter code.
 *
 * @param {unknown} value  "NY", "ny", "N.Y." or "New York".
 * @returns {string|null} null when it isn't one we know.
 */
export function stateCode(value) {
    const text = cleanName(value);
    const code = text.replace(/[.\s]/g, "").toUpperCase();
    if (Object.hasOwn(STATES, code)) return code;
    return CODE_BY_NAME.get(text.toLowerCase()) || null;
}

/**
 * The text volunteers' records and every list use.
 *
 * @param {Congregation} c
 * @returns {string}
 */
export function congregationLabel(c) {
    return `${c.name}, ${c.state}`;
}

/**
 * For telling whether two are the same: name and state, ignoring case.
 *
 * @param {Congregation} c
 * @returns {string}
 */
export function congregationKey(c) {
    return `${cleanName(c.name).toLowerCase()}|${cleanName(c.state).toLowerCase()}`;
}

/**
 * Check one congregation as typed or uploaded.
 *
 * @param {{ name: unknown, state: unknown }} input
 * @returns {{ value: Congregation, error: null }|{ value: null, error: string }}
 */
export function checkCongregation(input) {
    const name = cleanName(input?.name);
    if (!name) return { value: null, error: "No name." };
    if (name.length > MAX_NAME) return { value: null, error: `The name is longer than ${MAX_NAME} characters.` };
    // Would run as a formula when the list is opened in a spreadsheet.
    if (/^[=+@-]/.test(name)) return { value: null, error: "A name can't start with =, +, - or @." };
    if (/[<>"\u0000-\u001f]/.test(name)) return { value: null, error: "The name has a character that isn't allowed." };
    if (!cleanName(input?.state)) return { value: null, error: "No state." };
    const state = stateCode(input.state);
    if (!state) return { value: null, error: `"${cleanName(input.state).slice(0, 30)}" isn't a state we know.` };
    return { value: { name, state }, error: null };
}

/**
 * An uploaded file's bytes as text: UTF-8, UTF-16 with its mark, or the
 * Windows encoding Excel's plain "CSV" uses.
 *
 * @param {Buffer} bytes
 * @returns {string}
 * @throws {Error} With a message for the person when it isn't text.
 */
export function decodeCsv(bytes) {
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error("The file is empty.");
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
        throw new Error("That's an Excel workbook. In Excel, choose Save As → CSV, then upload that file.");
    }
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    if (bytes.includes(0)) throw new Error("That doesn't look like a CSV file.");
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder("windows-1252").decode(bytes);
    }
}

/**
 * Split CSV text into rows. Handles quoted cells, and commas, semicolons or
 * tabs between cells.
 *
 * @param {string} text
 * @returns {Array<{ line: number, cells: string[] }>} Blank rows left out.
 */
export function splitCsv(text) {
    const source = text.replace(/^\uFEFF/, "");
    const firstLine = source.split(/\r\n|\r|\n/).find((l) => l.trim()) || "";
    const delimiter = [",", ";", "\t"]
        .map((d) => ({ d, n: firstLine.split(d).length }))
        .sort((a, b) => b.n - a.n)[0].d;

    const rows = [];
    let cells = [];
    let cell = "";
    let quoted = false;
    let line = 1;
    let rowLine = 1;
    const endRow = () => {
        cells.push(cell);
        if (cells.some((c) => c.trim())) rows.push({ line: rowLine, cells: cells.map((c) => c.trim()) });
        cells = [];
        cell = "";
    };
    for (let i = 0; i < source.length; i++) {
        const ch = source[i];
        if (ch === "\n" || (ch === "\r" && source[i + 1] !== "\n")) line++;
        if (quoted) {
            if (ch !== '"') cell += ch;
            else if (source[i + 1] === '"') { cell += '"'; i++; }
            else quoted = false;
        } else if (ch === '"' && !cell.trim()) {
            quoted = true;
            cell = "";
        } else if (ch === delimiter) {
            cells.push(cell);
            cell = "";
        } else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && source[i + 1] === "\n") continue;
            endRow();
            rowLine = line;
        } else {
            cell += ch;
        }
    }
    endRow();
    return rows;
}

/** Headings that name each column (lower case, letters only). */
const NAME_HEADINGS = new Set(["congregation", "congregations", "congregationname", "name", "congname", "cong"]);
const STATE_HEADINGS = new Set(["state", "st", "stateprovince", "province", "stateorprovince"]);

/**
 * Read congregations from CSV text.
 *
 * Columns are found by their headings, in any order. With no headings, the
 * first column is the name and the second the state. A single column may
 * hold "Albany North, NY".
 *
 * @param {string} text
 * @returns {{ rows: Array<Congregation & { line: number }>,
 *             problems: Array<{ line: number, text: string, reason: string }> }}
 * @throws {Error} With a message for the person when nothing can be read.
 */
export function parseCongregations(text) {
    const all = splitCsv(text);
    if (!all.length) throw new Error("The file has no rows.");

    const headings = all[0].cells.map((c) => c.toLowerCase().replace(/[^a-z]/g, ""));
    let nameAt = headings.findIndex((h) => NAME_HEADINGS.has(h));
    let stateAt = headings.findIndex((h) => STATE_HEADINGS.has(h));
    const hasHeadings = nameAt >= 0;
    if (!hasHeadings) {
        nameAt = 0;
        stateAt = 1;
    }
    const data = hasHeadings ? all.slice(1) : all;
    if (!data.length) throw new Error("The file has headings but no rows under them.");
    if (data.length > MAX_ROWS) throw new Error(`The file has more than ${MAX_ROWS} rows.`);

    const rows = [];
    const problems = [];
    const firstLine = new Map();
    for (const { line, cells } of data) {
        let name = cells[nameAt] ?? "";
        let state = stateAt >= 0 ? cells[stateAt] ?? "" : "";
        if (!state) {
            const both = /^(.*),\s*([^,]+)$/.exec(name);
            if (both && stateCode(both[2])) [, name, state] = both;
        }
        const { value, error } = checkCongregation({ name, state });
        if (error) {
            problems.push({ line, text: cells.filter(Boolean).join(", ").slice(0, 120), reason: error });
            continue;
        }
        const key = congregationKey(value);
        if (firstLine.has(key)) {
            problems.push({ line, text: congregationLabel(value), reason: `Already on line ${firstLine.get(key)}.` });
            continue;
        }
        firstLine.set(key, line);
        rows.push({ ...value, line });
    }
    return { rows, problems };
}

/** Words written more than one way. */
const SAME_WORD = Object.freeze({
    mt: "mount", mtn: "mountain", st: "saint", ste: "sainte", ft: "fort",
    n: "north", s: "south", e: "east", w: "west", ctr: "center", centre: "center", hts: "heights",
});

/**
 * A name in one form for spotting likely matches.
 *
 * @param {string} name
 * @returns {string}
 */
function looseName(name) {
    return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
        .replace(/[^a-z0-9]+/g, " ").trim().split(" ")
        .filter((w) => w !== "congregation")
        .map((w) => SAME_WORD[w] || w)
        .join("");
}

/**
 * Whether two texts differ by at most one letter added, dropped or changed.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function withinOneLetter(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let endA = a.length - 1;
    let endB = b.length - 1;
    while (endA >= i && endB >= i && a[endA] === b[endB]) { endA--; endB--; }
    return endA - i <= 0 && endB - i <= 0;
}

/** Words that tell two congregations in one place apart. */
const PART_WORDS = new Set(["north", "south", "east", "west", "central", "center"]);

/**
 * A name by how it sounds (3.29.0): "Schodack" and "Skodak" come out the
 * same. Vowels count only at the start.
 *
 * @param {string} name
 * @returns {string}
 */
function soundOf(name) {
    const s = looseName(name)
        .replace(/sch|sk|sc(?![eiy])/g, "sk")
        .replace(/ph/g, "f").replace(/ght/g, "t").replace(/gh(?![aeiouy])/g, "").replace(/^wr/, "r").replace(/^kn/, "n")
        .replace(/ck|q/g, "k").replace(/c(?=[eiy])/g, "s").replace(/ch/g, "C").replace(/sh/g, "S")
        .replace(/c/g, "k").replace(/x/g, "ks").replace(/z/g, "s");
    return (s[0] || "") + s.slice(1).replace(/[aeiouyhw]/g, "").replace(/(.)\1+/g, "$1");
}

/**
 * What tells a name apart from others in the same place: its numbers and
 * "North", "South" and so on.
 *
 * @param {string} name
 * @returns {string}
 */
function partOf(name) {
    const words = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").map((w) => SAME_WORD[w] || w);
    return words.filter((w) => PART_WORDS.has(w) || /\d/.test(w)).sort().join(" ");
}

/**
 * A name without the words partOf() reads.
 *
 * @param {string} name
 * @returns {string}
 */
function withoutPart(name) {
    return name.split(/\s+/).filter((w) => !partOf(w)).join(" ");
}

/**
 * How many letters to add, drop or change to turn one text into another.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function lettersApart(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) {
            next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        row = next;
    }
    return row[b.length];
}

/**
 * The ones that look or sound like what someone typed, closest first (3.29.0).
 *
 * @param {{ name: string, state?: string }} typed
 * @param {Congregation[]} existing
 * @param {number} [most]
 * @returns {Congregation[]}
 */
export function similarCongregations(typed, existing, most = 3) {
    const loose = looseName(cleanName(typed.name));
    if (loose.length < 3) return [];
    const state = stateCode(typed.state);
    const sound = soundOf(typed.name);
    const part = partOf(typed.name);
    return existing
        .filter((c) => !state || stateCode(c.state) === state)
        .map((c) => {
            // "Albany" may be typed for "Albany North" or "Albany South".
            const otherPart = partOf(c.name);
            const place = !part && otherPart ? withoutPart(c.name) : c.name;
            const later = place === c.name ? 0 : 3;
            if (part !== otherPart && !later) return null;
            const other = looseName(place);
            const apart = lettersApart(loose, other);
            if (apart === 0) return { c, rank: later };
            if (sound.length >= 3 && sound === soundOf(place)) return { c, rank: later + 1 + apart / 100 };
            if (apart <= (loose.length >= 8 ? 2 : loose.length >= 4 ? 1 : 0)) return { c, rank: later + 2 + apart / 100 };
            // The start of a longer name.
            return !part && other.startsWith(loose) ? { c, rank: 6 } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.rank - b.rank || a.c.name.localeCompare(b.c.name))
        .slice(0, most)
        .map(({ c }) => c);
}

/**
 * A congregation already on the list that a new one is probably the same as,
 * such as "Mt. Kisco" and "Mount Kisco", or "Skodak" and "Schodack".
 *
 * @param {Congregation} added
 * @param {Congregation[]} existing
 * @returns {Congregation|null}
 */
export function likelyMatch(added, existing) {
    const wanted = looseName(added.name);
    if (!wanted) return null;
    const same = existing.filter((c) => stateCode(c.state) === added.state);
    return same.find((c) => looseName(c.name) === wanted)
        || (wanted.length >= 5 && !/\d/.test(wanted)
            ? same.find((c) => withinOneLetter(looseName(c.name), wanted))
            : null)
        // By sound, among those for the same part of a place.
        || similarCongregations(added, same).find((c) =>
            partOf(c.name) === partOf(added.name) && !looseName(c.name).startsWith(wanted))
        || null;
}

/**
 * The list as a CSV file, in the layout an upload reads. Starts with a byte
 * order mark, so Excel shows accents correctly.
 *
 * @param {Array<Congregation & { attending: boolean }>} list
 * @returns {string}
 */
export function congregationsToCsv(list) {
    const cell = (value) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    return `\uFEFF${["Congregation,State,Attending",
        ...list.map((c) => `${cell(c.name)},${cell(c.state)},${c.attending ? "Yes" : "No"}`)].join("\r\n")}\r\n`;
}
