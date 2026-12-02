// lib/pg-store.js - Scalable PostgreSQL Storage Engine (Handles 3,500+ RF/RL Boundaries)
// Auto-initializes schema & auto-migrates from legacy JStash bin on first run.

let pgModule = null;
try {
    pgModule = require('pg');
} catch (e) {
    pgModule = null;
}

const PG_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.STORAGE_URL || process.env.STORAGE_DATABASE_URL || process.env.STORAGE_POSTGRES_URL || '';

let pool = null;
let schemaInitialized = false;

function isConfigured() {
    return Boolean(PG_URL && pgModule && pgModule.Pool);
}

function getPool() {
    if (!isConfigured()) return null;
    if (!pool) {
        pool = new pgModule.Pool({
            connectionString: PG_URL,
            ssl: (PG_URL.includes('localhost') || PG_URL.includes('127.0.0.1')) ? false : { rejectUnauthorized: false },
            max: 5,
            idleTimeoutMillis: 20000,
            connectionTimeoutMillis: 10000
        });
    }
    return pool;
}

function makePolyKey(p) {
    return `${(p && p.division ? p.division : '').toString().toLowerCase().trim()}:::${(p && p.name ? p.name : '').toString().toLowerCase().trim()}`;
}

function normalizeDivExact(div) {
    return (div || '').toString().toLowerCase().trim();
}

function isValidPolygon(p) {
    if (!p || !p.id) return false;
    if (typeof p.name !== 'string' || !p.name.trim()) return false;
    if (typeof p.division !== 'string' || !p.division.trim()) return false;
    if (!Array.isArray(p.coordinates) || p.coordinates.length < 3) return false;
    if (p.name.trim() === 'Papanasam_RF' && p.coordinates.length < 10) return false;
    return true;
}

function getPolyTimestamp(p) {
    if (!p) return 0;
    const upd = p.updated_at ? new Date(p.updated_at).getTime() : 0;
    const cre = p.created_at ? new Date(p.created_at).getTime() : 0;
    const u = Number.isFinite(upd) ? upd : 0;
    const c = Number.isFinite(cre) ? cre : 0;
    return Math.max(u, c);
}

function sanitizePolygonForStorage(p) {
    const clean = { ...p };
    if (Array.isArray(clean.coordinates)) {
        clean.coordinates = clean.coordinates.map(c => [
            Number(Number(c[0]).toFixed(6)),
            Number(Number(c[1]).toFixed(6))
        ]);
    }
    // Preserve originalCoordinates only if Stage 1 / Stage 2 has modified or completed it
    const hasStageHistory = (clean.stage1_status === 'COMPLETED') || Boolean(clean.stage1Coordinates) || Boolean(clean.stage2Coordinates);
    if (!hasStageHistory) {
        delete clean.originalCoordinates;
    } else if (Array.isArray(clean.originalCoordinates)) {
        clean.originalCoordinates = clean.originalCoordinates.map(c => [
            Number(Number(c[0]).toFixed(6)),
            Number(Number(c[1]).toFixed(6))
        ]);
    }
    delete clean._unsynced;
    delete clean._explicitUpload;
    return clean;
}

async function ensureSchema(client) {
    if (schemaInitialized) return;
    await client.query(`
        CREATE TABLE IF NOT EXISTS rfrl_polygons (
            poly_key TEXT PRIMARY KEY,
            id TEXT NOT NULL,
            name TEXT NOT NULL,
            division TEXT NOT NULL,
            division_norm TEXT NOT NULL,
            range_name TEXT DEFAULT '',
            updated_at_ms BIGINT DEFAULT 0,
            data JSONB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_rfrl_polygons_div ON rfrl_polygons (division_norm);
        CREATE INDEX IF NOT EXISTS idx_rfrl_polygons_id ON rfrl_polygons (id);
        CREATE TABLE IF NOT EXISTS rfrl_pending_surveys (
            id TEXT PRIMARY KEY,
            data JSONB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS rfrl_users (
            username TEXT PRIMARY KEY,
            data JSONB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS rfrl_sessions (
            session_key TEXT PRIMARY KEY,
            data JSONB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS rfrl_meta (
            meta_key TEXT PRIMARY KEY,
            data JSONB NOT NULL
        );
    `);
    schemaInitialized = true;
}

