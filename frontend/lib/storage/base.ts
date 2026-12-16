// ------------------------------------------------------------
// storage/base.ts  (UPDATED WITH ALL REQUESTED LOGS)
// ------------------------------------------------------------
// LOW-LEVEL STORAGE BACKEND
// Added ONLY the surgical logs requested.
// No logic changed. No existing logs removed.
// ------------------------------------------------------------
import { Capacitor } from "@capacitor/core";
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection, } from "@capacitor-community/sqlite";
import localforage from "localforage";
import { Preferences } from "@capacitor/preferences";
import { reportFailure } from "@/lib/observability/failureReports";
// ------------------------------------------------------------
// Platform Detection
// ------------------------------------------------------------
const isNative = Capacitor.isNativePlatform();
const webStore = localforage.createInstance({ name: "stackin-cache" });
const sqlite = new SQLiteConnection(CapacitorSQLite);
let db: SQLiteDBConnection | null = null;
let dbInitPromise: Promise<SQLiteDBConnection> | null = null;
let dbReady = false;
let encryptionReadyPromise: Promise<void> | null = null;
// ------------------------------------------------------------
// Logging Helper
// ------------------------------------------------------------
function trace(msg: string, ...rest: any[]) {
    ;
}
// Failure notes (lib/observability/failureReports.ts): only the key's area
// ("expenses", "offline-queue", ...), never the ids after it.
function reportStorageFailure(step: string, key: string | null, err: unknown) {
    const area = key ? (key.split(":")[0] || "unknown").slice(0, 40) : "all";
    reportFailure({
        kind: "local_storage",
        step,
        where: `${isNative ? "sqlite" : "web"}:${area}`,
        error: err,
    });
}
// ------------------------------------------------------------
// Encryption Key
// ------------------------------------------------------------
// The cache is a SQLCipher database. Its passphrase lives only in the iPhone
// Keychain (the SQLite plugin's setEncryptionSecret), which is readable only
// while the phone is unlocked and isn't in unencrypted backups. Older builds
// also kept a plain copy in Preferences ("db_key"), which sits in the app's
// settings file next to the database, so a backup held both. That copy is no
// longer written, and it's removed once the Keychain is known to hold the key.
const LEGACY_KEY = "db_key";

