// api/sync.js - Universal Master Cloud Sync Engine for ALL 51 TN Forest Divisions
// Supports PostgreSQL (3,500+ RF/RL Boundaries) & Legacy Compressed JStash Store

const zlib = require('zlib');
const pgStore = require('../lib/pg-store');

const JSTASH_READ_URL = 'https://j.jstash.app/Himsc1yr2Ug6G6pQkGUv3w';
const JSTASH_PUT_URL = 'https://api.jstash.app/v1/bins/Himsc1yr2Ug6G6pQkGUv3w';
const JSTASH_TOKEN = 'Bearer js_edit_7uPwJl6a1zEgoxLXTBZzjHvX0-pzP6y6YoTZenDW9hA';
const NTFY_BACKUP_URL = 'https://ntfy.sh/tn_forest_rfrl_survey_topic_991283';

const JSTASH_HEADERS = {
    'Content-Type': 'application/json',
    'Authorization': JSTASH_TOKEN,
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
};

let memoryStore = null;

const DEFAULT_STORE = {
    users: [
        {
            username: 'shashank',
            password: 'shashank@123',
            name: 'Shashank',
            role: 'FIELD_OFFICER',
            division: 'Ranipet',
            range: 'Ranipet Range'
        },
        {
            username: 'fo_abhishek',
            password: 'fo_abhishek@123',
            name: 'FO_ABHISHEK',
            role: 'FIELD_OFFICER',
            division: 'Pudukkottai',
            range: 'Pudukkottai Range'
        }
    ],
    polygons: [],
    pending_surveys: [],
    deleted_survey_ids: [],
    deleted_polygon_ids: [],
    deleted_polygon_keys: {},
    last_purged_at: 0,
    deleted_user_ids: [],
    active_sessions: {},
    last_synced: new Date().toISOString()
};

function makePolyKey(p) {
    return `${(p && p.division ? p.division : '').toString().toLowerCase().trim()}:::${(p && p.name ? p.name : '').toString().toLowerCase().trim()}`;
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

async function fetchMasterStore() {
    try {
        const res = await fetch(`${JSTASH_READ_URL}?_t=${Date.now()}`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'application/json'
            },
            cache: 'no-store'
        });
        if (res.ok) {
            let d = await res.json();
            if (d && typeof d === 'object') {
                // If cloud data is compressed via deflate-base64
                if (d.compressed && d.data) {
                    try {
                        const inflated = zlib.inflateSync(Buffer.from(d.data, 'base64')).toString('utf-8');
                        d = JSON.parse(inflated);
                    } catch(err) {
                        console.error('Failed to inflate compressed store from JStash:', err.message);
                    }
                }
                const store = {
                    users: Array.isArray(d.users) ? d.users : (memoryStore ? memoryStore.users : DEFAULT_STORE.users),
                    polygons: Array.isArray(d.polygons) ? d.polygons.filter(isValidPolygon) : (memoryStore ? memoryStore.polygons : []),
                    pending_surveys: Array.isArray(d.pending_surveys) ? d.pending_surveys : (memoryStore ? memoryStore.pending_surveys : []),
                    deleted_survey_ids: Array.isArray(d.deleted_survey_ids) ? d.deleted_survey_ids : [],
                    deleted_polygon_ids: Array.isArray(d.deleted_polygon_ids) ? d.deleted_polygon_ids : [],
                    deleted_polygon_keys: (typeof d.deleted_polygon_keys === 'object' && d.deleted_polygon_keys !== null) ? d.deleted_polygon_keys : {},
                    last_purged_at: typeof d.last_purged_at === 'number' ? d.last_purged_at : 0,
                    deleted_user_ids: Array.isArray(d.deleted_user_ids) ? d.deleted_user_ids : [],
                    active_sessions: (typeof d.active_sessions === 'object' && d.active_sessions !== null) ? d.active_sessions : {},
                    last_synced: d.last_synced || new Date().toISOString()
                };
                memoryStore = store;
                return store;
            }
        }
    } catch (e) {
        console.error('Error fetching master store:', e.message);
    }

    if (memoryStore) return memoryStore;
    return JSON.parse(JSON.stringify(DEFAULT_STORE));
}