async function getMeta(client) {
    const res = await client.query('SELECT data FROM rfrl_meta WHERE meta_key = $1', ['global']);
    if (res.rows.length > 0 && res.rows[0].data) {
        const d = res.rows[0].data;
        return {
            deleted_survey_ids: Array.isArray(d.deleted_survey_ids) ? d.deleted_survey_ids : [],
            deleted_polygon_ids: Array.isArray(d.deleted_polygon_ids) ? d.deleted_polygon_ids : [],
            deleted_polygon_keys: (d.deleted_polygon_keys && typeof d.deleted_polygon_keys === 'object') ? d.deleted_polygon_keys : {},
            last_purged_at: typeof d.last_purged_at === 'number' ? d.last_purged_at : 0,
            deleted_user_ids: Array.isArray(d.deleted_user_ids) ? d.deleted_user_ids : [],
            migrated_from_jstash: Boolean(d.migrated_from_jstash),
            last_synced: d.last_synced || new Date().toISOString()
        };
    }
    return {
        deleted_survey_ids: [],
        deleted_polygon_ids: [],
        deleted_polygon_keys: {},
        last_purged_at: 0,
        deleted_user_ids: [],
        migrated_from_jstash: false,
        last_synced: new Date().toISOString()
    };
}

async function saveMeta(client, meta) {
    meta.last_synced = new Date().toISOString();
    await client.query(
        `INSERT INTO rfrl_meta (meta_key, data) VALUES ($1, $2::jsonb)
         ON CONFLICT (meta_key) DO UPDATE SET data = EXCLUDED.data`,
        ['global', JSON.stringify(meta)]
    );
}

async function ensureMigrated(client, fetchLegacyStoreFn, defaultUsers) {
    const meta = await getMeta(client);
    if (meta.migrated_from_jstash) return meta;

    // Seed default users first
    for (const u of (defaultUsers || [])) {
        if (u && u.username) {
            await client.query(
                `INSERT INTO rfrl_users (username, data) VALUES ($1, $2::jsonb) ON CONFLICT (username) DO NOTHING`,
                [u.username.toLowerCase(), JSON.stringify(u)]
            );
        }
    }

    if (typeof fetchLegacyStoreFn === 'function') {
        try {
            const legacy = await fetchLegacyStoreFn();
            if (legacy) {
                for (const u of (legacy.users || [])) {
                    if (u && u.username) {
                        await client.query(
                            `INSERT INTO rfrl_users (username, data) VALUES ($1, $2::jsonb)
                             ON CONFLICT (username) DO UPDATE SET data = EXCLUDED.data`,
                            [u.username.toLowerCase(), JSON.stringify(u)]
                        );
                    }
                }
                for (const p of (legacy.polygons || [])) {
                    if (isValidPolygon(p)) {
                        const clean = sanitizePolygonForStorage(p);
                        const pk = makePolyKey(clean);
                        await client.query(
                            `INSERT INTO rfrl_polygons (poly_key, id, name, division, division_norm, range_name, updated_at_ms, data)
                             VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
                             ON CONFLICT (poly_key) DO UPDATE SET data = EXCLUDED.data, updated_at_ms = EXCLUDED.updated_at_ms`,
                            [pk, clean.id, clean.name, clean.division, normalizeDivExact(clean.division), clean.range || '', getPolyTimestamp(clean), JSON.stringify(clean)]
                        );
                    }
                }
                for (const s of (legacy.pending_surveys || [])) {
                    if (s && s.id) {
                        await client.query(
                            `INSERT INTO rfrl_pending_surveys (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO NOTHING`,
                            [s.id, JSON.stringify(s)]
                        );
                    }
                }
                meta.deleted_polygon_ids = Array.isArray(legacy.deleted_polygon_ids) ? legacy.deleted_polygon_ids : [];
                meta.deleted_polygon_keys = legacy.deleted_polygon_keys || {};
                meta.deleted_survey_ids = Array.isArray(legacy.deleted_survey_ids) ? legacy.deleted_survey_ids : [];
                meta.deleted_user_ids = Array.isArray(legacy.deleted_user_ids) ? legacy.deleted_user_ids : [];
                meta.last_purged_at = typeof legacy.last_purged_at === 'number' ? legacy.last_purged_at : 0;
            }
        } catch (err) {
            console.warn('Legacy JStash auto-migration warning:', err.message);
        }
    }

    meta.migrated_from_jstash = true;
    await saveMeta(client, meta);
    return meta;
}

