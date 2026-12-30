/**
 * @file src/config/toolHelp.js
 * @description What people ask for, and where the guide answers it (3.33.0).
 * Used by "What would you like to do?" on the dashboard (lib/askSite.js); the
 * phrases also help Find a Tool and the site map's search.
 *
 *   asks   Everyday ways to ask for it, as someone would type them. Little
 *          words ("how", "do", "someone") don't matter.
 *   guide  Headings in docs/AI_HELPER_GUIDE.md that explain it, without the
 *          "(Overseer+)" or "(3.13.0)" after them. The how-to steps are
 *          written from these sections only. A bold line in the guide's
 *          "Instructions for the AI" counts as a heading too.
 *
 * Every tool in tools.js needs an entry. `npm run audit:routes` fails when one
 * is missing or a heading isn't in the guide.
 */

/** @typedef {{ asks: string[], guide: string[] }} Help */

/** By tool id (src/config/tools.js). @type {Readonly<Record<string, Help>>} */
export const TOOL_HELP = Object.freeze({
    // Recruiting
    "recruits": {
        asks: ["approve new volunteers", "who asked to serve", "accept or decline a request", "confirm approved volunteers",
            "volunteers waiting for approval", "copy the sign-up link", "remove someone for the year",
            "can't find someone in the scheduler", "someone I approved is missing"],
        guide: ["How a volunteer gets onto the schedule", "Recruits", "Role standards"],
    },
    "decently-export": { asks: ["send names to Decently", "make the Decently file"], guide: ["Export to Decently"] },
    "decently-import": { asks: ["upload the Decently file", "Decently sent the file back"], guide: ["Import from Decently"] },
    // Volunteers
    "edit-volunteer": {
        asks: ["change a volunteer's phone number", "fix a volunteer's name", "update someone's email", "look up a volunteer",
            "deactivate a volunteer", "someone quit", "someone can't make it", "add days someone is unavailable", "someone is sick"],
        guide: ["Edit Volunteer", "Volunteer Account Oversight", "Blackout windows", "Getting old values back"],
    },
    "create-volunteer": {
        asks: ["add a new volunteer", "sign up someone without email", "make an account for someone"],
        guide: ["Create Volunteer"],
    },
    "contacts": { asks: ["find a phone number", "call a volunteer", "look up an email address", "how to reach someone"], guide: ["Contact Directory"] },
    "notes-report": {
        asks: ["read volunteer notes", "what did volunteers write", "read text replies", "who texted back", "things to follow up on"],
        guide: ["Notes Report", "Inbound SMS Messages"],
    },
    "send-reset": {
        asks: ["forgot password", "can't log in", "can't sign in", "locked out", "needs to finish their account",
            "didn't finish signing up", "resend the sign-up link"],
        guide: ["Send Reset Link"],
    },
    "magic-links": { asks: ["sign in without a password", "make a QR code", "set up a counting station"], guide: ["Magic Links"] },
    // Scheduling
    "scheduler": {
        asks: ["assign volunteers to shifts", "move someone to another shift", "swap two volunteers", "fill an empty shift",
            "take someone off a shift", "find a replacement", "someone can't make it", "build the schedule", "publish the schedule", "undo a change",
            "can't find someone in the scheduler"],
        guide: ["Scheduler", "How a volunteer gets onto the schedule", "Right-click context menu", "Pool pill behaviour", "Several people at once", "Time-conflict guard",
            "Back-to-back shifts", "Blackout windows", "Schedule Analysis"],
    },
    "volunteer-schedule": {
        asks: ["when does someone work", "send someone their schedule", "print one person's schedule", "see a volunteer's shifts"],
        guide: ["Volunteer Schedule"],
    },
    "conflict-grid": { asks: ["who is double booked", "see everyone's shifts at once", "find scheduling conflicts"], guide: ["Master Conflict Grid"] },
    "scheduler-report": { asks: ["print the schedule", "print the day's schedule", "publish the schedule", "make a schedule PDF"], guide: ["Schedule Report"] },
    "crew-assignments": { asks: ["put someone on a crew", "change someone's crew", "who is on a crew"], guide: ["Crew Assignments"] },
    "timelines": {
        asks: ["add a shift", "change shift times", "how many people a shift needs", "add a convention day", "add a session",
            "delete a shift", "copy a day", "allow double booking"],
        guide: ["Timelines"],
    },
    "locations": { asks: ["add a parking lot", "rename a garage", "add an entrance", "set how many cars fit"], guide: ["Locations"] },
    "rendezvous": { asks: ["change where a crew meets", "set the meeting point", "where do volunteers meet"], guide: ["Rendezvous Points"] },
    "schedule-rules": { asks: ["tell the AI our scheduling rules", "add a scheduling rule"], guide: ["Schedule Analysis Rules", "Schedule Analysis"] },
    // Messages
    "campaigns": {
        asks: ["send an email to everyone", "text everyone", "text all volunteers", "invite volunteers", "ask who can come",
            "start recruiting", "announce something", "message a group", "paste a list of names", "message a crew list", "message everyone on a shift", "text a crew"],
        guide: ["Campaign Center", "Answering invitations"],
    },
    "invitation-tracker": { asks: ["who hasn't replied", "who said yes", "who said no", "send a reminder to people who haven't answered"], guide: ["Invitation Tracker", "Answering invitations"] },
    "crew-messages": { asks: ["change what the reminder says", "change the wording of a shift text", "remind people to return radios"], guide: ["Crew Messages"] },
    "shift-alerts": { asks: ["remind volunteers about their shift", "text people working today", "did the reminder go out", "send shift reminders"], guide: ["Shift Alerts"] },
    "capacity-alerts": { asks: ["get a text when a lot is full", "warn me when a garage fills up"], guide: ["Capacity Alerts"] },
    "sms-management": { asks: ["someone isn't getting texts", "stopped getting texts", "turn texts back on", "who opted out", "stop texting someone"], guide: ["SMS Management"] },
    // Convention days
    "check-in": { asks: ["mark someone as here", "mark someone present", "someone didn't show up", "add a walk-in", "take attendance"], guide: ["Check-In Tool"] },
    "attendance-report": { asks: ["who showed up", "who didn't show up", "how many came"], guide: ["Attendance Report"] },
    "counts": { asks: ["count cars", "enter a car count", "log vehicles"], guide: ["Parking Counter"] },
    "lessons-learned": { asks: ["suggest something for next year", "write down what went wrong", "what should we do better"], guide: ["Submit & Review"] },
    // Signs
    "sign-library": { asks: ["find a sign", "see all the signs", "add a photo of a sign"], guide: ["Signs"] },
    "sign-builder": { asks: ["make a new sign", "change what a sign says"], guide: ["Signs"] },
    "sign-map": { asks: ["where does a sign go", "move a sign", "place a sign", "print the sign map"], guide: ["Signs"] },
    // Reports
    "app-status": { asks: ["who hasn't finished registering", "whose information is missing"], guide: ["Volunteer Application Status"] },
    "demographics": { asks: ["how old are our volunteers", "how many brothers and sisters"], guide: [] },
    "target-levels": { asks: ["how many more volunteers do we need", "are we short of people", "how full is the schedule"], guide: [] },
    "staff-usage": { asks: ["which crews have people without shifts", "who isn't being used"], guide: [] },
    "crew-attendance": { asks: ["attendance by crew", "which crew had no-shows"], guide: [] },
    "day-staffing": { asks: ["which crew needs help today", "where to move people"], guide: [] },
    "garage-capacity": { asks: ["how full are the garages", "how many cars came", "how much parking is left"], guide: ["Garage Capacity"] },
    // Department
    "todos": {
        asks: ["add a to-do", "what do I still have to do", "what needs to be done", "remind me to do something", "assign a task to someone",
            "make a checklist", "what is overdue", "what did we leave open last year"],
        guide: ["To-Do List"],
    },
    "department-settings": {
        asks: ["change our messages", "rename the department", "change who can fill a role", "change the welcome message"],
        guide: ["Department Settings", "Role standards"],
    },
    "crews": { asks: ["add a crew", "rename a crew", "change a crew's color", "add a role to a crew"], guide: ["Crews"] },
    "positions": {
        asks: ["give someone access", "give someone permission", "make someone an overseer", "take away someone's access", "who can do what"],
        guide: ["Positions", "Access: departments, positions and permissions", "10. Positions Reference"],
    },
    "oversight-structure": { asks: ["who reports to whom", "change the org chart", "show who is in charge"], guide: ["Oversight Structure"] },
    // Convention-wide
    "congregations": { asks: ["add a congregation", "congregation isn't on the list", "upload the congregation list"], guide: ["Congregations"] },
    "people-departments": { asks: ["which department is someone in", "everyone in every department"], guide: ["People & Departments"] },
    "system-variables": { asks: ["change the time zone", "change where the convention is", "add a location type"], guide: ["System Variables"] },
    "bug-reports": { asks: ["see reported problems", "is a bug fixed"], guide: [] },
});

