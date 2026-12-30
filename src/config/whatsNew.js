/**
 * @file src/config/whatsNew.js
 * @description What changed in each release, in plain words, for the What's
 * New page and the dashboard notice (3.28.0, lib/whatsNew.js). Add an entry
 * with every release that changes something for the people using the site; a
 * release that doesn't can be left out. CHANGELOG.md has the technical list.
 *
 * Newest first. In an item:
 *   title  A few words; the dashboard notice uses it.
 *   text   One to three sentences on what they can do or will notice.
 *   for    Who it is for: permission keys, any one of them. Left out: everyone.
 *   link   The page it is about, when everyone it is for can open it.
 *
 * The repo is public: no names, and nothing about who qualifies for what.
 */

/**
 * @typedef {{ title: string, text: string, for?: string[], link?: string }} WhatsNewItem
 * @typedef {{ version: string, date: string, items: WhatsNewItem[] }} WhatsNewRelease
 */

/** @type {ReadonlyArray<WhatsNewRelease>} */
export const WHATS_NEW = Object.freeze([
    {
        version: "3.36.0",
        date: "2026-12-30",
        items: [
            {
                title: "Message people from the Scheduler",
                text: "Pick several names in the Scheduler, right-click one and choose Message these people, or right-click a location and choose Message this crew. Campaign Center opens on Announcement with them already selected. Nothing is sent until you write the message and press Send there.",
                for: ["campaigns.send"],
                link: "/oversight/tools/scheduler",
            },
            {
                title: "More room for names in the Scheduler",
                text: "Click Filters and sort above the volunteer pool to hide the filters or bring them back. A badge says how many are on. On a small screen the whole sidebar now scrolls, so the names are no longer squeezed.",
                for: ["scheduler.use"],
                link: "/oversight/tools/scheduler",
            },
        ],
    },
    {
        version: "3.35.0",
        date: "2026-12-30",
        items: [
            {
                title: "Paste a list of recipients",
                text: "In the Campaign Center, press Paste a list under Who gets it? and paste names, one on each line, such as a crew list copied from the Scheduler. You see who was found and choose where it isn't certain before anyone is added.",
                for: ["campaigns.send"],
                link: "/oversight/tools/campaigns",
            },
        ],
    },
    {
        version: "3.34.0",
        date: "2026-12-30",
        items: [
            {
                title: "To-Do List",
                text: "One list of what your department's oversight has to do this year, with due dates, who is on each item and running notes. The next few also show on your dashboard. Turn an item into a lesson for next year (it stays on the list until you mark it done), or tick Do this every year to be offered it again.",
                for: ["todos.view"],
                link: "/oversight/tools/todos",
            },
            {
                title: "Lessons Learned reports by year",
                text: "The year list on the Lessons Learned page works again, so you can open a past year's report.",
                for: ["lessons.viewAll"],
                link: "/lessons-learned",
            },
        ],
    },
    {
        version: "3.33.5",
        date: "2026-12-30",
        items: [
            {
                title: "AI reads times in notes correctly",
                text: "When a note or text says something like \"July 3 at 200\", the suggested blackout now has the time filled in. Your shift hours decide between AM and PM. If either could be right, you're asked to choose.",
                for: ["notes.view"],
                link: "/oversight/tools/notes-report",
            },
        ],
    },
    {
        version: "3.33.0",
        date: "2026-12-29",
        items: [
            {
                title: "What would you like to do?",
                text: "A new box on your dashboard finds the right page. Type what you want in your own words and pick from the pages that appear, or press Ask to have AI choose. Please leave out people's names.",
                link: "/",
            },
            {
                title: "How-to steps on your dashboard",
                text: "When you press Ask, short steps from the site's guide appear under the pages, with a warning before anything that sends, deletes or changes access.",
                for: ["scheduler.use", "volunteers.view", "campaigns.send", "decently.run", "attendance.checkIn", "notes.view"],
                link: "/",
            },
            {
                title: "AI reads dates in notes correctly",
                text: "AI could put a date from a note or text, such as July 2, on the wrong day of the week. It now knows this year's convention days. Look again at suggestions it made earlier from a date.",
                for: ["notes.view"],
                link: "/oversight/tools/notes-report",
            },
        ],
    },
    {
        version: "3.31.2",
        date: "2026-12-29",
        items: [
            {
                title: "Last year's notes stay in last year",
                text: "Dismissing or restoring an older note no longer brings it back among this year's notes. A note counts as this year's when its words were written or changed this year.",
                for: ["notes.view"],
            },
        ],
    },
    {
        version: "3.31.1",
        date: "2026-12-29",
        items: [
            {
                title: "Signed in wherever you start",
                text: "The site used to keep a separate sign-in for its address with and without www, so a link could ask you to sign in again. Both now lead to the same place. You may need to sign in once more after this update.",
            },
        ],
    },
    {
        version: "3.30.0",
        date: "2026-12-29",
        items: [
            {
                title: "Tools, regrouped",
                text: "The Tools menu, the Tools page and its sidebar now show the same tools in the same groups, and nothing is missing from the menu. On the Tools page, Find a Tool searches them by name or by what you want to do, in your own words.",
                for: ["scheduler.use", "volunteers.view", "campaigns.send", "decently.run", "attendance.checkIn", "notes.view"],
                link: "/oversight/tools",
            },
        ],
    },
    {
        version: "3.29.0",
        date: "2026-12-29",
        items: [
            {
                title: "Congregations and Decently",
                text: "Decently uses the same congregation list, so the export now names people whose congregation isn't on it and leaves them out until it's corrected. Recruits marks them too.",
                for: ["decently.run"],
                link: "/oversight/tools/decently-export",
            },
        ],
    },
    {
        version: "3.28.0",
        date: "2026-12-29",
        items: [
            {
                title: "What's New",
                text: "This page. After an update that changes something for you, your dashboard says so until you've looked.",
            },
        ],
    },
    {
        version: "3.27.0",
        date: "2026-12-29",
        items: [
            {
                title: "A yearly check of your details",
                text: "Once a year, at your first sign-in, you confirm that your contact and other details are still right. If nothing changed, it's one click.",
            },
            {
                title: "Volunteers waiting on you",
                text: "Your dashboard shows how many new volunteers are waiting for approval, and how many are ready to send to Decently.",
                for: ["decently.run"],
                link: "/",
            },
            {
                title: "Who hasn't checked their details",
                text: "Edit Volunteer marks people who haven't confirmed their details this year, and can show only them. If someone tells you theirs are right, you can mark it for them.",
                for: ["volunteers.edit"],
                link: "/editVolunteer",
            },
            {
                title: "Details not checked, on Recruits",
                text: "A flag on Recruits shows whose details may still be last year's.",
                for: ["department.approveVolunteers"],
                link: "/oversight/tools/recruits",
            },
            {
                title: "A new congregation list every year",
                text: "Starting a convention year clears the list. Put in the new one, or bring last year's back, on the Congregations page. It also lists volunteers whose congregation doesn't match.",
                for: ["convention.manageCongregations"],
                link: "/oversight/tools/congregations",
            },
        ],
    },
    {
        version: "3.26.0",
        date: "2026-12-29",
        items: [
            {
                title: "Manage the congregation list",
                text: "Upload a CSV or add congregations one at a time. You see what changes before anything is saved.",
                for: ["convention.manageCongregations"],
                link: "/oversight/tools/congregations",
            },
        ],
    },
    {
        version: "3.25.2",
        date: "2026-12-29",
        items: [
            {
                title: "Get old values back",
                text: "On My Account, Cancel puts a section back as it was, and Undo reverses what you just saved.",
                for: ["self.editProfile"],
                link: "/my-account",
            },
            {
                title: "Undo on Edit Volunteer",
                text: "Cancel and Undo work there too, and a changed phone or email shows what it was before.",
                for: ["volunteers.edit"],
                link: "/editVolunteer",
            },
        ],
    },
    {
        version: "3.25.1",
        date: "2026-12-29",
        items: [
            {
                title: "Changing your email",
                text: "A new email address is confirmed from a link we send to it. The old one keeps working until then.",
                for: ["self.editProfile"],
                link: "/my-account",
            },
            {
                title: "Phone numbers already in use",
                text: "When you give someone a phone number another person has, you see whose it is before you save. An email address can't be shared.",
                for: ["volunteers.edit", "volunteers.create"],
            },
        ],
    },
    {
        version: "3.25.0",
        date: "2026-12-29",
        items: [
            {
                title: "Sign in with Google",
                text: "Connect a Google account on My Account and sign in without a password. Your password keeps working until you turn it off.",
                for: ["self.editProfile"],
                link: "/my-account",
            },
        ],
    },
    {
        version: "3.24.0",
        date: "2026-12-29",
        items: [
            {
                title: "Clearer role standards",
                text: "Department Settings says in words who may serve in each role, and marks what is missing or unsaved.",
                for: ["department.manage"],
                link: "/oversight/tools/department",
            },
        ],
    },
    {
        version: "3.23.0",
        date: "2026-12-29",
        items: [
            {
                title: "No more temporary passwords",
                text: "When you create an account, the person sets their own password from a link that works for 7 days.",
                for: ["volunteers.create"],
                link: "/oversight/tools/create-volunteer",
            },
        ],
    },
]);