async function handleGet(query, fetchLegacyStoreFn, defaultUsers) {
    const client = await getPool().connect();
    try {
        await ensureSchema(client);
        const meta = await ensureMigrated(client, fetchLegacyStoreFn, defaultUsers);

        const divisionParam = (query && query.division) ? String(query.division).trim() : '';
        const limitRaw = query && query.limit !== undefined ? Number(query.limit) : 100;
        const offsetRaw = query && query.offset !== undefined ? Number(query.offset) : 0;
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 250) : 100;
        const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

        let totalPolygons = 0;
        let polyRows = [];

        if (divisionParam && divisionParam.toUpperCase() !== 'ALL') {
            const divNorm = normalizeDivExact(divisionParam);
            const divShort = divNorm.replace(/\s*division\s*$/i, '').trim();
            const countRes = await client.query(
                `SELECT COUNT(*)::int AS cnt FROM rfrl_polygons
                 WHERE division_norm = $1 OR regexp_replace(division_norm, '\\s*division\\s*$', '', 'i') = $2`,
                [divNorm, divShort]
            );
            totalPolygons = countRes.rows[0].cnt;

            const pRes = await client.query(
                `SELECT data FROM rfrl_polygons
                 WHERE division_norm = $1 OR regexp_replace(division_norm, '\\s*division\\s*$', '', 'i') = $2
                 ORDER BY poly_key LIMIT $3 OFFSET $4`,
                [divNorm, divShort, limit, offset]
            );
            polyRows = pRes.rows.map(r => r.data);
        } else {
            const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM rfrl_polygons');
            totalPolygons = countRes.rows[0].cnt;

            const pRes = await client.query(
                'SELECT data FROM rfrl_polygons ORDER BY poly_key LIMIT $1 OFFSET $2',
                [limit, offset]
            );
            polyRows = pRes.rows.map(r => r.data);
        }

        const includeExtras = (offset === 0);
        let users = [];
        let pendingSurveys = [];
        if (includeExtras) {
            const [uRes, sRes] = await Promise.all([
                client.query('SELECT data FROM rfrl_users'),
                client.query('SELECT data FROM rfrl_pending_surveys')
            ]);
            users = uRes.rows.map(r => r.data);
            pendingSurveys = sRes.rows.map(r => r.data);
        }

        const hasMore = (offset + polyRows.length) < totalPolygons;

        return {
            success: true,
            storageEngine: 'postgres',
            totalPolygons,
            offset,
            limit,
            hasMore,
            nextOffset: hasMore ? offset + polyRows.length : null,
            data: {
                users,
                polygons: polyRows,
                pending_surveys: pendingSurveys,
                deleted_survey_ids: meta.deleted_survey_ids,
                deleted_polygon_ids: meta.deleted_polygon_ids,
                deleted_polygon_keys: meta.deleted_polygon_keys,
                deleted_user_ids: meta.deleted_user_ids,
                last_purged_at: meta.last_purged_at,
                last_synced: meta.last_synced
            },
            timestamp: new Date().toISOString()
        };
    } finally {
        client.release();
    }
}

