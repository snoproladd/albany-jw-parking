/**
 * @file routes/todoRoutes.js
 * @description The To-Do List (3.34.0): what a department's oversight has to
 * do this year, shared by everyone holding todos.view.
 *
 *   GET    /oversight/tools/todos    The page; ?year= shows a past year, read-only
 *   GET    /api/todos                ?year= -> { items, leftOver, people }
 *   GET    /api/todos/summary        The dashboard card
 *   GET    /api/todos/:id            One item (Lessons Learned fills its form from it)
 *   POST   /api/todos                Add
 *   PUT    /api/todos/:id            Change
 *   POST   /api/todos/:id/done       { done }
 *   POST   /api/todos/:id/notes      { note }
 *   POST   /api/todos/:id/carry      Bring last year's item into this year
 *   DELETE /api/todos/:id
 *
 * Changing or deleting someone else's item needs todos.manage. Closed years
 * are refused by middleware/closedYearGuard.js, except /carry, which only
 * adds to this year. The database is lib/todos.js.
 */

import express from "express";
import { requirePermission } from "../middleware/requirePermission.js";
import { getActiveYear, resolveViewYear } from "../lib/conventionYear.js";
import { conventionToday } from "../lib/conventionTime.js";
import {
    TODO_LIMITS,
    addTodoNote,
    carryTodo,
    createTodo,
    deleteTodo,
    getTodo,
    listLeftOver,
    listTodoPeople,
    listTodos,
    setTodoDone,
    summarizeTodos,
    updateTodo,
} from "../lib/todos.js";

/**
 * Text from a request, trimmed.
 *
 * @param {unknown} value
 * @returns {string}
 */
const text = (value) => (typeof value === "string" ? value.trim() : "");

/**
 * Whether a string is a real calendar date, YYYY-MM-DD.
 *
 * @param {string} value
 * @returns {boolean}
 */
