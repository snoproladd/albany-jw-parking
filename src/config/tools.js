/**
 * @file src/config/tools.js
 * @description Every tool, once (3.30.0). The Tools page, its sidebar, the
 * header's Tools menu and the site map all read this list (lib/tools.js), so a
 * tool added here appears in all of them. `npm run audit:routes` checks that
 * each address exists and that whoever sees a tool can open it.
 *
 * To add a tool, put it in a group or section below:
 *   id     Unique; the Recruits badge finds its card by it.
 *   name   As the page calls itself.
 *   desc   One or two sentences for its card, also searched by Find a Tool.
 *   icon   Font Awesome classes.
 *   path   Its address, with ?tab= or #tab where it opens on a tab.
 *   perms  Permission keys that open it; any one is enough.
 *   also   Keys needed as well, when the page needs more than the tool does.
 * Names and descriptions go through the brand's wording (bt()).
 */

/**
 * @typedef {{ id: string, name: string, desc: string, icon: string, path: string, perms: string[], also: string[] }} Tool
 * @typedef {{ label: string|null, icon?: string, tools: Tool[] }} ToolSection
 *   label null: straight under the group's heading.
 * @typedef {{ id: string, label: string, icon: string, tone: string, sections: ToolSection[] }} ToolGroup
 *   tone: Bootstrap text colour of the group's icons.
 */

/**
 * @param {string} id
 * @param {string} name
 * @param {string} icon
 * @param {string} path
 * @param {string|string[]} perms
 * @param {string} desc
 * @param {string[]} [also]
 * @returns {Tool}
 */
const tool = (id, name, icon, path, perms, desc, also = []) =>
    Object.freeze({ id, name, icon, path, perms: Array.isArray(perms) ? perms : [perms], desc, also });

const T = "/oversight/tools";
const REPORTS = "volunteers.viewReports";