async function handleSessionAction(action, body, fetchLegacyStoreFn, defaultUsers) {
    const client = await getPool().connect();
    try {
        await ensureSchema(client);
        await ensureMigrated(client, fetchLegacyStoreFn, defaultUsers);
        const now = Date.now();
        const SESSION_TIMEOUT_MS = 60000;
        const { sessionKey, deviceId, deviceType, force } = body;

        if (action === 'acquire_session') {
            if (!sessionKey || !deviceId) {
                return { status: 400, body: { success: false, error: 'Missing sessionKey or deviceId' } };
            }
            const isForce = (force === true || force === 'true' || force === 1 || force === '1');
            const res = await client.query('SELECT data FROM rfrl_sessions WHERE session_key = $1', [sessionKey]);
            const currentSession = res.rows.length > 0 ? res.rows[0].data : null;

            if (currentSession && currentSession.deviceId !== deviceId && (now - (currentSession.lastHeartbeat || 0) < SESSION_TIMEOUT_MS) && !isForce) {
                return {
                    status: 200,
                    body: {
                        success: false,
                        code: 'ALREADY_LOGGED_IN',
                        deviceType: currentSession.deviceType || 'Another Device',
                        lastActive: currentSession.lastHeartbeat,
                        message: 'Access Blocked: This portal is currently active on ' + (currentSession.deviceType || 'another device') + '. Only 1 active login is allowed at a time.'
                    }
                };
            }

            const newSession = {
                deviceId,
                deviceType: deviceType || 'Unknown Device',
                lastHeartbeat: now,
                loginTime: now,
                lastSavedAt: now,
                isForced: isForce
            };
            await client.query(
                `INSERT INTO rfrl_sessions (session_key, data) VALUES ($1, $2::jsonb)
                 ON CONFLICT (session_key) DO UPDATE SET data = EXCLUDED.data`,
                [sessionKey, JSON.stringify(newSession)]
            );
            return {
                status: 200,
                body: {
                    success: true,
                    message: isForce ? 'Previous device disconnected & exclusive session granted' : 'Exclusive portal session granted',
                    session: newSession
                }
            };
        }

        if (action === 'heartbeat') {
            if (!sessionKey || !deviceId) {
                return { status: 200, body: { success: true } };
            }
            const res = await client.query('SELECT data FROM rfrl_sessions WHERE session_key = $1', [sessionKey]);
            const currentSession = res.rows.length > 0 ? res.rows[0].data : null;

            if (!currentSession || currentSession.deviceId === deviceId) {
                const updated = {
                    deviceId,
                    deviceType: deviceType || (currentSession ? currentSession.deviceType : 'Device'),
                    lastHeartbeat: now,
                    loginTime: currentSession ? currentSession.loginTime : now,
                    lastSavedAt: now
                };
                await client.query(
                    `INSERT INTO rfrl_sessions (session_key, data) VALUES ($1, $2::jsonb)
                     ON CONFLICT (session_key) DO UPDATE SET data = EXCLUDED.data`,
                    [sessionKey, JSON.stringify(updated)]
                );
                return { status: 200, body: { success: true } };
            } else if (now - (currentSession.lastHeartbeat || 0) < SESSION_TIMEOUT_MS) {
                return {
                    status: 200,
                    body: {
                        success: false,
                        code: 'SESSION_TERMINATED',
                        deviceType: currentSession.deviceType || 'Another Device',
                        message: 'Logged out: Session was opened on ' + (currentSession.deviceType || 'another device') + '.'
                    }
                };
            } else {
                const updated = { deviceId, deviceType: deviceType || 'Device', lastHeartbeat: now, loginTime: now, lastSavedAt: now };
                await client.query(
                    `INSERT INTO rfrl_sessions (session_key, data) VALUES ($1, $2::jsonb)
                     ON CONFLICT (session_key) DO UPDATE SET data = EXCLUDED.data`,
                    [sessionKey, JSON.stringify(updated)]
                );
                return { status: 200, body: { success: true } };
            }
        }

        if (action === 'release_session') {
            if (sessionKey) {
                if (deviceId) {
                    await client.query(`DELETE FROM rfrl_sessions WHERE session_key = $1 AND (data->>'deviceId') = $2`, [sessionKey, deviceId]);
                } else {
                    await client.query(`DELETE FROM rfrl_sessions WHERE session_key = $1`, [sessionKey]);
                }
            }
            return { status: 200, body: { success: true, message: 'Session released successfully' } };
        }
    } finally {
        client.release();
    }
    return null;
}