function isDate(value) {
    if (!/^20\d\d-\d\d-\d\d$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/**
 * @param {{ csrfProtection: import("express").RequestHandler, logError?: (...args: any[]) => void }} deps
 * @returns {import("express").Router}
 */
export function todoRouter({ csrfProtection, logError = console.error }) {
    const router = express.Router();

    /**
     * The signed-in person's name, kept with what they do.
     *
     * @param {import("express").Request} req
     * @returns {string}
     */
    function myName(req) {
        const name = [req.session.firstName, req.session.lastName].filter(Boolean).join(" ").trim();
        return (name || req.session.userEmail || `volunteer ${req.session.userId}`).slice(0, 200);
    }

    /**
     * Whether the person may change or delete an item.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../lib/todos.js").Todo} todo
     * @returns {boolean}
     */
    function mayChange(req, res, todo) {
        return todo.createdBy === Number(req.session.userId) || res.locals.can("todos.manage");
    }

    /**
     * Run a handler; anything unexpected becomes a 500 with a plain message.
     *
     * @param {(req: import("express").Request, res: import("express").Response) => Promise<any>} fn
     * @returns {import("express").RequestHandler}
     */
    const safely = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (err) {
            logError(`[${req.method} ${req.path}]`, err);
            if (!res.headersSent) res.status(500).json({ success: false, error: "That didn't work. Please try again." });
        }
    };

    /**
     * The item in the address, or a 404.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @returns {Promise<import("../lib/todos.js").Todo|null>}
     */
    async function findTodo(req, res) {
        const id = Number(req.params.id);
        const todo = Number.isInteger(id) && id > 0 ? await getTodo(id) : null;
        if (!todo) res.status(404).json({ success: false, error: "That item isn't on the list any more." });
        return todo;
    }

    /**
     * An item's fields from a request, checked; otherwise answers it.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../lib/todos.js").Todo|null} [now]  The item being changed.
     * @returns {Promise<import("../lib/todos.js").TodoFields|null>}
     */
    async function readFields(req, res, now = null) {
        const refuse = (error) => {
            res.status(400).json({ success: false, error });
            return null;
        };
        const title = text(req.body?.title);
        const details = text(req.body?.details);
        const dueDate = text(req.body?.dueDate);
        if (!title) return refuse("Say what needs to be done.");
        if (title.length > TODO_LIMITS.title) return refuse(`Keep it to ${TODO_LIMITS.title} characters; put the rest in Details.`);
        if (details.length > TODO_LIMITS.details) return refuse(`Keep the details to ${TODO_LIMITS.details} characters.`);
        if (dueDate && !isDate(dueDate)) return refuse("That due date isn't a real date.");

        const assignedTo = Number(req.body?.assignedTo) || null;
        let assignedName = null;
        if (assignedTo) {
            if (assignedTo === now?.assignedTo) assignedName = now.assignedName;
            else if (assignedTo === Number(req.session.userId)) assignedName = myName(req);
            else {
                assignedName = (await listTodoPeople()).find((p) => p.id === assignedTo)?.name || null;
                if (!assignedName) return refuse("That person can't see the to-do list. Choose someone else.");
            }
        }
        return {
            title, details: details || null, dueDate: dueDate || null,
            repeatYearly: req.body?.repeatYearly === true, assignedTo, assignedName,
        };
    }

    router.get("/oversight/tools/todos", requirePermission("todos.view"), csrfProtection, safely(async (req, res) => {
        const activeYear = await getActiveYear();
        const year = resolveViewYear(req.query.year, activeYear);
        res.render("authentication_and_accounts/todos", {
            csrfToken: req.csrfToken(),
            todos: {
                year,
                activeYear,
                today: conventionToday(),
                me: { id: Number(req.session.userId), name: myName(req) },
                canManage: res.locals.can("todos.manage"),
                canLessons: res.locals.can("lessons.submit"),
                limits: TODO_LIMITS,
            },
        });
    }));

    router.get("/api/todos", requirePermission("todos.view"), safely(async (req, res) => {
        const activeYear = await getActiveYear();
        const year = resolveViewYear(req.query.year, activeYear);
        const [items, leftOver, people] = await Promise.all([
            listTodos(year),
            year === activeYear ? listLeftOver(activeYear) : [],
            year === activeYear ? listTodoPeople() : [],
        ]);
        res.json({ success: true, items, leftOver, people });
    }));

    router.get("/api/todos/summary", requirePermission("todos.view"), safely(async (req, res) => {
        const today = conventionToday();
        const summary = await summarizeTodos(await getActiveYear(), Number(req.session.userId), today);
        res.json({ success: true, today, ...summary });
    }));

    router.get("/api/todos/:id", requirePermission("todos.view"), safely(async (req, res) => {
        const todo = await findTodo(req, res);
        if (todo) res.json({ success: true, todo });
    }));

    router.post("/api/todos", requirePermission("todos.view"), csrfProtection, safely(async (req, res) => {
        const fields = await readFields(req, res);
        if (!fields) return;
        const id = await createTodo({
            ...fields, year: await getActiveYear(), createdBy: Number(req.session.userId), createdByName: myName(req),
        });
        res.status(201).json({ success: true, todo: await getTodo(id) });
    }));

    router.put("/api/todos/:id", requirePermission("todos.view"), csrfProtection, safely(async (req, res) => {
        const todo = await findTodo(req, res);
        if (!todo) return;
        if (!mayChange(req, res, todo)) {
            res.status(403).json({ success: false, error: "Only the person who added it, or someone who manages the list, can change it. You can add a note." });
            return;
        }
        const fields = await readFields(req, res, todo);
        if (!fields) return;
        await updateTodo(todo.id, fields);
        res.json({ success: true, todo: await getTodo(todo.id) });
    }));

    router.post("/api/todos/:id/done", requirePermission("todos.view"), csrfProtection, safely(async (req, res) => {
        const todo = await findTodo(req, res);
        if (!todo) return;
        await setTodoDone(todo.id, req.body?.done === true ? myName(req) : null);
        res.json({ success: true, todo: await getTodo(todo.id) });
    }));

    router.post("/api/todos/:id/notes", requirePermission("todos.view"), csrfProtection, safely(async (req, res) => {
        const note = text(req.body?.note);
        if (!note || note.length > TODO_LIMITS.note) {
            res.status(400).json({ success: false, error: note ? `Keep a note to ${TODO_LIMITS.note} characters.` : "Type a note first." });
            return;
        }
        const todo = await findTodo(req, res);
        if (!todo) return;
        await addTodoNote(todo.id, note, myName(req));
        res.json({ success: true, todo: await getTodo(todo.id) });
    }));

    router.post("/api/todos/:id/carry", requirePermission("todos.view"), csrfProtection, safely(async (req, res) => {
        const from = await findTodo(req, res);
        if (!from) return;
        const added = await carryTodo(from.id, await getActiveYear(), Number(req.session.userId), myName(req));
        if (!added) {
            res.status(409).json({ success: false, error: "That one was already brought into this year." });
            return;
        }
        res.status(201).json({ success: true });
    }));

    router.delete("/api/todos/:id", requirePermission("todos.view"), csrfProtection, safely(async (req, res) => {
        const todo = await findTodo(req, res);
        if (!todo) return;
        if (!mayChange(req, res, todo)) {
            res.status(403).json({ success: false, error: "Only the person who added it, or someone who manages the list, can delete it." });
            return;
        }
        await deleteTodo(todo.id);
        res.json({ success: true });
    }));

    return router;
}
