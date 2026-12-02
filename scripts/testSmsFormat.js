/**
 * @file scripts/testSmsFormat.js
 * @description Standalone harness for eyeballing the SMS + email bodies
 * produced by lib/publishSchedule._buildBatchNotification, and (3.9.0) the
 * single and combined 15-minute reminder texts and (3.10.0) the
 * end-of-shift texts from lib/alertScheduler.js, with the built-in wording
 * (no custom messages) —
 * no PDF gen, no Graph upload, no Azure auth, no DB queries. The imports
 * read .env, so run with:
 *   node --env-file=.env scripts/testSmsFormat.js
 * It exits by itself when done.
 */

import { _buildBatchNotification } from '../lib/publishSchedule.js';
import { buildT15Message, buildCombinedT15Message, buildShiftEndMessage } from '../lib/alertScheduler.js';

/**
 * Render one case and print subject + char counts + SMS + email bodies.
 *
 * @param {string} label
 * @param {object} vol
 * @param {Array<object>} dayInfos
 * @returns {void}
 */
function run(label, vol, dayInfos) {
    const { subject, emailBody, smsBody } = _buildBatchNotification(vol, dayInfos);
    console.log('\n' + '='.repeat(72));
    console.log(`CASE: ${label}`);
    console.log('='.repeat(72));
    console.log(`Subject:   ${subject}`);
    console.log(`SMS chars: ${smsBody.length}`);
    console.log('--- SMS ---');
    console.log(smsBody);
    console.log('--- EMAIL ---');
    console.log(emailBody);
}

const vol = { id: 1, firstName: 'Jake', lastName: 'Ladd' };

// Seat role fields (3.4.0, lib/crewRoleText.js). member_roles is how many
// member roles the seat's location has: a member seat is only tagged when
// there are two or more.
const KEYMAN = { role_name: 'Keyman',      role_short: 'K',  role_tier: 'lead',      member_roles: 1 };
const KA     = { role_name: 'Keyman Asst', role_short: 'KA', role_tier: 'assistant', member_roles: 1 };
const VOL    = { role_name: 'Volunteer',   role_short: 'V',  role_tier: 'member',    member_roles: 1 };
const WAND   = { role_name: 'Wand',        role_short: 'W',  role_tier: 'member',    member_roles: 2 };

