/**
 * @file lib/todos.js
 * @description The To-Do List's database side (3.34.0): what a department's
 * oversight has to do in a convention year. Row-level security keeps each
 * department to its own.
 *
 * People's names are saved with their ids. A convention admin who isn't in
 * the department can use the list, but can't be looked up from inside it.
 */

import sql from "mssql";
import { query } from "../src/config/azureConfig.js";

/** Longest values taken; the columns' sizes. */
export const TODO_LIMITS = Object.freeze({ title: 200, details: 2000, note: 1000 });

/**
 * @typedef {{
 *   id: number, year: number, title: string, details: string|null, dueDate: string|null,
 *   repeatYearly: boolean, assignedTo: number|null, assignedName: string|null,
 *   doneAt: string|null, doneByName: string|null, lessonId: number|null,
 *   createdBy: number|null, createdByName: string|null, createdAt: string,
 *   notes: Array<{ note: string, by: string|null, at: string }>
 * }} Todo
 *   dueDate: YYYY-MM-DD.
 * @typedef {{ title: string, details: string|null, dueDate: string|null, repeatYearly: boolean, assignedTo: number|null, assignedName: string|null }} TodoFields
 */

/** Columns of a Todo, from oversight_todos t. */
const COLUMNS = `
    t.id, t.year, t.title, t.details, CONVERT(varchar(10), t.due_date, 23) AS dueDate,
    t.repeat_yearly AS repeatYearly, t.assigned_to AS assignedTo, t.assigned_name AS assignedName,
    CONVERT(varchar(19), t.done_at, 126) + 'Z' AS doneAt, t.done_by_name AS doneByName,
    t.lesson_id AS lessonId, t.created_by AS createdBy, t.created_by_name AS createdByName,
    CONVERT(varchar(19), t.created_at, 126) + 'Z' AS createdAt,
    (SELECT n.note, n.created_by_name AS [by], CONVERT(varchar(19), n.created_at, 126) + 'Z' AS [at]
     FROM   dbo.oversight_todo_notes n
     WHERE  n.todo_id = t.id
     ORDER  BY n.created_at, n.id
     FOR JSON PATH, INCLUDE_NULL_VALUES) AS notesJson`;

/** Overdue and soonest first, then the undated, oldest first. */
const ORDER = "ORDER BY IIF(t.due_date IS NULL, 1, 0), t.due_date, t.id";

/**
 * @param {any} row
 * @returns {Todo}
 */
function toTodo({ notesJson, ...row }) {
    return { ...row, repeatYearly: Boolean(row.repeatYearly), notes: notesJson ? JSON.parse(notesJson) : [] };
}

/**
 * Add an item's fields to a request.
 *
 * @param {import("mssql").Request} req
 * @param {TodoFields} fields
 * @returns {void}
 */
function bindFields(req, fields) {
    req.input("title", sql.NVarChar(TODO_LIMITS.title), fields.title);
    req.input("details", sql.NVarChar(TODO_LIMITS.details), fields.details);
    req.input("dueDate", sql.VarChar(10), fields.dueDate);
    req.input("repeatYearly", sql.Bit, fields.repeatYearly);
    req.input("assignedTo", sql.Int, fields.assignedTo);
    req.input("assignedName", sql.NVarChar(200), fields.assignedName);
}

/**
 * A year's items, open ones first in the order they are due, then the done
 * ones, latest first.
 *
 * @param {number} year
 * @returns {Promise<Todo[]>}
 */
export async function listTodos(year) {
    const result = await query(
        `SELECT ${COLUMNS} FROM dbo.oversight_todos t WHERE t.year = @year ${ORDER};`,
        (req) => req.input("year", sql.Int, year),
    );
    const all = (result.recordset || []).map(toTodo);
    const done = all.filter((t) => t.doneAt).sort((a, b) => b.doneAt.localeCompare(a.doneAt));
    return [...all.filter((t) => !t.doneAt), ...done];
}

/**
 * What the year before left for this one: items never finished, and finished
 * ones marked to do every year. Ones already brought in, or made into a
 * lesson and not yearly, are left out.
 *
 * @param {number} activeYear
 * @returns {Promise<Todo[]>}
 */
