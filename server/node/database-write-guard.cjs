'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const COLLECTION_KEYS = ['botPresets', 'modules', 'personas', 'loreBook'];
const COLLECTION_DIRS = ['presets', 'modules', 'personas', 'lorebooks'];
const CONFIRMATION_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_CONFIRMATIONS = 32;

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function listNonHiddenEntries(dirPath) {
    try {
        return fs.readdirSync(dirPath, { withFileTypes: true })
            .filter(entry => !entry.name.startsWith('.'));
    } catch {
        return [];
    }
}

function hasMeaningfulSettingsFile(filePath) {
    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (!isPlainObject(parsed)) return false;
        return Object.keys(parsed).some(key => key !== 'schemaVersion');
    } catch {
        return false;
    }
}

/**
 * Summarizes an in-memory database object for destructive-change evaluation.
 * `charactersMissing: true` distinguishes a bare/broken payload (like `{}`)
 * from an explicit empty character array (`{ characters: [] }`).
 */
function summarizeDatabase(database) {
    if (!isPlainObject(database)) {
        return {
            validObject: false,
            charactersMissing: true,
            characterCount: 0,
            chatCount: 0,
            collections: { botPresets: 0, modules: 0, personas: 0, loreBook: 0 },
            totalCollections: 0,
            nonEmptyCollectionKinds: 0,
            hasSettings: false,
            hasExistingData: false,
        };
    }

    const hasCharactersArray = Array.isArray(database.characters);
    const characters = hasCharactersArray ? database.characters : [];
    let chatCount = 0;
    for (const character of characters) {
        if (Array.isArray(character?.chats)) chatCount += character.chats.length;
    }

    const collections = {};
    let totalCollections = 0;
    let nonEmptyCollectionKinds = 0;
    for (const key of COLLECTION_KEYS) {
        const count = Array.isArray(database[key]) ? database[key].length : 0;
        collections[key] = count;
        totalCollections += count;
        if (count > 0) nonEmptyCollectionKinds += 1;
    }

    const excluded = new Set(['characters', 'schemaVersion', ...COLLECTION_KEYS]);
    const hasSettings = Object.keys(database).some(key => !excluded.has(key));
    const hasExistingData = characters.length > 0 || totalCollections > 0 || hasSettings;

    return {
        validObject: true,
        charactersMissing: !hasCharactersArray,
        characterCount: characters.length,
        chatCount,
        collections,
        totalCollections,
        nonEmptyCollectionKinds,
        hasSettings,
        hasExistingData,
    };
}

/**
 * Builds the authoritative summary of what currently exists on disk.
 * Combines the canonical sidebar index, on-disk directories/settings, and
 * optionally a live cached database / compatibility blob presence.
 */
function summarizeExistingData({ dataRoot, sidebarIndex, cachedDatabase, hasCompatibilityBlob = false }) {
    const collections = { botPresets: 0, modules: 0, personas: 0, loreBook: 0 };
    let characterCount = 0;
    let chatCount = 0;

    if (isPlainObject(sidebarIndex)) {
        const chars = Array.isArray(sidebarIndex.characters) ? sidebarIndex.characters : [];
        characterCount = chars.length;
        for (const character of chars) {
            if (Array.isArray(character?.chats)) chatCount += character.chats.length;
        }
        if (isPlainObject(sidebarIndex.collections)) {
            for (const key of COLLECTION_KEYS) {
                const list = sidebarIndex.collections[key];
                if (Array.isArray(list)) collections[key] = list.length;
            }
        }
    }

    // If canonical projection has not been initialized yet (or sidebar lags
    // behind the in-memory cache), include the cached database counts as a floor.
    if (isPlainObject(cachedDatabase)) {
        const cached = summarizeDatabase(cachedDatabase);
        characterCount = Math.max(characterCount, cached.characterCount);
        chatCount = Math.max(chatCount, cached.chatCount);
        for (const key of COLLECTION_KEYS) {
            collections[key] = Math.max(collections[key], cached.collections[key]);
        }
    }

    // Also inspect canonical directories directly so an unindexed or partially
    // initialized data root is never mistaken for a fresh install.
    let hasOnDiskEntities = false;
    if (dataRoot) {
        const charDirs = listNonHiddenEntries(path.join(dataRoot, 'characters')).filter(e => e.isDirectory());
        if (charDirs.length > characterCount) characterCount = charDirs.length;
        if (charDirs.length > 0) hasOnDiskEntities = true;

        for (let i = 0; i < COLLECTION_KEYS.length; i += 1) {
            const files = listNonHiddenEntries(path.join(dataRoot, COLLECTION_DIRS[i]))
                .filter(e => e.isFile() && e.name.endsWith('.json'));
            if (files.length > collections[COLLECTION_KEYS[i]]) {
                collections[COLLECTION_KEYS[i]] = files.length;
            }
            if (files.length > 0) hasOnDiskEntities = true;
        }

        if (hasMeaningfulSettingsFile(path.join(dataRoot, 'settings', 'app.json'))
            || hasMeaningfulSettingsFile(path.join(dataRoot, 'secrets', 'credentials.json'))
            || hasMeaningfulSettingsFile(path.join(dataRoot, 'settings', 'plugin-storage.json'))) {
            hasOnDiskEntities = true;
        }
    }

    let totalCollections = 0;
    let nonEmptyCollectionKinds = 0;
    for (const key of COLLECTION_KEYS) {
        totalCollections += collections[key];
        if (collections[key] > 0) nonEmptyCollectionKinds += 1;
    }

    const hasExistingData = characterCount > 0
        || totalCollections > 0
        || hasOnDiskEntities
        || hasCompatibilityBlob === true;

    return {
        characterCount,
        chatCount,
        collections,
        totalCollections,
        nonEmptyCollectionKinds,
        hasExistingData,
    };
}