/** @type {ReadonlyArray<ToolGroup>} */
export const TOOL_GROUPS = Object.freeze([
    {
        id: "recruiting", label: "Recruiting", icon: "fa-solid fa-user-plus", tone: "primary",
        sections: [{ label: null, tools: [
            tool("recruits", "Recruits", "fa-solid fa-user-plus", `${T}/recruits`,
                ["department.approveVolunteers", "departments.approveVolunteers"],
                "This year's requests to serve: approve who asked, confirm who comes back approved, copy your sign-up link, and see the Decently history."),
            tool("decently-export", "Export to Decently", "fa-solid fa-file-export", `${T}/decently-export`, "decently.run",
                "Make the file of approved volunteers to send to Decently. People whose congregation isn't on the list are named first."),
            tool("decently-import", "Import from Decently", "fa-solid fa-file-import", `${T}/decently-import`, "decently.run",
                "Upload the file that comes back from Decently. It matches people to their records and flags anyone new."),
        ] }],
    },
    {
        id: "volunteers", label: "Volunteers", icon: "fa-solid fa-users", tone: "success",
        sections: [
            { label: null, tools: [
                tool("edit-volunteer", "Edit Volunteer", "fa-solid fa-id-card", "/editVolunteer", "volunteers.view",
                    "View and edit volunteer account information including contact, congregation, and spiritual details."),
                tool("create-volunteer", "Create Volunteer", "fa-solid fa-user-pen", `${T}/create-volunteer`, "volunteers.create",
                    "Create an account for someone who can't sign up online. They set their own password from a link."),
                tool("contacts", "Contact Directory", "fa-solid fa-address-book", `${T}/contacts`, "volunteers.view",
                    "Email and phone number for every volunteer with a completed registration."),
                tool("notes-report", "Notes Report", "fa-solid fa-note-sticky", `${T}/notes-report`, "notes.view",
                    "Review intake notes from volunteer registration. Acknowledge notes, create action items, and track resolutions."),
            ] },
            { label: "Sign-in help", icon: "fa-solid fa-key", tools: [
                tool("send-reset", "Send Reset Link", "fa-solid fa-link", `${T}/send-reset`, "volunteers.sendSignInLinks",
                    "Send a password reset link, or a link to finish an incomplete registration."),
                tool("magic-links", "Magic Links", "fa-solid fa-qrcode", `${T}/magic-links`, "volunteers.sendSignInLinks",
                    "Create passwordless sign-in links and QR codes, such as for shared counting stations, and revoke them."),
            ] },
        ],
    },
    {
        id: "scheduling", label: "Scheduling", icon: "fa-regular fa-calendar-days", tone: "info",
        sections: [
            { label: "Day to day", icon: "fa-solid fa-calendar-day", tools: [
                tool("scheduler", "Scheduler", "fa-solid fa-calendar-days", `${T}/scheduler`, "scheduler.use",
                    "Drag and drop volunteers onto shift slots. Filter the pool by position or crew; role requirements are checked for you."),
                tool("volunteer-schedule", "Volunteer Schedule", "fa-solid fa-calendar-check", `${T}/volunteer-schedule`, "scheduler.use",
                    "Look up any volunteer's shifts across all convention days. Print their schedule, or send it by text or email."),
                tool("conflict-grid", "Conflict Grid", "fa-solid fa-table-cells", `${T}/conflict-grid`, "scheduler.use",
                    "All volunteers against all shifts across every convention day, with scheduling and personal conflicts highlighted."),
                tool("scheduler-report", "Scheduler Report", "fa-solid fa-print", `${T}/scheduler/report`, "scheduler.use",
                    "A convention day's schedule laid out to print or publish."),
                tool("crew-assignments", "Crew Assignments", "fa-solid fa-people-group", `${T}/crew-assignments`, "crews.assign",
                    "Put volunteers on crews. Crews decide which shifts each volunteer can be scheduled for."),
            ] },
            { label: "Set up", icon: "fa-solid fa-sliders", tools: [
                tool("timelines", "Timelines", "fa-regular fa-clock", `${T}/timelines`, "shifts.manage",
                    "Set up convention days, sessions and shifts, and attach locations to them."),
                tool("locations", "Locations", "fa-solid fa-map-pin", `${T}/locationsAndTasks`, "locations.manage",
                    "The year's parking locations and zones, used to build shift assignments."),
                tool("rendezvous", "Rendezvous Points", "fa-solid fa-location-dot", `${T}/rendezvous`, "rendezvous.manage",
                    "Where a shift meets: description, address, floor, map pin and photo. Sent with the 15-minute shift text."),
                tool("schedule-rules", "Schedule Analysis Rules", "fa-solid fa-list-check", `${T}/schedule-rules`, "scheduler.manageRules",
                    "The standing rules the AI schedule analysis goes by when it finds and explains problems."),
            ] },
        ],
    },
    {
        id: "messages", label: "Messages", icon: "fa-solid fa-paper-plane", tone: "warning",
        sections: [{ label: null, tools: [
            tool("campaigns", "Campaign Center", "fa-solid fa-envelope-open-text", `${T}/campaigns`, "campaigns.send",
                "Send convention invitations by email or text, with templates and tracked replies."),
            tool("invitation-tracker", "Invitation Tracker", "fa-solid fa-chart-gantt", `${T}/campaigns/tracker`, "campaigns.send",
                "Sent invitations by campaign or answer, and who hasn't replied."),
            tool("crew-messages", "Crew Messages", "fa-solid fa-comments", `${T}/crew-messages`,
                ["crews_all.messages.manage", "crews_own.messages.manage"],
                "Give a crew its own wording of the 15-minute and end-of-shift texts, with hand-off and radio instructions."),
            tool("shift-alerts", "Shift Alerts", "fa-solid fa-bell", `${T}/shift-alerts`, "alerts.manageShiftAlerts",
                "Schedule and send shift reminder texts, and review everything that was sent."),
            tool("capacity-alerts", "Capacity Alerts", "fa-solid fa-triangle-exclamation", `${T}/capacity-alerts`, "alerts.manageCapacityAlerts",
                "Choose how full a lot gets before a text goes out, and who receives it."),
            tool("sms-management", "SMS Management", "fa-solid fa-comment-sms", "/editVolunteer?tab=sms", "sms.manageOptOuts",
                "Who receives texts and who opted out. Turn texts on for someone who asks in person.",
                ["volunteers.view"]),
        ] }],
    },
    {
        id: "convention-days", label: "Convention Days", icon: "fa-solid fa-clipboard-check", tone: "danger",
        sections: [{ label: null, tools: [
            tool("check-in", "Check-In Tool", "fa-solid fa-clipboard-check", `${T}/attendance/checkin`, "attendance.checkIn",
                "Record attendance shift by shift: mark arrivals, add walk-ins and note anything as it happens."),
            tool("attendance-report", "Attendance Report", "fa-solid fa-chart-bar", `${T}/attendance/report`, "attendance.viewReports",
                "Invited, answered, attended and no-show for each shift of a convention day."),
            tool("counts", "Parking Counter", "fa-solid fa-car", "/counts", "counts.log",
                "Log vehicle counts for a lot or garage on convention days."),
            tool("lessons-learned", "Lessons Learned", "fa-solid fa-lightbulb", `${T}/lessons-learned`, "lessons.submit",
                "Submit lessons from this year's convention, review your team's, and publish the final set."),
        ] }],
    },
    {
        id: "signs", label: "Signs", icon: "fa-solid fa-signs-post", tone: "secondary",
        sections: [{ label: null, tools: [
            tool("sign-library", "Sign Library", "fa-solid fa-table-list", "/signs", "signs.view",
                "Every sign with its text, arrow, photos and where it goes."),
            tool("sign-builder", "Sign Builder", "fa-solid fa-pen-to-square", "/signs/builder", "signs.manage",
                "Create reusable sign templates with text and arrow direction, and place each in several locations."),
            tool("sign-map", "Sign Map", "fa-solid fa-map-location-dot", "/signs/map", "signs.view",
                "Every sign on a satellite map, where those who manage signs can also place and move them."),
        ] }],
    },
    {
        id: "reports", label: "Reports", icon: "fa-solid fa-chart-pie", tone: "primary",
        sections: [
            { label: "Volunteers", icon: "fa-solid fa-users", tools: [
                tool("app-status", "Application Status", "fa-solid fa-clipboard-list", `${T}/reports?tab=app-status`, REPORTS,
                    "All volunteers with their registration status and any missing required information."),
                tool("demographics", "Demographics", "fa-solid fa-chart-pie", `${T}/reports?tab=demographics`, REPORTS,
                    "Age distribution, gender split, and spiritual privilege breakdown across active volunteers."),
                tool("target-levels", "Target Levels", "fa-solid fa-bullseye", `${T}/reports?tab=target-levels`, REPORTS,
                    "How many slots are filled against each convention day's target, and where you're short."),
            ] },
            { label: "Crews", icon: "fa-solid fa-people-group", tools: [
                tool("staff-usage", "Staff Usage", "fa-solid fa-layer-group", `${T}/reports?tab=staff-usage`, REPORTS,
                    "Each crew's size against the shifts its people actually have."),
            ] },
            { label: "Convention days", icon: "fa-solid fa-calendar-day", tools: [
                tool("crew-attendance", "Crew Attendance", "fa-solid fa-user-check", `${T}/reports?tab=crew-attendance`, REPORTS,
                    "Attended and no-show counts for each convention day."),
                tool("day-staffing", "Day Staffing", "fa-solid fa-people-arrows", `${T}/reports?tab=day-staffing`, REPORTS,
                    "Each crew's need, scheduled and present for a day, color-coded to show where to move people."),
                tool("garage-capacity", "Garage Capacity", "fa-solid fa-warehouse", `${T}/reports?tab=garage-capacity`, REPORTS,
                    "Vehicle counts and how full each garage or lot was across the day."),
            ] },
        ],
    },
    {
        id: "department", label: "Department", icon: "fa-solid fa-building-flag", tone: "success",
        sections: [{ label: null, tools: [
            tool("todos", "To-Do List", "fa-solid fa-list-check", `${T}/todos`, "todos.view",
                "What oversight has to do this year, who is on it and when it's due. Keep notes on each item, and turn one into a lesson for next year."),
            tool("department-settings", "Department Settings", "fa-solid fa-building-flag", `${T}/department`, "department.manage",
                "The department's name, description and icon, its messages, roles and standards, and its setup at a glance."),
            tool("crews", "Crews", "fa-solid fa-tags", `${T}/department#crews`, "department.manage",
                "Your department's crews, with their names, short labels, colors and icons. A tab of Department Settings."),
            tool("positions", "Positions", "fa-solid fa-user-shield", `${T}/positions`,
                ["positions.view", "positions.assign", "positions.manage", "departments.assignPositions"],
                "The department's positions, what each one allows, and who holds them."),
            tool("oversight-structure", "Layers of Oversight", "fa-solid fa-diagram-project", `${T}/oversightstructure`, "structure.manage",
                "The reporting structure shown on volunteers' home pages."),
        ] }],
    },
    {
        id: "convention-wide", label: "Convention-Wide", icon: "fa-solid fa-gear", tone: "info",
        sections: [{ label: null, tools: [
            tool("congregations", "Congregations", "fa-solid fa-people-roof", `${T}/congregations`, "convention.manageCongregations",
                "The congregations attending, which volunteers choose from. Add them one at a time or upload a CSV, and match the ones that don't fit."),
            tool("people-departments", "People & Departments", "fa-solid fa-building-user", `${T}/people-departments`, "departments.viewAllPeople",
                "Every volunteer and the departments they serve in, with positions, active and Decently status."),
            tool("system-variables", "System Variables", "fa-solid fa-database", `${T}/system-variables`, "systemVariables.manage",
                "The lists and settings used throughout the site, such as location types and the convention's time zone."),
            tool("bug-reports", "Bug Reports", "fa-solid fa-bug", `${T}/bug-reports`, "bugReports.manage",
                "Bugs people reported. Update their status and record how each was solved."),
        ] }],
    },
]);