export async function listLeftOver(activeYear) {
    const result = await query(
        `SELECT ${COLUMNS}
         FROM   dbo.oversight_todos t
         WHERE  t.year = @lastYear
           AND  (t.repeat_yearly = 1 OR (t.done_at IS NULL AND t.lesson_id IS NULL))
           AND  NOT EXISTS (SELECT 1 FROM dbo.oversight_todos c WHERE c.carried_from = t.id)
         ${ORDER};`,
        (req) => req.input("lastYear", sql.Int, activeYear - 1),
    );
    return (result.recordset || []).map(toTodo);
}

/**
 * One item.
 *
 * @param {number} id
 * @returns {Promise<Todo|null>}
 */
export async function getTodo(id) {
    const result = await query(
        `SELECT ${COLUMNS} FROM dbo.oversight_todos t WHERE t.id = @id;`,
        (req) => req.input("id", sql.Int, id),
    );
    const row = result.recordset?.[0];
    return row ? toTodo(row) : null;
}

/**
 * Who can be responsible: the department's people whose position or own
 * grant lets them see the list.
 *
 * @returns {Promise<Array<{ id: number, name: string }>>}
 */
export async function listTodoPeople() {
    const result = await query(
        `SELECT v.id, CONCAT(v.firstName, N' ', v.lastName) AS name
         FROM   dbo.volunteer_in v
         WHERE  ISNULL(v.registration_status, N'') <> N'deleted'
           AND  (EXISTS (SELECT 1
                         FROM   dbo.member_positions mp
                         JOIN   dbo.positions p             ON p.id = mp.position_id AND p.active = 1
                         JOIN   dbo.position_permissions pp ON pp.position_id = mp.position_id
                         WHERE  mp.volunteer_id = v.id
                           AND  mp.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
                           AND  pp.permission_key = N'todos.view')
              OR EXISTS (SELECT 1
                         FROM   dbo.member_permissions g
                         WHERE  g.volunteer_id = v.id
                           AND  g.department_id = CAST(SESSION_CONTEXT(N'department_id') AS INT)
                           AND  g.permission_key = N'todos.view'
                           AND  (g.expires_at IS NULL OR g.expires_at > SYSUTCDATETIME())))
         ORDER  BY v.firstName, v.lastName;`,
    );
    return result.recordset || [];
}

/**
 * Add an item.
 *
 * @param {TodoFields & { year: number, createdBy: number, createdByName: string }} todo
 * @returns {Promise<number>} Its id.
 */
export async function createTodo(todo) {
    const result = await query(
        `INSERT INTO dbo.oversight_todos
             (year, title, details, due_date, repeat_yearly, assigned_to, assigned_name, created_by, created_by_name)
         OUTPUT INSERTED.id
         VALUES (@year, @title, @details, CONVERT(date, @dueDate, 23), @repeatYearly, @assignedTo, @assignedName, @createdBy, @createdByName);`,
        (req) => {
            bindFields(req, todo);
            req.input("year", sql.Int, todo.year);
            req.input("createdBy", sql.Int, todo.createdBy);
            req.input("createdByName", sql.NVarChar(200), todo.createdByName);
        },
    );
    return result.recordset[0].id;
}

/**
 * Change an item.
 *
 * @param {number} id
 * @param {TodoFields} fields
 * @returns {Promise<void>}
 */
export async function updateTodo(id, fields) {
    await query(
        `UPDATE dbo.oversight_todos
         SET    title = @title, details = @details, due_date = CONVERT(date, @dueDate, 23),
                repeat_yearly = @repeatYearly, assigned_to = @assignedTo, assigned_name = @assignedName,
                updated_at = SYSUTCDATETIME()
         WHERE  id = @id;`,
        (req) => {
            bindFields(req, fields);
            req.input("id", sql.Int, id);
        },
    );
}

/**
 * Mark an item done, or open again. Done twice keeps the first.
 *
 * @param {number} id
 * @param {string|null} doneBy  Who finished it; null opens it again.
 * @returns {Promise<void>}
 */