// ── Case 1: 3 days, single location each (matches your actual SMS sample)
run('3 days, single location (Parking Desk)', vol, [
    {
        dayId: 1, dayLabel: 'Friday', conventionDate: '2026-07-03',
        downloadUrl: 'https://www.albanyjwparking.org/schedule/pdf/1782849778706-Friday_Schedule_Jul_3_2026.pdf',
        isRemoved: false,
        assignments: [
            { shift_label: 'Desk AM 1',         location_name: 'Parking Desk', start_time: '10:00 AM', end_time: '11:10 AM', ...VOL },
            { shift_label: 'Desk AM 2',         location_name: 'Parking Desk', start_time: '11:10 AM', end_time: '12:45 PM', ...VOL },
            { shift_label: 'Desk Afternoon 1',  location_name: 'Parking Desk', start_time: '12:45 PM', end_time: '2:00 PM',  ...VOL },
            { shift_label: 'Afternoon Desk 2',  location_name: 'Parking Desk', start_time: '2:00 PM',  end_time: '3:30 PM',  ...VOL },
            { shift_label: 'Post-Session Desk', location_name: 'Parking Desk', start_time: '3:30 PM',  end_time: '5:00 PM',  ...VOL },
        ],
    },
    {
        dayId: 2, dayLabel: 'Saturday', conventionDate: '2026-07-04',
        downloadUrl: 'https://www.albanyjwparking.org/schedule/pdf/1782849798329-Saturday_Schedule_Jul_4_2026.pdf',
        isRemoved: false,
        assignments: [
            { shift_label: 'Pre-Session Desk',  location_name: 'Parking Desk', start_time: '5:30 AM',  end_time: '10:00 AM', ...KEYMAN },
            { shift_label: 'Desk Morning 1',    location_name: 'Parking Desk', start_time: '10:00 AM', end_time: '11:00 AM', ...VOL },
            { shift_label: 'Morning Desk 2',    location_name: 'Parking Desk', start_time: '11:00 AM', end_time: '12:00 PM', ...VOL },
            { shift_label: 'Desk Lunch',        location_name: 'Parking Desk', start_time: '12:00 PM', end_time: '1:00 PM',  ...VOL },
            { shift_label: 'Afternoon Desk 1',  location_name: 'Parking Desk', start_time: '1:00 PM',  end_time: '2:15 PM',  ...VOL },
            { shift_label: 'Afternoon Desk 2',  location_name: 'Parking Desk', start_time: '2:15 PM',  end_time: '3:30 PM',  ...VOL },
            { shift_label: 'Afternoon Desk 3',  location_name: 'Parking Desk', start_time: '3:30 PM',  end_time: '4:30 PM',  ...VOL },
            { shift_label: 'Post-Session Desk', location_name: 'Parking Desk', start_time: '4:30 PM',  end_time: '6:00 PM',  ...VOL },
        ],
    },
    {
        dayId: 3, dayLabel: 'Sunday', conventionDate: '2026-07-05',
        downloadUrl: 'https://www.albanyjwparking.org/schedule/pdf/1782849812089-Sunday_Schedule_Jul_5_2026.pdf',
        isRemoved: false,
        assignments: [
            { shift_label: 'Pre-Session Desk',  location_name: 'Parking Desk', start_time: '5:30 AM',  end_time: '10:00 AM', ...VOL },
            { shift_label: 'Morning Desk 1',    location_name: 'Parking Desk', start_time: '10:00 AM', end_time: '11:10 AM', ...VOL },
            { shift_label: 'Morning Desk 2',    location_name: 'Parking Desk', start_time: '11:10 AM', end_time: '12:45 PM', ...VOL },
            { shift_label: 'Afternoon Desk 2',  location_name: 'Parking Desk', start_time: '12:45 PM', end_time: '2:00 PM',  ...VOL },
            { shift_label: 'Afternoon Desk 2',  location_name: 'Parking Desk', start_time: '2:00 PM',  end_time: '3:45 PM',  ...VOL },
            { shift_label: 'Post-Session Desk', location_name: 'Parking Desk', start_time: '3:45 PM',  end_time: '5:00 PM',  ...VOL },
        ],
    },
]);

// ── Case 2: single day, multi-location (exercises indented sub-blocks)
run('Single day, multi-location', vol, [
    {
        dayId: 1, dayLabel: 'Saturday', conventionDate: '2026-07-04',
        downloadUrl: 'https://example.com/saturday.pdf',
        isRemoved: false,
        assignments: [
            { shift_label: 'Lot Setup',    location_name: 'Garage A',     start_time: '6:00 AM',  end_time: '8:00 AM',  ...KEYMAN },
            { shift_label: 'Lot Coverage', location_name: 'Garage A',     start_time: '8:00 AM',  end_time: '10:00 AM', ...VOL },
            { shift_label: 'Desk Morning', location_name: 'Parking Desk', start_time: '10:00 AM', end_time: '12:00 PM', ...VOL },
            { shift_label: 'Drop-off',     location_name: 'North Entry',  start_time: '12:00 PM', end_time: '2:00 PM',  ...KA },
        ],
    },
]);

// ── Case 2b: crew roles and duties (3.4.0) — two member roles at Security
// Gate, so the Wand seat is tagged; duties follow the tag
run('Crew roles + duties', vol, [
    {
        dayId: 1, dayLabel: 'Saturday', conventionDate: '2026-07-04',
        downloadUrl: 'https://example.com/saturday.pdf',
        isRemoved: false,
        assignments: [
            { shift_label: 'Gate AM', location_name: 'Security Gate', start_time: '6:00 AM', end_time: '8:00 AM', ...KEYMAN, duty: 'Radio check' },
            { shift_label: 'Gate Mid', location_name: 'Security Gate', start_time: '8:00 AM', end_time: '10:00 AM', ...WAND, duty: 'East door' },
            { shift_label: 'Gate Late', location_name: 'Security Gate', start_time: '10:00 AM', end_time: '12:00 PM', ...VOL, duty: 'Line control' },
        ],
    },
]);