async function handleDeletePolygon(body, fetchLegacyStoreFn, defaultUsers) {
    const client = await getPool().connect();
    try {
        await ensureSchema(client);
        const meta = await ensureMigrated(client, fetchLegacyStoreFn, defaultUsers);
        const now = Date.now();

        const deleteTargets = Array.isArray(body.items) && body.items.length > 0
            ? body.items
            : [{ polygonId: body.polygonId, name: body.name, division: body.division }];

        const delPolySet = new Set(meta.deleted_polygon_ids || []);
        const delPolyKeys = meta.deleted_polygon_keys || {};
        const targetIds = [];
        const targetKeys = [];

        deleteTargets.forEach(t => {
            if (!t) return;
            if (t.polygonId) {
                delPolySet.add(t.polygonId);
                targetIds.push(t.polygonId);
            }
            if (t.division && t.name) {
                const k = `${String(t.division).toLowerCase().trim()}:::${String(t.name).toLowerCase().trim()}`;
                targetKeys.push(k);
                delPolyKeys[k] = now;
            }
        });

        await client.query('BEGIN');
        try {
            if (targetIds.length > 0 || targetKeys.length > 0) {
                const delRes = await client.query(
                    `DELETE FROM rfrl_polygons WHERE id = ANY($1::text[]) OR poly_key = ANY($2::text[]) RETURNING id, poly_key`,
                    [targetIds, targetKeys]
                );
                delRes.rows.forEach(r => {
                    if (r.id) delPolySet.add(r.id);
                    if (r.poly_key) delPolyKeys[r.poly_key] = now;
                });
            }

            meta.deleted_polygon_ids = Array.from(delPolySet).slice(-10000);
            meta.deleted_polygon_keys = delPolyKeys;
            await saveMeta(client, meta);
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        }

        const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM rfrl_polygons');
        return {
            status: 200,
            body: {
                success: true,
                storageEngine: 'postgres',
                totalPolygons: countRes.rows[0].cnt,
                message: 'Polygon(s) permanently deleted from PostgreSQL cloud database',
                data: {
                    deleted_polygon_ids: meta.deleted_polygon_ids,
                    deleted_polygon_keys: meta.deleted_polygon_keys,
                    last_purged_at: meta.last_purged_at,
                    last_synced: meta.last_synced
                }
            }
        };
    } finally {
        client.release();
    }
}