function buildChangeDigest(before, after, reasons) {
    return crypto.createHash('sha256').update(JSON.stringify({
        before: {
            characterCount: before.characterCount,
            chatCount: before.chatCount,
            collections: before.collections,
        },
        after: {
            characterCount: after.characterCount,
            chatCount: after.chatCount,
            collections: after.collections,
        },
        reasons,
    })).digest('hex');
}

/**
 * Evaluates whether writing `incomingDb` over `existing` should be allowed,
 * blocked unconditionally, or gated behind explicit user confirmation.
 */
function evaluateDatabaseWrite({ existing, incomingDb, createOnly = false }) {
    if (createOnly && existing.hasExistingData) {
        return {
            allowed: false,
            code: 'DATABASE_ALREADY_EXISTS',
            requiresConfirmation: false,
            reasons: ['create_only_existing_database'],
            error: 'Refused to initialize a new database over existing saved data',
        };
    }

    const incoming = summarizeDatabase(incomingDb);
    if (existing.hasExistingData && (!incoming.validObject || incoming.charactersMissing)) {
        return {
            allowed: false,
            code: 'EMPTY_DATABASE_REJECTED',
            requiresConfirmation: false,
            reasons: ['missing_characters_array'],
            error: 'Refused to overwrite existing saved data with an incomplete or empty database object',
            before: {
                characterCount: existing.characterCount,
                chatCount: existing.chatCount,
                collections: existing.collections,
            },
            after: {
                characterCount: incoming.characterCount,
                chatCount: incoming.chatCount,
                collections: incoming.collections,
            },
        };
    }

    if (!existing.hasExistingData) {
        return { allowed: true };
    }

    const reasons = [];
    const removedCharacters = Math.max(0, existing.characterCount - incoming.characterCount);
    const removedChats = Math.max(0, existing.chatCount - incoming.chatCount);
    const collectionsDropped = Math.max(0, existing.totalCollections - incoming.totalCollections);

    // 1. All characters wiped (2+ chars -> 0, or 1+ char -> 0 together with collections dropping)
    if (existing.characterCount >= 2 && incoming.characterCount === 0) {
        reasons.push('all_characters_removed');
    } else if (existing.characterCount >= 1 && incoming.characterCount === 0 && collectionsDropped > 0) {
        reasons.push('all_characters_and_collections_removed');
    }

    // 2. Large share of characters removed at once (3+ existing chars and >= half removed)
    if (existing.characterCount >= 3
        && removedCharacters >= Math.max(2, Math.ceil(existing.characterCount / 2))
        && !reasons.includes('all_characters_removed')) {
        reasons.push('bulk_characters_removed');
    }

    // 3. Large share of chats removed at once (5+ existing chats and >= half removed)
    if (existing.chatCount >= 5
        && removedChats >= Math.max(5, Math.ceil(existing.chatCount / 2))) {
        reasons.push('bulk_chats_removed');
    }

    // 4. Multiple collection types completely wiped in one write (global reset signature)
    if (existing.nonEmptyCollectionKinds >= 2
        && existing.totalCollections >= 3
        && incoming.totalCollections === 0) {
        reasons.push('all_collections_removed');
    }

    if (reasons.length === 0) {
        return { allowed: true };
    }

    const before = {
        characterCount: existing.characterCount,
        chatCount: existing.chatCount,
        collections: existing.collections,
    };
    const after = {
        characterCount: incoming.characterCount,
        chatCount: incoming.chatCount,
        collections: incoming.collections,
    };

    return {
        allowed: false,
        code: 'DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED',
        requiresConfirmation: true,
        reasons,
        digest: buildChangeDigest(before, after, reasons),
        before,
        after,
        error: 'This save would remove a large portion of existing saved data and requires confirmation',
    };
}

/**
 * Issues and verifies single-use confirmation tokens scoped to a specific
 * destructive change digest so an old confirmation cannot silently authorize
 * a different destructive write later.
 */
function createDestructiveWriteConfirmations({ now = Date.now, ttlMs = CONFIRMATION_TTL_MS } = {}) {
    const pending = new Map();

    function prune() {
        const cutoff = now();
        for (const [token, entry] of pending.entries()) {
            if (entry.expiresAt <= cutoff) pending.delete(token);
        }
        while (pending.size >= MAX_PENDING_CONFIRMATIONS) {
            const oldest = pending.keys().next().value;
            if (!oldest) break;
            pending.delete(oldest);
        }
    }

    function issue(digest) {
        prune();
        const token = crypto.randomBytes(24).toString('hex');
        pending.set(token, { digest, expiresAt: now() + ttlMs });
        return token;
    }

    function consume(token, digest) {
        if (typeof token !== 'string' || !token) return false;
        const entry = pending.get(token);
        if (!entry) return false;
        if (entry.expiresAt <= now()) {
            pending.delete(token);
            return false;
        }
        if (entry.digest !== digest) return false;
        pending.delete(token);
        return true;
    }

    return { issue, consume };
}

module.exports = {
    COLLECTION_KEYS,
    summarizeDatabase,
    summarizeExistingData,
    evaluateDatabaseWrite,
    createDestructiveWriteConfirmations,
};