let lastPutStatus = 200;

async function putMasterStore(data) {
    try {
        data.last_synced = new Date().toISOString();
        memoryStore = data;

        // Clean coordinate precision to 6 decimals (centimeter accuracy) & strip redundant/internal fields
        if (data.polygons && Array.isArray(data.polygons)) {
            data.polygons = data.polygons.filter(isValidPolygon);
            data.polygons.forEach(p => {
                if (Array.isArray(p.coordinates)) {
                    p.coordinates = p.coordinates.map(c => [
                        Number(Number(c[0]).toFixed(6)),
                        Number(Number(c[1]).toFixed(6))
                    ]);
                }
                if (!(p.stage1_status === 'COMPLETED' || p.stage1Coordinates || p.stage2Coordinates)) {
                    delete p.originalCoordinates;
                }
                delete p._unsynced;
                delete p._explicitUpload;
            });
        }

        const rawStr = JSON.stringify(data);
        let payloadToSend;

        // Compress whenever polygons exist or payload > 20 KB
        if (rawStr.length > 20000 || (data.polygons && data.polygons.length > 0)) {
            const deflated = zlib.deflateSync(rawStr, { level: 9 });
            const b64 = deflated.toString('base64');
            const totalPolys = (data.polygons || []).length;
            const wrapper = {
                compressed: true,
                encoding: 'deflate-base64',
                version: 2,
                poly_count: totalPolys,
                summary_truncated: totalPolys > 30,
                polygons_summary: (data.polygons || []).slice(0, 30).map(p => ({
                    id: p.id,
                    name: p.name,
                    division: p.division,
                    range: p.range,
                    cairns: (p.coordinates || []).length,
                    stage1_status: p.stage1_status || 'PENDING',
                    stage2_status: p.stage2_status || 'PENDING'
                })),
                data: b64,
                last_synced: data.last_synced
            };
            payloadToSend = JSON.stringify(wrapper);
        } else {
            payloadToSend = rawStr;
        }

        // Primary: Update jstash master bin
        const res = await fetch(JSTASH_PUT_URL, {
            method: 'PUT',
            headers: JSTASH_HEADERS,
            body: payloadToSend
        });
        lastPutStatus = res.status;

        if (!res.ok) {
            console.error('JStash PUT error status:', res.status, await res.text());
        }

        // Background secondary backup to ntfy.sh (fire and forget)
        if (res.ok) {
            fetch(NTFY_BACKUP_URL, {
                method: 'POST',
                body: payloadToSend
            }).catch(() => {});
        }

        return res.ok;
    } catch (e) {
        console.error('Error saving master store:', e.message);
        lastPutStatus = 500;
        return false;
    }
}