function newEncryptionKey(): string {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function removeLegacyKeyCopy(): Promise<void> {
    try {
        await Preferences.remove({ key: LEGACY_KEY });
    }
    catch (err) {
        reportStorageFailure("remove_legacy_key", null, err);
    }
}

async function ensureEncryptionSecret(): Promise<void> {
    if (encryptionReadyPromise) {
        return encryptionReadyPromise;
    }
    encryptionReadyPromise = (async () => {
        try {
            const secretState = await sqlite.isSecretStored();
            if (secretState.result) {
                trace("Encryption secret already stored");
                await removeLegacyKeyCopy();
                return;
            }
        }
        catch (err) {
            trace("Unable to check encryption secret state, proceeding to set it");
        }
        // Not in the Keychain yet: reuse an older build's key if there is
        // one (its database was made with it), else make a new one.
        const { value: legacyKey } = await Preferences.get({ key: LEGACY_KEY });
        const key = legacyKey || newEncryptionKey();
        try {
            await sqlite.setEncryptionSecret(key);
            trace("Encryption secret initialized");
        }
        catch (err: any) {
            const message = err?.message ?? String(err ?? "");
            if (!(message.toLowerCase().includes("already") ||
                message.toLowerCase().includes("passphrase"))) {
                throw err;
            }
            trace("Encryption secret already configured");
        }
        // Drop the old copy only once the Keychain is confirmed to hold the
        // key; if storing it failed, the copy is the only way to open the cache.
        try {
            if ((await sqlite.isSecretStored()).result) {
                await removeLegacyKeyCopy();
            }
        }
        catch {
            // Keep the copy and try again on the next launch.
        }
    })().finally(() => {
        encryptionReadyPromise = null;
    });
    return encryptionReadyPromise;
}
// ------------------------------------------------------------
// SQLite Connection
// ------------------------------------------------------------
async function isDbOpen(conn: SQLiteDBConnection | null): Promise<boolean> {
    if (!conn)
        return false;
    try {
        if (typeof (conn as any).isDBOpen === "function") {
            const status = await (conn as any).isDBOpen();
            if (typeof status === "boolean")
                return status;
            if (status && typeof status === "object" && "result" in status) {
                return Boolean((status as {
                    result?: unknown;
                }).result);
            }
            return false;
        }
        await conn.query("SELECT 1");
        return true;
    }
    catch {
        return false;
    }
}
async function openConnection(): Promise<SQLiteDBConnection> {
    trace("Opening SQLite connection...");
    await ensureEncryptionSecret();
    let conn: SQLiteDBConnection;
    try {
        conn = await sqlite.createConnection("stackin_cache", true, "secret", 1, false);
    }
    catch (err: any) {
        const message = err?.message ?? err?.errorMessage ?? String(err ?? "");
        if (!message.includes("already exists")) {
            throw err;
        }
        trace("Reusing existing SQLite connection");
        conn = await sqlite.retrieveConnection("stackin_cache", false);
    }
    if (!(await isDbOpen(conn))) {
        trace("SQLite connection closed, opening now");
        await conn.open();
    }
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS kv (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);
    trace("SQLite connection ready");
    return conn;
}
async function ensureDb(): Promise<SQLiteDBConnection> {
    if (!isNative) {
        throw new Error("ensureDb() should not be called on web");
    }
    if (dbReady && db) return db;
    if (!dbInitPromise) {
        dbInitPromise = openConnection()
            .then((conn) => {
            db = conn;
            dbReady = true;
            return conn;
        })
            .finally(() => {
            dbInitPromise = null;
        });
    }
    return dbInitPromise;
}
// ------------------------------------------------------------
// Compression Helpers
// ------------------------------------------------------------
async function compress(s: string): Promise<string> {
    try {
        const mod = await import("lz-string");
        return mod.compressToUTF16(s);
    }
    catch {
        trace("Compression unavailable, storing raw");
        return s;
    }
}
async function decompress(s: string): Promise<string> {
    try {
        const mod = await import("lz-string");
        const out = mod.decompressFromUTF16(s);
        return typeof out === "string" ? out : s;
    }
    catch {
        trace("Decompression unavailable, using raw");
        return s;
    }
}
// ------------------------------------------------------------
// readRaw / writeRaw / removeRaw / listKeysRaw (UPDATED)
// ------------------------------------------------------------
export async function readRaw(key: string): Promise<string | null> {
    trace("readRaw:", key, "platform:", isNative ? "sqlite" : "indexeddb");
    try {
        if (isNative) {
            const conn = await ensureDb();
            const res = await conn.query("SELECT value FROM kv WHERE key = ?", [key]);
            const raw = res.values?.[0]?.value ?? null;
            const out = raw ? await decompress(raw) : null;
            // ------------------------------------------------------------
            // ADDED LOG: RESULT
            // ------------------------------------------------------------
            trace("readRaw:RESULT", key, out ? `(${out.length} chars)` : null);
            return out;
        }
        const raw = (await webStore.getItem<string>(key)) ?? null;
        const out = raw ? await decompress(raw) : null;
        // ------------------------------------------------------------
        // ADDED LOG: RESULT
        // ------------------------------------------------------------
        trace("readRaw:RESULT", key, out ? `(${out.length} chars)` : null);
        return out;
    }
    catch (err) {
        reportStorageFailure("read", key, err);
        return null;
    }
}
export async function writeRaw(key: string, value: string): Promise<void> {
    trace("writeRaw:", key);
    try {
        const encoded = await compress(value);
        // ------------------------------------------------------------
        // ADDED LOG: COMPRESSED SIZE
        // ------------------------------------------------------------
        trace("writeRaw:COMPRESSED", key, `(${encoded.length} chars)`);
        if (isNative) {
            const conn = await ensureDb();
            await conn.run("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)", [
                key,
                encoded,
            ]);
        }
        else {
            await webStore.setItem(key, encoded);
        }
    }
    catch (err) {
        trace("writeRaw:FAILED", key, err instanceof Error ? err.message : String(err));
        reportStorageFailure("write", key, err);
        throw err;
    }
}
export async function removeRaw(key: string): Promise<void> {
    trace("removeRaw:", key);
    try {
        if (isNative) {
            const conn = await ensureDb();
            await conn.run("DELETE FROM kv WHERE key = ?", [key]);
        }
        else {
            await webStore.removeItem(key);
        }
        // ------------------------------------------------------------
        // ADDED LOG: SUCCESS CONFIRMATION
        // ------------------------------------------------------------
        trace("removeRaw:SUCCESS", key);
    }
    catch (err) {
        reportStorageFailure("remove", key, err);
    }
}
export async function listKeysRaw(): Promise<string[]> {
    trace("listKeysRaw()");
    try {
        if (isNative) {
            const conn = await ensureDb();
            const res = await conn.query("SELECT key FROM kv");
            const keys = res.values?.map((r: any) => r.key) ?? [];
            // ------------------------------------------------------------
            // ADDED LOG: FULL KEYSPACE
            // ------------------------------------------------------------
            trace("listKeysRaw:RESULT", keys);
            return keys;
        }
        const keys: string[] = [];
        await webStore.iterate((_, key) => keys.push(key));
        // ------------------------------------------------------------
        // ADDED LOG: FULL KEYSPACE
        // ------------------------------------------------------------
        trace("listKeysRaw:RESULT", keys);
        return keys;
    }
    catch (err) {
        reportStorageFailure("list_keys", null, err);
        return [];
    }
}
