/**
 * @file lib/aiClient.js
 * @description The connection to Azure OpenAI, once, for everything that uses
 * it (3.33.0): note analysis, inbound texts, schedule analysis and the
 * dashboard's "What would you like to do?". The model is the deployment named
 * in AZURE_OPENAI_DEPLOYMENT.
 *
 * Works with two kinds of model. gpt-4o takes max_tokens and temperature; the
 * reasoning models after it (gpt-5 and later) refuse both. A deployment can be
 * upgraded from one to the other under the same name, so the name isn't
 * trusted: the first refusal switches to the other form, and stays there
 * until a restart.
 */

import { AzureOpenAI } from "openai";
import { getConfig } from "../src/config/azureConfig.js";

/** REST API versions: gpt-4o's, and one that knows reasoning models. */
const API_VERSION = "2024-08-01-preview";
const REASONING_API_VERSION = "2025-03-01-preview";

/** Added to the answer's limit for a reasoning model, whose thinking counts too. */
const THINKING_TOKENS = 4000;

/** @type {Map<string, AzureOpenAI>} By API version. */
const clients = new Map();

/** Whether the deployment turned out to be a reasoning model. */
let reasoning = false;

/**
 * A client for one API version, and the deployment to ask.
 *
 * @param {string} apiVersion
 * @returns {Promise<{ client: AzureOpenAI, deployment: string }>}
 * @throws {Error} When AZURE_OPENAI_ENDPOINT or AZURE_OPENAI_KEY isn't set.
 */
async function getClient(apiVersion) {
    const config = await getConfig();
    if (!config.AZURE_OPENAI_ENDPOINT || !config.AZURE_OPENAI_KEY) {
        throw new Error("Azure OpenAI is not configured. Set AZURE_OPENAI_ENDPOINT and AZURE_OPENAI_KEY.");
    }
    const deployment = config.AZURE_OPENAI_DEPLOYMENT || "gpt-4o";
    if (!clients.has(apiVersion)) {
        clients.set(apiVersion, new AzureOpenAI({
            endpoint: config.AZURE_OPENAI_ENDPOINT,
            apiKey: config.AZURE_OPENAI_KEY,
            apiVersion,
            deployment,
        }));
    }
    return { client: clients.get(apiVersion), deployment };
}

/**
 * A request as a reasoning model takes it.
 *
 * @param {{ max_tokens: number, temperature?: number }} request
 * @returns {object}
 */
export function forReasoning({ max_tokens: maxTokens, temperature: _unused, ...rest }) {
    return { ...rest, max_completion_tokens: maxTokens + THINKING_TOKENS, reasoning_effort: "low" };
}

/**
 * Whether a refusal means the deployment is a reasoning model.
 *
 * @param {any} err
 * @returns {boolean}
 */
export function wantsReasoningForm(err) {
    return err?.status === 400 && /max_tokens|max_completion_tokens|temperature/.test(`${err.param || ""} ${err.message || ""}`);
}

/**
 * Ask AI.
 *
 * @param {{ messages: object[], max_tokens: number, temperature?: number, response_format?: object }} request
 *   As gpt-4o takes it, without the model.
 * @param {{ timeout?: number, maxRetries?: number }} [options]
 * @returns {Promise<import("openai").OpenAI.Chat.ChatCompletion>}
 */
export async function askAi(request, options = {}) {
    if (!reasoning) {
        const { client, deployment } = await getClient(API_VERSION);
        try {
            return await client.chat.completions.create({ model: deployment, ...request }, options);
        } catch (err) {
            if (!wantsReasoningForm(err)) throw err;
            console.log(`[aiClient] ${deployment} is a reasoning model; using its form of request from now on.`);
            reasoning = true;
        }
    }
    const { client, deployment } = await getClient(REASONING_API_VERSION);
    return client.chat.completions.create({ model: deployment, ...forReasoning(request) }, options);
}