/**
 * Pages in sitemap.json that people ask for, by path. The site map's others
 * (such as Login) aren't offered.
 * @type {Readonly<Record<string, Help>>}
 */
export const PAGE_HELP = Object.freeze({
    "/my-schedule": { asks: ["when do I work", "where do I go", "my shifts", "who is my overseer", "print my schedule"], guide: [] },
    "/my-account": {
        asks: ["change my email", "change my phone number", "change my password", "update my information", "stop getting texts",
            "sign in with Google", "days I can't come"],
        guide: ["2. My Account", "Changing an email or phone number", "Signing in with Google"],
    },
    "/maps": { asks: ["where do I park", "see the parking map", "how do I get there"], guide: ["Maps"] },
    "/schedules": { asks: ["see the whole schedule", "who is working today", "download the schedule"], guide: ["Schedules"] },
    "/signs": { asks: ["find a sign"], guide: ["Signs"] },
    "/lessons-learned": { asks: ["read last year's lessons"], guide: ["Lessons Learned Resources"] },
    "/counts": { asks: ["count cars"], guide: ["Parking Counter"] },
    "/whats-new": { asks: ["what changed on the site", "see new features"], guide: [] },
});

/**
 * Things the guide explains that have no page of their own. Only for people
 * with tools, and only as steps.
 * @type {ReadonlyArray<{ id: string, name: string, desc: string, guide: string[] }>}
 */
export const TOPICS = Object.freeze([
    { id: "topic-years", name: "Convention years", desc: "Starting the next convention year (rollover) and looking at past years.", guide: ["Convention Years"] },
    { id: "topic-onto-schedule", name: "Getting onto the schedule", desc: "Every step before someone can be scheduled, and how to find where a person stopped when they are missing from the Scheduler.", guide: ["How a volunteer gets onto the schedule"] },
    { id: "topic-dashboard", name: "The dashboard", desc: "What each card on the home page shows.", guide: ["Home Dashboard"] },
    { id: "topic-tours", name: "Guided tours", desc: "Starting a page's tour, and turning tour prompts off.", guide: ["Guided Tours"] },
    { id: "topic-details", name: "Yearly details check", desc: "Why volunteers are asked to check their details when they sign in.", guide: ["Yearly Details Check"] },
    { id: "topic-tips", name: "Tips and gotchas", desc: "Common surprises across the site.", guide: ["Tips and Gotchas"] },
]);