module.exports = async function handler(req, res) {
    // Universal CORS headers
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
    res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

    if (req.method === 'OPTIONS') {
        res.status(200).end();
        return;
    }

    // -------------------------------------------------------------
    // SCALABLE POSTGRESQL CLOUD ENGINE (3,500+ KML Boundaries)
    // Automatically active when DATABASE_URL or POSTGRES_URL is set
    // -------------------------------------------------------------
    if (pgStore && pgStore.isConfigured()) {
        try {
            if (req.method === 'GET') {
                const pgRes = await pgStore.handleGet(req.query || {}, fetchMasterStore, DEFAULT_STORE.users);
                return res.status(200).json(pgRes);
            }
            if (req.method === 'POST') {
                const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
                const action = body.action || 'sync_data';

                if (action === 'acquire_session' || action === 'heartbeat' || action === 'release_session') {
                    const sessRes = await pgStore.handleSessionAction(action, body, fetchMasterStore, DEFAULT_STORE.users);
                    return res.status(sessRes.status).json(sessRes.body);
                }
                if (action === 'delete_polygon') {
                    const delRes = await pgStore.handleDeletePolygon(body, fetchMasterStore, DEFAULT_STORE.users);
                    return res.status(delRes.status).json(delRes.body);
                }
                const syncRes = await pgStore.handleSyncData(body, fetchMasterStore, DEFAULT_STORE.users);
                return res.status(syncRes.status).json(syncRes.body);
            }
        } catch (pgErr) {
            console.error('PostgreSQL sync error:', pgErr);
            return res.status(500).json({ success: false, error: pgErr.message });
        }
    }

    if (req.method === 'GET') {
        const store = await fetchMasterStore();
        const query = req.query || {};
        const divisionParam = query.division ? String(query.division).trim().toLowerCase() : '';
        const divShort = divisionParam.replace(/\s*division\s*$/i, '').trim();

        let filteredPolys = store.polygons || [];
        if (divisionParam && divisionParam !== 'all') {
            filteredPolys = filteredPolys.filter(p => {
                const pd = (p.division || '').toLowerCase().trim();
                const pdShort = pd.replace(/\s*division\s*$/i, '').trim();
                return pd === divisionParam || pdShort === divShort;
            });
        }

        const totalPolygons = filteredPolys.length;
        const limitRaw = query.limit !== undefined ? Number(query.limit) : totalPolygons;
        const offsetRaw = query.offset !== undefined ? Number(query.offset) : 0;
        const limit = (Number.isFinite(limitRaw) && limitRaw > 0) ? limitRaw : Math.max(100, totalPolygons);
        const offset = (Number.isFinite(offsetRaw) && offsetRaw >= 0) ? offsetRaw : 0;
        const pagePolys = filteredPolys.slice(offset, offset + limit);
        const hasMore = (offset + pagePolys.length) < totalPolygons;

        return res.status(200).json({
            success: true,
            storageEngine: 'jstash',
            totalPolygons,
            offset,
            limit,
            hasMore,
            nextOffset: hasMore ? offset + pagePolys.length : null,
            data: {
                ...store,
                polygons: pagePolys
            },
            timestamp: new Date().toISOString()
        });
    }

    if (req.method === 'POST') {
        try {
            const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            const action = body.action || 'sync_data';
            const store = await fetchMasterStore();
            const now = Date.now();
            const SESSION_TIMEOUT_MS = 60000; // 60 seconds heartbeat timeout

            // -------------------------------------------------------------
            // ACTION 1: ACQUIRE EXCLUSIVE SESSION (Single Login Enforcement)
            // -------------------------------------------------------------
            if (action === 'acquire_session') {
                const { sessionKey, deviceId, deviceType, force } = body;
                if (!sessionKey || !deviceId) {
                    return res.status(400).json({ success: false, error: 'Missing sessionKey or deviceId' });
                }

                const isForce = (force === true || force === 'true' || force === 1 || force === '1');
                const currentSession = store.active_sessions[sessionKey];

                if (currentSession && currentSession.deviceId !== deviceId && (now - (currentSession.lastHeartbeat || 0) < SESSION_TIMEOUT_MS) && !isForce) {
                    return res.status(200).json({
                        success: false,
                        code: 'ALREADY_LOGGED_IN',
                        deviceType: currentSession.deviceType || 'Another Device',
                        lastActive: currentSession.lastHeartbeat,
                        message: 'Access Blocked: This portal is currently active on ' + (currentSession.deviceType || 'another device') + '. Only 1 active login is allowed at a time.'
                    });
                }

                // Grant / Overwrite session immediately (1-click instant takeover)
                store.active_sessions[sessionKey] = {
                    deviceId: deviceId,
                    deviceType: deviceType || 'Unknown Device',
                    lastHeartbeat: now,
                    loginTime: now,
                    isForced: isForce
                };

                // Asynchronous background persistence (do not delay response)
                await putMasterStore(store);

                return res.status(200).json({
                    success: true,
                    message: isForce ? 'Previous device disconnected & exclusive session granted' : 'Exclusive portal session granted',
                    session: store.active_sessions[sessionKey]
                });
            }

            // -------------------------------------------------------------
            // ACTION 2: HEARTBEAT (Throttled JStash persist so deletes/uploads never race)
            // -------------------------------------------------------------
            if (action === 'heartbeat') {
                const { sessionKey, deviceId, deviceType } = body;
                if (!sessionKey || !deviceId) {
                    return res.status(200).json({ success: true });
                }

                const currentSession = store.active_sessions[sessionKey];

                if (!currentSession || currentSession.deviceId === deviceId) {
                    const lastSavedAt = currentSession && currentSession.lastSavedAt ? currentSession.lastSavedAt : 0;
                    const shouldPersist = !currentSession || (now - lastSavedAt >= 45000);
                    store.active_sessions[sessionKey] = {
                        deviceId: deviceId,
                        deviceType: deviceType || (currentSession ? currentSession.deviceType : 'Device'),
                        lastHeartbeat: now,
                        loginTime: currentSession ? currentSession.loginTime : now,
                        lastSavedAt: shouldPersist ? now : lastSavedAt
                    };
                    if (shouldPersist) {
                        await putMasterStore(store);
                    }
                    return res.status(200).json({ success: true });
                } else if (now - (currentSession.lastHeartbeat || 0) < SESSION_TIMEOUT_MS) {
                    return res.status(200).json({
                        success: false,
                        code: 'SESSION_TERMINATED',
                        deviceType: currentSession.deviceType || 'Another Device',
                        message: 'Logged out: Session was opened on ' + (currentSession.deviceType || 'another device') + '.'
                    });
                } else {
                    store.active_sessions[sessionKey] = {
                        deviceId: deviceId,
                        deviceType: deviceType || 'Device',
                        lastHeartbeat: now,
                        loginTime: now,
                        lastSavedAt: now
                    };
                    await putMasterStore(store);
                    return res.status(200).json({ success: true });
                }
            }

            // -------------------------------------------------------------
            // ACTION 3: RELEASE SESSION (Instant Logout)
            // -------------------------------------------------------------
            if (action === 'release_session') {
                const { sessionKey, deviceId } = body;
                if (sessionKey && store.active_sessions[sessionKey]) {
                    if (!deviceId || store.active_sessions[sessionKey].deviceId === deviceId) {
                        delete store.active_sessions[sessionKey];
                        await putMasterStore(store).catch(function() {});
                    }
                }
                return res.status(200).json({ success: true, message: 'Session released successfully' });
            }

            // -------------------------------------------------------------
            // ACTION 3.5: PERMANENT POLYGON DELETION (Single or Bulk)
            // -------------------------------------------------------------
            if (action === 'delete_polygon') {
                const deleteTargets = Array.isArray(body.items) && body.items.length > 0
                    ? body.items
                    : [{ polygonId: body.polygonId, name: body.name, division: body.division }];

                const delPolySet = new Set(store.deleted_polygon_ids || []);
                const delPolyKeys = store.deleted_polygon_keys || {};
                const targetIds = new Set();
                const targetKeys = new Set();

                deleteTargets.forEach(t => {
                    if (!t) return;
                    if (t.polygonId) {
                        delPolySet.add(t.polygonId);
                        targetIds.add(t.polygonId);
                    }
                    if (t.division && t.name) {
                        const k = `${String(t.division).toLowerCase().trim()}:::${String(t.name).toLowerCase().trim()}`;
                        targetKeys.add(k);
                        delPolyKeys[k] = now;
                    }
                });

                store.polygons = (store.polygons || []).filter(p => {
                    if (!isValidPolygon(p)) return false;
                    if (targetIds.has(p.id)) {
                        delPolySet.add(p.id);
                        return false;
                    }
                    const k = makePolyKey(p);
                    if (targetKeys.has(k)) {
                        delPolySet.add(p.id);
                        delPolyKeys[k] = now;
                        return false;
                    }
                    return !delPolySet.has(p.id);
                });

                store.deleted_polygon_ids = Array.from(delPolySet).slice(-5000);
                store.deleted_polygon_keys = delPolyKeys;
                const saved = await putMasterStore(store);

                return res.status(saved ? 200 : 502).json({
                    success: saved,
                    message: saved ? 'Polygon(s) permanently deleted from master cloud database' : 'Failed to persist deletion to cloud storage',
                    data: store
                });
            }

            // -------------------------------------------------------------
            // ACTION 4: FULL BI-DIRECTIONAL DATA MERGE FOR ALL 51 DIVISIONS
            // -------------------------------------------------------------
            // 1. Merge deleted survey IDs
            if (body.deleted_survey_ids && Array.isArray(body.deleted_survey_ids)) {
                const delSet = new Set(store.deleted_survey_ids || []);
                body.deleted_survey_ids.forEach(id => delSet.add(id));
                store.deleted_survey_ids = Array.from(delSet);
            }

            // 2. Merge deleted polygon IDs & division:::name keys (NEVER let stale syncs clear tombstones!)
            const delPolySet = new Set(store.deleted_polygon_ids || []);
            const delPolyKeys = store.deleted_polygon_keys || {};

            const incomingDelIds = [
                ...(Array.isArray(body.deleted_polygon_ids) ? body.deleted_polygon_ids : []),
                ...(Array.isArray(body.deletedPolygonIds) ? body.deletedPolygonIds : []),
                ...(body.deletedPolygonId ? [body.deletedPolygonId] : [])
            ];
            incomingDelIds.forEach(id => { if (id) delPolySet.add(id); });

            if (Array.isArray(body.deleted_polygon_items)) {
                body.deleted_polygon_items.forEach(item => {
                    if (!item) return;
                    if (item.id) delPolySet.add(item.id);
                    if (item.division && item.name) {
                        const k = `${String(item.division).toLowerCase().trim()}:::${String(item.name).toLowerCase().trim()}`;
                        const ts = typeof item.deletedAt === 'number' ? item.deletedAt : now;
                        delPolyKeys[k] = Math.max(delPolyKeys[k] || 0, ts);
                    }
                });
            }

            if (body.deletedPolygonName && body.deletedPolygonDivision) {
                const targetKey = `${body.deletedPolygonDivision.toLowerCase().trim()}:::${body.deletedPolygonName.toLowerCase().trim()}`;
                delPolyKeys[targetKey] = now;
            }

            // Remove deleted polygons from existing cloud store
            store.polygons = (store.polygons || []).filter(p => {
                if (!isValidPolygon(p)) return false;
                if (delPolySet.has(p.id)) return false;
                const k = makePolyKey(p);
                const delTs = delPolyKeys[k] || 0;
                if (delTs > 0 && getPolyTimestamp(p) <= delTs) {
                    delPolySet.add(p.id);
                    return false;
                }
                return true;
            });

            // Purge all polygons & surveys when explicitly requested by Master Admin
            if (body.purge_all_polygons) {
                store.polygons = [];
                store.pending_surveys = [];
                store.deleted_polygon_ids = [];
                store.deleted_polygon_keys = {};
                store.deleted_survey_ids = [];
                store.last_purged_at = now;
                delPolySet.clear();
                Object.keys(delPolyKeys).forEach(k => delete delPolyKeys[k]);
            }

            // 2b. Merge deleted user IDs
            if (body.deleted_user_ids && Array.isArray(body.deleted_user_ids)) {
                const delUserSet = new Set(store.deleted_user_ids || []);
                body.deleted_user_ids.forEach(u => delUserSet.add(u.toLowerCase()));
                store.deleted_user_ids = Array.from(delUserSet);
            }

            // 3. Merge pending surveys (filtering out deleted ones)
            const delSurvSet = new Set(store.deleted_survey_ids || []);
            const survMap = new Map();
            (store.pending_surveys || []).forEach(s => {
                if (s && s.id && !delSurvSet.has(s.id)) survMap.set(s.id, s);
            });
            if (body.pending_surveys && Array.isArray(body.pending_surveys)) {
                body.pending_surveys.forEach(s => {
                    if (s && s.id && !delSurvSet.has(s.id)) {
                        survMap.set(s.id, s);
                    }
                });
            }
            store.pending_surveys = Array.from(survMap.values());

            // 4. Merge polygons: strictly validate & prevent deleted/stale polygons from resurrecting
            const polyByNameMap = new Map();

            (store.polygons || []).forEach(p => {
                if (isValidPolygon(p) && !delPolySet.has(p.id)) {
                    const key = makePolyKey(p);
                    const existing = polyByNameMap.get(key);
                    if (!existing) {
                        polyByNameMap.set(key, p);
                    } else {
                        if (getPolyTimestamp(p) >= getPolyTimestamp(existing)) {
                            p.id = existing.id;
                            polyByNameMap.set(key, p);
                        }
                    }
                }
            });

            if (body.polygons && Array.isArray(body.polygons)) {
                body.polygons.forEach(p => {
                    if (!isValidPolygon(p)) return;
                    if (body.deletedPolygonId && p.id === body.deletedPolygonId) return;

                    const key = makePolyKey(p);
                    const inTime = getPolyTimestamp(p);
                    const delKeyTs = delPolyKeys[key] || 0;
                    const isExplicit = (p._explicitUpload === true);

                    // Reject if pre-purge stale record
                    if (store.last_purged_at && inTime <= store.last_purged_at && !isExplicit) {
                        return;
                    }

                    // Reject if tombstoned by key or ID, unless explicitly re-uploaded by Admin AFTER deletion
                    if (delKeyTs > 0 && (inTime <= delKeyTs || !isExplicit)) {
                        return;
                    }
                    if (delPolySet.has(p.id) && !(isExplicit && inTime > delKeyTs)) {
                        return;
                    }

                    // Genuine explicit upload after deletion clears its old tombstone
                    if (isExplicit) {
                        delPolySet.delete(p.id);
                        if (delPolyKeys[key]) delete delPolyKeys[key];
                    }

                    const existing = polyByNameMap.get(key);
                    if (!existing) {
                        polyByNameMap.set(key, p);
                    } else {
                        const existTime = getPolyTimestamp(existing);
                        const exCairns = (existing.coordinates || []).length;
                        const inCairns = (p.coordinates || []).length;
                        if (isExplicit || inTime >= existTime || inCairns > exCairns) {
                            p.id = existing.id; // Keep canonical ID, overwrite data
                            polyByNameMap.set(key, p);
                        }
                    }
                });
            }
            store.deleted_polygon_ids = Array.from(delPolySet).slice(-5000);
            store.deleted_polygon_keys = delPolyKeys;
            store.polygons = Array.from(polyByNameMap.values());

            // 5. Merge users for ALL divisions & ranges uniquely by username
            const delUserSet = new Set(store.deleted_user_ids || []);
            const userMap = new Map();
            (store.users || []).forEach(u => {
                if (u && u.username && !delUserSet.has(u.username.toLowerCase())) {
                    userMap.set(u.username.toLowerCase(), u);
                }
            });
            if (body.users && Array.isArray(body.users)) {
                body.users.forEach(u => {
                    if (u && u.username && !delUserSet.has(u.username.toLowerCase())) {
                        userMap.set(u.username.toLowerCase(), u);
                    }
                });
            }
            store.users = Array.from(userMap.values());

            const saved = await putMasterStore(store);

            if (!saved && lastPutStatus === 413) {
                return res.status(413).json({
                    success: false,
                    code: 'CLOUD_LIMIT_413',
                    error: 'Legacy JStash bin (~100KB limit) is full. Connect Neon/Supabase PostgreSQL DATABASE_URL in Vercel Storage to store 3,500+ boundaries.'
                });
            }

            return res.status(saved ? 200 : 502).json({
                success: saved,
                storageEngine: 'jstash',
                totalPolygons: (store.polygons || []).length,
                message: saved ? 'Universal cloud sync completed successfully' : 'Cloud storage rejected update',
                data: body.skipFetchAll ? undefined : store
            });
        } catch (err) {
            console.error('Sync POST error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
    }
};
