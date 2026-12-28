'use strict';

const { isDeepStrictEqual } = require('node:util');
const { normalizeJSON } = require('./utils.cjs');
const { stripHistoricalCheckpoints } = require('./user-data-repository.cjs');

function normalizeCandidateForComparison(database) {
    const normalized = normalizeJSON(database);
    if (!normalized || typeof normalized !== 'object' || !Array.isArray(normalized.characters)) {
        return normalized;
    }
    for (const character of normalized.characters) {
        if (!character || !Array.isArray(character.chats)) continue;
        for (const chat of character.chats) {
            if (!chat || !Array.isArray(chat.message)) continue;
            chat.message = stripHistoricalCheckpoints(chat.message);
        }
    }
    return normalized;
}

function typeLabel(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return `array(${value.length})`;
    return typeof value;
}

/**
 * Returns the first structural path where `projected` and `candidate` diverge,
 * strictly without logging user content or secrets.
 */
function findFirstDiffPath(projected, candidate, currentPath = '$', depth = 0) {
    if (Object.is(projected, candidate)) return null;
    if (depth > 24) return `${currentPath} (depth-limit)`;
    if (projected === null || candidate === null || typeof projected !== 'object' || typeof candidate !== 'object') {
        return `${currentPath} (${typeLabel(projected)}!=${typeLabel(candidate)})`;
    }
    const leftArr = Array.isArray(projected);
    const rightArr = Array.isArray(candidate);
    if (leftArr !== rightArr) {
        return `${currentPath} (${typeLabel(projected)}!=${typeLabel(candidate)})`;
    }
    if (leftArr) {
        if (projected.length !== candidate.length) {
            return `${currentPath}.length (${projected.length}!=${candidate.length})`;
        }
        for (let i = 0; i < projected.length; i += 1) {
            const diff = findFirstDiffPath(projected[i], candidate[i], `${currentPath}[${i}]`, depth + 1);
            if (diff) return diff;
        }
        return null;
    }
    const keys = new Set([...Object.keys(projected), ...Object.keys(candidate)]);
    for (const key of keys) {
        const nextPath = currentPath === '$' ? key : `${currentPath}.${key}`;
        const hasLeft = Object.prototype.hasOwnProperty.call(projected, key);
        const hasRight = Object.prototype.hasOwnProperty.call(candidate, key);
        if (!hasLeft) return `${nextPath} (missing!=${typeLabel(candidate[key])})`;
        if (!hasRight) return `${nextPath} (${typeLabel(projected[key])}!==missing)`;
        const diff = findFirstDiffPath(projected[key], candidate[key], nextPath, depth + 1);
        if (diff) return diff;
    }
    return null;
}

function defaultScheduleTask(task) {
    const handle = setImmediate(() => { void task(); });
    handle.unref?.();
}

function createProjectionShadow(options = {}) {
    const repository = options.repository;
    const observation = options.observation;
    const scheduleTask = options.scheduleTask || defaultScheduleTask;
    const isPersisting = options.isPersisting || (() => false);
    const now = options.now || (() => performance.now());
    let pending = null;
    let scheduled = false;
    let idleTimer = null;
    let lastMatchAt = -Infinity;

    function record(row) {
        try { observation?.record(row); } catch {}
    }
    function compared(match) {
        lastMatchAt = match ? now() : -Infinity;
        try { options.onComparison?.(match); } catch {}
    }

    async function run() {
        scheduled = false;
        const candidate = pending;
        pending = null;
        if (!candidate) return;
        if (isPersisting()) {
            record({
                kind: 'projection-shadow',
                trigger: candidate.trigger,
                outcome: 'skipped',
                errorStage: 'persist-active',
                plannedFiles: candidate.plannedFiles,
            });
            return;
        }

        const startedAt = now();
        if (candidate.allowSampling && ['chat-debounce', 'patch-debounce', 'canonical-flush'].includes(candidate.trigger)
            && options.canSkip?.() === true && startedAt - lastMatchAt < (options.minIntervalMs || 0)) {
            record({ kind: 'projection-shadow', trigger: candidate.trigger, outcome: 'skipped',
                errorStage: 'sample-interval', plannedFiles: candidate.plannedFiles });
            return;
        }
        try {
            const projected = repository.exportLegacyDatabase();
            const normalizedCandidate = normalizeCandidateForComparison(candidate.database);
            const semanticMatch = isDeepStrictEqual(projected, normalizedCandidate);
            const mismatchPath = semanticMatch ? undefined : (findFirstDiffPath(projected, normalizedCandidate) || 'unknown');
            compared(semanticMatch);
            record({
                kind: 'projection-shadow',
                trigger: candidate.trigger,
                outcome: semanticMatch ? 'success' : 'mismatch',
                errorStage: semanticMatch ? undefined : 'semantic-compare',
                ...(mismatchPath ? { mismatchPath } : {}),
                durationMs: Math.max(0, Math.round((now() - startedAt) * 1000) / 1000),
                plannedFiles: candidate.plannedFiles,
                semanticMatch,
            });
        } catch (error) {
            compared(false);
            record({
                kind: 'projection-shadow',
                trigger: candidate.trigger,
                outcome: 'failure',
                errorStage: 'projection-read',
                errorName: String(error?.name || 'Error'),
                durationMs: Math.max(0, Math.round((now() - startedAt) * 1000) / 1000),
                plannedFiles: candidate.plannedFiles,
            });
        }
    }

    function schedule(candidate) {
        try {
            pending = {
                database: candidate.database,
                allowSampling: candidate.allowSampling !== false,
                trigger: String(candidate.trigger || 'unspecified'),
                plannedFiles: Number.isFinite(candidate.plannedFiles) && candidate.plannedFiles >= 0
                    ? candidate.plannedFiles
                    : 0,
            };
            if (options.idleMs > 0) {
                // The comparison blocks the event loop; run it only once saves
                // have been quiet for idleMs so it never delays a user action.
                if (idleTimer) clearTimeout(idleTimer);
                idleTimer = setTimeout(() => { idleTimer = null; void run(); }, options.idleMs);
                idleTimer.unref?.();
            } else if (!scheduled) {
                scheduled = true;
                scheduleTask(run);
            }
            return true;
        } catch (error) {
            pending = null;
            scheduled = false;
            record({
                kind: 'projection-shadow',
                trigger: String(candidate?.trigger || 'unspecified'),
                outcome: 'failure',
                errorStage: 'schedule',
                errorName: String(error?.name || 'Error'),
            });
            return false;
        }
    }

    return { schedule };
}

module.exports = { createProjectionShadow };