export async function setTodoDone(id, doneBy) {
    await query(
        `UPDATE dbo.oversight_todos
         SET    done_at = IIF(@doneBy IS NULL, NULL, SYSUTCDATETIME()), done_by_name = @doneBy
         WHERE  id = @id AND (@doneBy IS NULL OR done_at IS NULL);`,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("doneBy", sql.NVarChar(200), doneBy);
        },
    );
}

/**
 * Add a note to an item.
 *
 * @param {number} id
 * @param {string} note
 * @param {string} by
 * @returns {Promise<void>}
 */
export async function addTodoNote(id, note, by) {
    await query(
        `INSERT INTO dbo.oversight_todo_notes (todo_id, note, created_by_name)
         SELECT t.id, @note, @by FROM dbo.oversight_todos t WHERE t.id = @id;`,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("note", sql.NVarChar(TODO_LIMITS.note), note);
            req.input("by", sql.NVarChar(200), by);
        },
    );
}

/**
 * Delete an item and its notes.
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function deleteTodo(id) {
    await query("DELETE FROM dbo.oversight_todos WHERE id = @id;", (req) => req.input("id", sql.Int, id));
}

/**
 * Bring last year's item into this year, as a new open one. Its due date and
 * the person responsible are left to choose again.
 *
 * @param {number} id
 * @param {number} activeYear
 * @param {number} by
 * @param {string} byName
 * @returns {Promise<boolean>} false when it isn't last year's, or was brought in already.
 */
export async function carryTodo(id, activeYear, by, byName) {
    const result = await query(
        `INSERT INTO dbo.oversight_todos
             (year, title, details, repeat_yearly, carried_from, created_by, created_by_name)
         OUTPUT INSERTED.id
         SELECT @activeYear, t.title, t.details, t.repeat_yearly, t.id, @by, @byName
         FROM   dbo.oversight_todos t
         WHERE  t.id = @id
           AND  t.year = @activeYear - 1
           AND  NOT EXISTS (SELECT 1 FROM dbo.oversight_todos c WHERE c.carried_from = t.id);`,
        (req) => {
            req.input("id", sql.Int, id);
            req.input("activeYear", sql.Int, activeYear);
            req.input("by", sql.Int, by);
            req.input("byName", sql.NVarChar(200), byName);
        },
    );
    return Boolean(result.recordset?.length);
}

/**
 * Record that an item became a lesson (Lessons Learned).
 *
 * @param {number} id
 * @param {number} lessonId
 * @returns {Promise<void>}
 */
export async function setTodoLesson(id, lessonId) {
    await query(
        "UPDATE dbo.oversight_todos SET lesson_id = @lessonId WHERE id = @id;",
        (req) => {
            req.input("id", sql.Int, id);
            req.input("lessonId", sql.Int, lessonId);
        },
    );
}

/**
 * The dashboard card: how many are open, overdue and someone's own, and the
 * next three.
 *
 * @param {number} year
 * @param {number} userId
 * @param {string} today  YYYY-MM-DD where the convention is.
 * @returns {Promise<{ open: number, overdue: number, mine: number, next: Array<{ id: number, title: string, dueDate: string|null, assignedName: string|null }> }>}
 */
export async function summarizeTodos(year, userId, today) {
    const result = await query(
        `SELECT t.id, t.title, CONVERT(varchar(10), t.due_date, 23) AS dueDate,
                t.assigned_to AS assignedTo, t.assigned_name AS assignedName
         FROM   dbo.oversight_todos t
         WHERE  t.year = @year AND t.done_at IS NULL
         ${ORDER};`,
        (req) => req.input("year", sql.Int, year),
    );
    const open = result.recordset || [];
    return {
        open: open.length,
        overdue: open.filter((t) => t.dueDate && t.dueDate < today).length,
        mine: open.filter((t) => t.assignedTo === userId).length,
        next: open.slice(0, 3).map(({ id, title, dueDate, assignedName }) => ({ id, title, dueDate, assignedName })),
    };
}
