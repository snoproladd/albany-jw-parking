/**
 * @file lib/weather.js
 * @description The dashboard weather widget's forecast (3.3.2), fetched by
 * the server from Open-Meteo for the active convention year's venue (System
 * Variables: city, state, ZIP and time zone) and kept in memory.
 *
 *  - Venue → coordinates through Open-Meteo's geocoding API, kept for the
 *    life of the process (a failed look-up is retried after an hour). No
 *    venue city set → Albany, NY; a city that can't be found → no weather.
 *  - Forecast kept for FRESH_MS (30 minutes) per place and zone, so every
 *    dashboard load shares one request. If Open-Meteo is down, the last good
 *    forecast is answered (marked stale) for up to STALE_MS (6 hours).
 *  - Requests already in flight are shared, so a burst of page loads makes
 *    one call.
 *
 * Open-Meteo is free and needs no API key.
 * @see https://open-meteo.com/en/docs
 * @see https://open-meteo.com/en/docs/geocoding-api
 */

// ============================================================
// Constants
// ============================================================

/** How long a forecast is served without asking Open-Meteo again. */
const FRESH_MS = 30 * 60 * 1000;

/** How long the last good forecast may stand in while Open-Meteo fails. */
const STALE_MS = 6 * 60 * 60 * 1000;

/** How long a failed venue look-up is remembered before trying again. */
const GEOCODE_RETRY_MS = 60 * 60 * 1000;

/** Time allowed for one Open-Meteo request. */
const REQUEST_TIMEOUT_MS = 8000;

/** Used when no venue city is set (the forecast before 3.3.2). */
const DEFAULT_PLACE = Object.freeze({
    label: "Albany, NY",
    latitude: 42.6526,
    longitude: -73.7562,
});

/** Zone used when the venue has none. */
const DEFAULT_TIME_ZONE = "America/New_York";

/**
 * US state and DC names by postal code, to match geocoding results (which
 * give the state's full name) to the venue's state.
 * @type {Readonly<Record<string, string>>}
 */
const US_STATES = Object.freeze({
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
    CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
    FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
    IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana",
    ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
    MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
    NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
    NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
    OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
    RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
    TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
    WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
});

// ============================================================
// Caches
// ============================================================

/**
 * Venue look-ups: "city|state|zip" → place, or a failure with retry time.
 * @type {Map<string, { place: Place|null, retryAt: number }>}
 */
const _places = new Map();

/**
 * Forecasts: "lat,lon,zone" → last good forecast and when it was fetched.
 * @type {Map<string, { data: object, fetchedAt: number }>}
 */
const _forecasts = new Map();

/**
 * Requests in flight, shared by callers asking for the same thing.
 * @type {Map<string, Promise<any>>}
 */
const _inFlight = new Map();

/**
 * @typedef {{ label: string, latitude: number, longitude: number }} Place
 */

// ============================================================
// Helpers
// ============================================================

/**
 * @param {...any} args
 * @returns {void}
 */
function logWarn(...args) {
    console.warn(`[${new Date().toISOString()}] [lib/weather.js]`, ...args);
}

/**
 * GET a JSON document from Open-Meteo with a timeout.
 *
 * @param {string} url
 * @returns {Promise<any>}
 * @throws {Error} On a network error, timeout or non-2xx answer.
 */
async function getJson(url) {
    const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    return res.json();
}

/**
 * Run `task` once per key at a time: callers asking while it runs share its
 * promise.
 *
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
function shared(key, task) {
    const running = _inFlight.get(key);
    if (running) return running;
    const p = task().finally(() => _inFlight.delete(key));
    _inFlight.set(key, p);
    return p;
}

/**
 * The state's full name for a code or name ("NY" or "New York" → "New York").
 *
 * @param {string|null|undefined} state
 * @returns {string}
 */
function stateName(state) {
    const s = String(state || "").trim();
    return US_STATES[s.toUpperCase()] || s;
}

// ============================================================
// Venue → coordinates
// ============================================================

/**
 * Coordinates and a display label for a venue, from Open-Meteo's geocoding
 * search by city name (US only). When several places share the name, the
 * one whose postcodes include the ZIP wins, then one in the venue's state,
 * then the first result. Null when nothing matched or the look-up failed.
 *
 * @param {{ city: string, state?: string|null, zip?: string|null }} venue
 * @returns {Promise<Place|null>}
 */