async function handleSyncData(body, fetchLegacyStoreFn, defaultUsers) {
    const client = await getPool().connect();
    try {
        await ensureSchema(client);
        const meta = await ensureMigrated(client, fetchLegacyStoreFn, defaultUsers);
        const now = Date.now();

        const delSurvSet = new Set(meta.deleted_survey_ids || []);
        if (Array.isArray(body.deleted_survey_ids)) {
            body.deleted_survey_ids.forEach(id => { if (id) delSurvSet.add(id); });
        }

        const delUserSet = new Set(meta.deleted_user_ids || []);
        if (Array.isArray(body.deleted_user_ids)) {
            body.deleted_user_ids.forEach(u => { if (u) delUserSet.add(String(u).toLowerCase()); });
        }

        const delPolySet = new Set(meta.deleted_polygon_ids || []);
        const delPolyKeys = meta.deleted_polygon_keys || {};

        const incomingDelIds = [
            ...(Array.isArray(body.deleted_polygon_ids) ? body.deleted_polygon_ids : []),
            ...(Array.isArray(body.deletedPolygonIds) ? body.deletedPolygonIds : []),
            ...(body.deletedPolygonId ? [body.deletedPolygonId] : [])
        ];
        incomingDelIds.forEach(id => { if (id) delPolySet.add(id); });

        const delKeysFromBody = [];
        if (Array.isArray(body.deleted_polygon_items)) {
            body.deleted_polygon_items.forEach(item => {
                if (!item) return;
                if (item.id) delPolySet.add(item.id);
                if (item.division && item.name) {
                    const k = `${String(item.division).toLowerCase().trim()}:::${String(item.name).toLowerCase().trim()}`;
                    const ts = typeof item.deletedAt === 'number' ? item.deletedAt : now;
                    delPolyKeys[k] = Math.max(delPolyKeys[k] || 0, ts);
                    delKeysFromBody.push(k);
                }
            });
        }
        if (body.deletedPolygonName && body.deletedPolygonDivision) {
            const k = `${body.deletedPolygonDivision.toLowerCase().trim()}:::${body.deletedPolygonName.toLowerCase().trim()}`;
            delPolyKeys[k] = now;
            delKeysFromBody.push(k);
        }

        await client.query('BEGIN');
        try {
            if (body.purge_all_polygons) {
                await client.query('TRUNCATE TABLE rfrl_polygons, rfrl_pending_surveys');
                meta.deleted_polygon_ids = [];
                meta.deleted_polygon_keys = {};
                meta.deleted_survey_ids = [];
                meta.last_purged_at = now;
                delPolySet.clear();
                Object.keys(delPolyKeys).forEach(k => delete delPolyKeys[k]);
                delSurvSet.clear();
            } else {
                const delIdsArr = Array.from(delPolySet);
                if (incomingDelIds.length > 0 || delKeysFromBody.length > 0) {
                    await client.query(
                        `DELETE FROM rfrl_polygons WHERE id = ANY($1::text[]) OR poly_key = ANY($2::text[])`,
                        [delIdsArr, delKeysFromBody]
                    );
                }
            }

            // Upsert pending surveys
            if (delSurvSet.size > 0) {
                await client.query('DELETE FROM rfrl_pending_surveys WHERE id = ANY($1::text[])', [Array.from(delSurvSet)]);
            }
            if (Array.isArray(body.pending_surveys)) {
                for (const s of body.pending_surveys) {
                    if (s && s.id && !delSurvSet.has(s.id)) {
                        await client.query(
                            `INSERT INTO rfrl_pending_surveys (id, data) VALUES ($1, $2::jsonb)
                             ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
                            [s.id, JSON.stringify(s)]
                        );
                    }
                }
            }

            // Upsert users
            if (delUserSet.size > 0) {
                await client.query('DELETE FROM rfrl_users WHERE username = ANY($1::text[])', [Array.from(delUserSet)]);
            }
            if (Array.isArray(body.users)) {
                for (const u of body.users) {
                    if (u && u.username && !delUserSet.has(u.username.toLowerCase())) {
                        await client.query(
                            `INSERT INTO rfrl_users (username, data) VALUES ($1, $2::jsonb)
                             ON CONFLICT (username) DO UPDATE SET data = EXCLUDED.data`,
                            [u.username.toLowerCase(), JSON.stringify(u)]
                        );
                    }
                }
            }

            // Upsert incoming polygons row-by-row with tombstone protection
            let upsertedCount = 0;
            if (Array.isArray(body.polygons) && body.polygons.length > 0) {
                for (const p of body.polygons) {
                    if (!isValidPolygon(p)) continue;
                    if (body.deletedPolygonId && p.id === body.deletedPolygonId) continue;

                    const key = makePolyKey(p);
                    const inTime = getPolyTimestamp(p);
                    const delKeyTs = delPolyKeys[key] || 0;
                    const isExplicit = (p._explicitUpload === true);

                    if (meta.last_purged_at && inTime <= meta.last_purged_at && !isExplicit) continue;
                    if (delKeyTs > 0 && (inTime <= delKeyTs || !isExplicit)) continue;
                    if (delPolySet.has(p.id) && !(isExplicit && inTime > delKeyTs)) continue;

                    if (isExplicit) {
                        delPolySet.delete(p.id);
                        if (delPolyKeys[key]) delete delPolyKeys[key];
                    }

                    const clean = sanitizePolygonForStorage(p);
                    // Preserve canonical ID if existing row already exists for same division:::name
                    const existRes = await client.query('SELECT id, updated_at_ms, jsonb_array_length(data->\'coordinates\') AS cairns FROM rfrl_polygons WHERE poly_key = $1', [key]);
                    if (existRes.rows.length > 0) {
                        const ex = existRes.rows[0];
                        const existTime = Number(ex.updated_at_ms || 0);
                        const exCairns = Number(ex.cairns || 0);
                        const inCairns = (clean.coordinates || []).length;
                        if (isExplicit || inTime >= existTime || inCairns > exCairns) {
                            clean.id = ex.id;
                        } else {
                            continue;
                        }
                    }

                    await client.query(
                        `INSERT INTO rfrl_polygons (poly_key, id, name, division, division_norm, range_name, updated_at_ms, data)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
                         ON CONFLICT (poly_key) DO UPDATE SET
                           id = EXCLUDED.id,
                           range_name = EXCLUDED.range_name,
                           updated_at_ms = EXCLUDED.updated_at_ms,
                           data = EXCLUDED.data`,
                        [key, clean.id, clean.name, clean.division, normalizeDivExact(clean.division), clean.range || '', inTime, JSON.stringify(clean)]
                    );
                    upsertedCount++;
                }
            }

            meta.deleted_survey_ids = Array.from(delSurvSet);
            meta.deleted_polygon_ids = Array.from(delPolySet).slice(-10000);
            meta.deleted_polygon_keys = delPolyKeys;
            meta.deleted_user_ids = Array.from(delUserSet);
            await saveMeta(client, meta);
            await client.query('COMMIT');

            const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM rfrl_polygons');
            const totalPolygons = countRes.rows[0].cnt;

            if (body.skipFetchAll) {
                return {
                    status: 200,
                    body: {
                        success: true,
                        storageEngine: 'postgres',
                        upsertedCount,
                        totalPolygons,
                        message: 'Chunk synced to PostgreSQL'
                    }
                };
            }

            // If small dataset (<= 100), return inline directly; if larger (> 100), signal client to pull paginated
            const [uRes, sRes] = await Promise.all([
                client.query('SELECT data FROM rfrl_users'),
                client.query('SELECT data FROM rfrl_pending_surveys')
            ]);

            let polyRows = [];
            let hasMore = false;
            if (totalPolygons <= 100) {
                const pRes = await client.query('SELECT data FROM rfrl_polygons ORDER BY poly_key');
                polyRows = pRes.rows.map(r => r.data);
            } else {
                const pRes = await client.query('SELECT data FROM rfrl_polygons ORDER BY poly_key LIMIT 100 OFFSET 0');
                polyRows = pRes.rows.map(r => r.data);
                hasMore = totalPolygons > polyRows.length;
            }

            return {
                status: 200,
                body: {
                    success: true,
                    storageEngine: 'postgres',
                    totalPolygons,
                    hasMore,
                    nextOffset: hasMore ? polyRows.length : null,
                    message: 'Universal PostgreSQL cloud sync completed successfully',
                    data: {
                        users: uRes.rows.map(r => r.data),
                        polygons: polyRows,
                        pending_surveys: sRes.rows.map(r => r.data),
                        deleted_survey_ids: meta.deleted_survey_ids,
                        deleted_polygon_ids: meta.deleted_polygon_ids,
                        deleted_polygon_keys: meta.deleted_polygon_keys,
                        deleted_user_ids: meta.deleted_user_ids,
                        last_purged_at: meta.last_purged_at,
                        last_synced: meta.last_synced
                    }
                }
            };
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        }
    } finally {
        client.release();
    }
}

module.exports = {
    isConfigured,
    handleGet,
    handleSessionAction,
    handleDeletePolygon,
    handleSyncData
};