// ── Case 3: removed from a day (differential mode)
run('Removed from one day', vol, [
    {
        dayId: 1, dayLabel: 'Friday', conventionDate: '2026-07-03',
        downloadUrl: 'https://example.com/friday.pdf',
        isRemoved: true,
        assignments: [
            { shift_label: 'Desk AM 1', location_name: 'Parking Desk', start_time: '10:00 AM', end_time: '11:10 AM', ...VOL },
        ],
    },
]);

// ── Case 4: oversight-only, no assignments (simple headline path)
run('Oversight-only, no assignments', vol, [
    {
        dayId: 1, dayLabel: 'Friday', conventionDate: '2026-07-03',
        downloadUrl: 'https://example.com/friday.pdf',
        isRemoved: false,
        assignments: [],
    },
]);

/**
 * Print one reminder text (15-minute, 3.9.0; end-of-shift, 3.10.0) with its length.
 *
 * @param {string} label
 * @param {string} body
 * @returns {void}
 */
function runT15(label, body) {
    console.log('\n' + '='.repeat(72));
    console.log(`TEXT CASE: ${label}`);
    console.log('='.repeat(72));
    console.log(`SMS chars: ${body.length}`);
    console.log('--- SMS ---');
    console.log(body);
}

// Two crew shifts ten minutes apart, as getT15CandidateShifts returns them.
const T15_INGRESS = {
    firstName: 'Jake', event_type_name: 'Ingress', shift_label: 'Ingress AM',
    start_time: '07:00:00', convention_date: '2026-07-04', sms_code: 'SAIN',
    ...KEYMAN, duty: 'Radio check',
    leads_text: null,
    rv_location_name: 'Garage A', rv_description: 'By the elevator lobby', rv_floor: '1',
    rv_address: '51 S Pearl St', rv_photo: null, rv_sa_id: 11,
};
const T15_SECURITY = {
    firstName: 'Jake', event_type_name: 'Security', shift_label: 'Gate AM',
    start_time: '07:10:00', convention_date: '2026-07-04', sms_code: 'SASE',
    ...WAND, duty: 'East door',
    leads_text: 'Keyman: Sam Rivera (518-555-0142)',
    rv_location_name: 'Security Gate', rv_description: null, rv_floor: null,
    rv_address: null, rv_photo: null, rv_sa_id: 12,
};

// ── T-15 case 1: one shift (unchanged default text)
runT15('Single shift', buildT15Message([], T15_SECURITY));

// ── T-15 case 1b (3.10.0): crew lists neighbouring shifts — who you relieve
runT15('Single shift, who you relieve', buildT15Message([], {
    ...T15_SECURITY, sms_neighbour_contacts: true, has_prev: 1,
    before_text: 'Ann Lee (518-555-0199)', location_name: 'Security Gate',
}));

// ── T-15 case 1c (3.10.0): first shift at the location
runT15('Single shift, first of the day', buildT15Message([], {
    ...T15_SECURITY, sms_neighbour_contacts: true, has_prev: 0, before_text: null, location_name: 'Security Gate',
}));

// ── T-15 case 2: two shifts starting 10 minutes apart, one text
runT15('Combined: two shifts 10 minutes apart', buildCombinedT15Message([], [T15_INGRESS, T15_SECURITY]));

// End-of-shift texts (3.10.0), as getShiftEndCandidates returns them.
const END_SECURITY = {
    ...T15_SECURITY, end_time: '09:00:00', location_name: 'Security Gate',
    end_reminder_minutes: 10, sms_meetup: true, sms_neighbour_contacts: true,
    has_next: 1, stays_on: 0, after_text: 'Bo Diaz (518-555-0111)',
    next_rv_location_name: 'Security Gate', next_rv_description: 'Radio table by the north doors',
    next_rv_floor: null, next_rv_address: null, next_rv_photo: null, next_rv_sa_id: 13,
};

// ── End case 1: someone relieves you, at the next shift's meet-up point
runT15('End of shift, relieved', buildShiftEndMessage([], END_SECURITY));

// ── End case 2: last shift at the location
runT15('End of shift, last of the day', buildShiftEndMessage([], {
    ...END_SECURITY, has_next: 0, after_text: null,
    next_rv_location_name: null, next_rv_description: null, next_rv_sa_id: null,
}));

// The imports open the database pool and timers; end the run here.
process.exit(0);