async function geocodeVenue(venue) {
    const city = venue.city.trim();
    const key = [city, venue.state || "", venue.zip || ""].join("|").toLowerCase();
    const hit = _places.get(key);
    if (hit && (hit.place || hit.retryAt > Date.now())) return hit.place;

    return shared(`geo:${key}`, async () => {
        let place = null;
        try {
            const url =
                "https://geocoding-api.open-meteo.com/v1/search" +
                `?name=${encodeURIComponent(city)}&count=20&language=en&format=json&countryCode=US`;
            const data = await getJson(url);
            const results = Array.isArray(data?.results) ? data.results : [];
            const zip = String(venue.zip || "").trim().slice(0, 5);
            const wantState = stateName(venue.state).toLowerCase();
            const pick =
                (zip && results.find((r) => Array.isArray(r.postcodes) && r.postcodes.includes(zip))) ||
                (wantState && results.find((r) => String(r.admin1 || "").toLowerCase() === wantState)) ||
                results[0] ||
                null;
            if (pick && Number.isFinite(pick.latitude) && Number.isFinite(pick.longitude)) {
                const st = String(venue.state || "").trim();
                place = {
                    label: st ? `${pick.name}, ${st}` : `${pick.name}, ${pick.admin1 || "US"}`,
                    latitude: pick.latitude,
                    longitude: pick.longitude,
                };
            } else {
                logWarn(`No place found for venue "${city}${venue.state ? `, ${venue.state}` : ""}".`);
            }
        } catch (err) {
            logWarn("Venue look-up failed:", err.message || err);
        }
        _places.set(key, { place, retryAt: Date.now() + GEOCODE_RETRY_MS });
        return place;
    });
}

// ============================================================
// Forecast
// ============================================================

/**
 * Fetch current conditions and a three-day forecast for a place.
 *
 * @param {Place} place
 * @param {string} timeZone IANA zone for the daily dates.
 * @returns {Promise<{ current: object, daily: object }>}
 */
async function fetchForecast(place, timeZone) {
    const url =
        "https://api.open-meteo.com/v1/forecast" +
        `?latitude=${place.latitude}&longitude=${place.longitude}` +
        "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m" +
        "&daily=weather_code,temperature_2m_max,temperature_2m_min" +
        "&temperature_unit=fahrenheit&wind_speed_unit=mph" +
        `&timezone=${encodeURIComponent(timeZone)}` +
        "&forecast_days=3";
    const data = await getJson(url);
    if (!data?.current || !data?.daily?.time) throw new Error("Forecast answer is missing data.");
    return { current: data.current, daily: data.daily };
}

/**
 * The forecast for the dashboard: from memory when fresh, otherwise from
 * Open-Meteo; if that fails, the last good one while it is under STALE_MS
 * old. Null when there is nothing to show.
 *
 * @param {{ city?: string|null, state?: string|null, zip?: string|null,
 *           timeZone?: string|null }|null} venue The active year's venue.
 * @returns {Promise<{ city: string, current: object, daily: object,
 *   fetchedAt: string, stale: boolean }|null>}
 */
export async function getDashboardWeather(venue) {
    const timeZone = venue?.timeZone || DEFAULT_TIME_ZONE;
    // A venue that can't be found shows no weather rather than Albany's.
    const place = venue?.city?.trim()
        ? await geocodeVenue(/** @type {any} */ (venue))
        : DEFAULT_PLACE;
    if (!place) return null;

    const key = `${place.latitude},${place.longitude},${timeZone}`;
    const cached = _forecasts.get(key);
    const now = Date.now();

    /**
     * @param {{ data: object, fetchedAt: number }} entry
     * @param {boolean} stale
     */
    const answer = (entry, stale) => ({
        city: place.label,
        .../** @type {{ current: object, daily: object }} */ (entry.data),
        fetchedAt: new Date(entry.fetchedAt).toISOString(),
        stale,
    });

    if (cached && now - cached.fetchedAt < FRESH_MS) return answer(cached, false);

    try {
        const data = await shared(`wx:${key}`, () => fetchForecast(place, timeZone));
        const entry = { data, fetchedAt: Date.now() };
        _forecasts.set(key, entry);
        return answer(entry, false);
    } catch (err) {
        logWarn(`Forecast fetch failed for ${place.label}:`, err.message || err);
        if (cached && now - cached.fetchedAt < STALE_MS) return answer(cached, true);
        return null;
    }
}
