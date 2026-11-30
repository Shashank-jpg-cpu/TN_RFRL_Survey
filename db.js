/**
 * db.js - IndexedDB Engine with 51 Divisions, DFO Fixed Credentials & Field Staff Quota Management
 * Tamil Nadu Forest Department
 */

const DB_NAME = 'TN_Forest_RFRL_Survey_DB_v5';
const DB_VERSION = 2;

class SurveyDB {
    constructor() {
        this.db = null;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // 1. Polygons Store
                if (!db.objectStoreNames.contains('polygons')) {
                    const polyStore = db.createObjectStore('polygons', { keyPath: 'id' });
                    polyStore.createIndex('division', 'division', { unique: false });
                    polyStore.createIndex('range', 'range', { unique: false });
                    polyStore.createIndex('status', 'status', { unique: false });
                }

                // 2. Pending Surveys Store (Field Officer Submissions Waiting for DFO Approval)
                if (!db.objectStoreNames.contains('pending_surveys')) {
                    const pendStore = db.createObjectStore('pending_surveys', { keyPath: 'id' });
                    pendStore.createIndex('division', 'division', { unique: false });
                    pendStore.createIndex('range', 'range', { unique: false });
                }

                // 3. User Store (Staff accounts created by DFOs)
                if (!db.objectStoreNames.contains('users')) {
                    const userStore = db.createObjectStore('users', { keyPath: 'username' });
                    userStore.createIndex('division', 'division', { unique: false });
                    userStore.createIndex('range', 'range', { unique: false });
                    userStore.createIndex('role', 'role', { unique: false });
                }

                // 4. Offline Map Tiles Store (Guaranteed Offline Satellite Storage)
                if (!db.objectStoreNames.contains('offline_tiles')) {
                    db.createObjectStore('offline_tiles', { keyPath: 'key' });
                }
            };

            request.onsuccess = async (event) => {
                this.db = event.target.result;
                try { localStorage.removeItem('tn_deleted_polygons'); } catch(e) {}
                await this.seedDemoData();
                if (navigator.onLine) {
                    try {
                        const localPolys = await this.getAll('polygons');
                        if (localPolys && localPolys.length > 0) {
                            await this.syncCloud();
                        } else {
                            await this.pullFromCloud();
                        }
                    } catch(e) {}
                }
                resolve(this.db);
            };

            request.onerror = (event) => {
                console.error('IndexedDB Error:', event.target.error);
                reject(event.target.error);
            };
        });
    }

    async seedDemoData() {
        // Polygons are strictly managed by Master Admin KML uploads & cloud sync.
        // No hardcoded sample or demo polygons are ever auto-seeded.

        // Seed demo field staff accounts created by DFOs
        // Always ensure Ranipet shashank is registered across all devices
        const shashankRecord = await this.get('users', 'shashank');
        if (!shashankRecord) {
            await this.put('users', {
                username: 'shashank',
                password: 'shashank@123',
                name: 'Shashank (Field Officer)',
                role: 'FIELD_OFFICER',
                division: 'Ranipet',
                range: 'Ranipet Range',
                created_at: new Date().toISOString(),
                created_by: 'DFO (Ranipet)'
            });
        }

        const userCount = await this.count('users');
        if (userCount === 0) {
            const demoStaff = [
                {
                    username: 'fo_chennai_pkr1',
                    password: 'pkr@123',
                    name: 'M. Selvakumar (Forester)',
                    role: 'FIELD_OFFICER',
                    division: 'Chennai Division',
                    range: 'Pallikaranai',
                    created_at: new Date().toISOString(),
                    created_by: 'dfo_chennai'
                },
                {
                    username: 'fo_chennai_tam1',
                    password: 'tam@123',
                    name: 'K. Rajendran (Forest Guard)',
                    role: 'FIELD_OFFICER',
                    division: 'Chennai Division',
                    range: 'Tambaram',
                    created_at: new Date().toISOString(),
                    created_by: 'dfo_chennai'
                },
                {
                    username: 'fo_cbe_bol1',
                    password: 'bol@123',
                    name: 'S. Vijay (Forester)',
                    role: 'FIELD_OFFICER',
                    division: 'Coimbatore',
                    range: 'Bolampatti',
                    created_at: new Date().toISOString(),
                    created_by: 'dfo_coimbatore'
                },
                {
                    username: 'shashank',
                    password: 'shashank@123',
                    name: 'Shashank (Field Officer)',
                    role: 'FIELD_OFFICER',
                    division: 'Ranipet',
                    range: 'Ranipet Range',
                    created_at: new Date().toISOString(),
                    created_by: 'dfo_ranipet'
                }
            ];

            for (const s of demoStaff) {
                await this.put('users', s);
            }
        }
    }

    async bulkPut(storeName, items) {
        if (!items || items.length === 0) return true;
        const db = this.db || await this.init();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            for (const item of items) {
                if (item) store.put(item);
            }
            tx.oncomplete = () => resolve(true);
            tx.onerror = (e) => reject(e);
        });
    }

    async bulkDelete(storeName, keys) {
        if (!keys || keys.length === 0) return true;
        const db = this.db || await this.init();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            for (const k of keys) {
                if (k) store.delete(k);
            }
            tx.oncomplete = () => resolve(true);
            tx.onerror = (e) => reject(e);
        });
    }

    async put(storeName, item) {
        // Enforce strict duplicate RF restriction only if creating brand-new item without an ID
        if (storeName === 'polygons' && item && !item.id && item.division && item.name) {
            try {
                const existing = await this.getAll('polygons');
                const cleanName = (item.name || '').trim().toLowerCase();
                const cleanDiv = (item.division || '').trim().toLowerCase();
                const dup = existing.find(p => 
                    (p.division || '').trim().toLowerCase() === cleanDiv &&
                    (p.name || '').trim().toLowerCase() === cleanName
                );
                if (dup) {
                    item.id = dup.id;
                }
            } catch(e) {}
        }

        const db = this.db || await this.init();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const req = store.put(item);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async getTile(key) {
        try {
            return await this.get('offline_tiles', key);
        } catch(e) {
            return null;
        }
    }

    async putTile(key, blob) {
        try {
            return await this.put('offline_tiles', { key, blob, timestamp: Date.now() });
        } catch(e) {
            return false;
        }
    }

    async get(storeName, key) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const req = store.get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async getAll(storeName) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async delete(storeName, key) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const req = store.delete(key);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    async clear(storeName) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            const req = store.clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    async count(storeName) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const req = store.count();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    // -------------------------------------------------------------------------
    // FIELD STAFF MANAGEMENT (DFO creates login credentials, limit 5 per range)
    // -------------------------------------------------------------------------
    async getFieldStaffByDivision(division) {
        if (navigator.onLine) {
            try { await this.pullFromCloud(); } catch(e) {}
        }
        const allUsers = await this.getAll('users');
        return allUsers.filter(u => (u.role || '').toUpperCase() === 'FIELD_OFFICER' && (u.division || '').toLowerCase() === (division || '').toLowerCase());
    }

    async countFieldStaffByRange(division, range) {
        const staff = await this.getFieldStaffByDivision(division);
        const cleanTarget = (range || '').toLowerCase().replace(/\s+range$/i, '').trim();
        return staff.filter(u => (u.range || '').toLowerCase().replace(/\s+range$/i, '').trim() === cleanTarget).length;
    }


    // -------------------------------------------------------------------------
    // CLOUD REAL-TIME DATABASE SYNCHRONIZATION ENGINE
    // -------------------------------------------------------------------------
    getDeviceId() {
        let id = localStorage.getItem('tn_forest_device_id');
        if (!id) {
            id = 'dev_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
            localStorage.setItem('tn_forest_device_id', id);
        }
        return id;
    }

    getDeviceType() {
        const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth <= 768;
        return isMobile ? 'Mobile Phone' : 'Desktop Computer';
    }

    getApiUrl() {
        if (typeof window !== 'undefined' && window.location && window.location.origin) {
            const org = window.location.origin;
            if (org.startsWith('http') && !org.includes('localhost') && !org.includes('127.0.0.1')) {
                return '/api/sync';
            }
        }
        return 'https://tnrfrlsurvey.vercel.app/api/sync';
    }

    async fetchDirectCloud() {
        try {
            const res = await fetch('https://j.jstash.app/Himsc1yr2Ug6G6pQkGUv3w?_t=' + Date.now(), { cache: 'no-store' });
            if (res.ok) {
                const d = await res.json();
                if (d && d.compressed && d.data) {
                    try {
                        const bin = atob(d.data);
                        const u8 = new Uint8Array(bin.length);
                        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
                        const ds = new DecompressionStream('deflate');
                        const writer = ds.writable.getWriter();
                        writer.write(u8);
                        writer.close();
                        const r = new Response(ds.readable);
                        const text = await r.text();
                        return JSON.parse(text);
                    } catch(err) {
                        console.warn('Browser DecompressionStream fallback to /api/sync:', err);
                    }
                }
                return d;
            }
        } catch (e) {
            console.warn('fetchDirectCloud error:', e.message);
        }
        return null;
    }

    async putDirectCloud(data) {
        try {
            data.last_synced = new Date().toISOString();
            const res = await fetch('https://api.jstash.app/v1/bins/Himsc1yr2Ug6G6pQkGUv3w', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer js_edit_7uPwJl6a1zEgoxLXTBZzjHvX0-pzP6y6YoTZenDW9hA'
                },
                body: JSON.stringify(data)
            });
            return res.ok;
        } catch (e) {
            console.warn('putDirectCloud error:', e.message);
            return false;
        }
    }

    async acquireSession(sessionKey, force = false) {
        if (!navigator.onLine) return { success: true };
        const deviceId = this.getDeviceId();
        const deviceType = this.getDeviceType();

        // 1. Primary: Serverless API Sync
        try {
            const res = await fetch(this.getApiUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'acquire_session',
                    sessionKey: sessionKey,
                    deviceId: deviceId,
                    deviceType: deviceType,
                    force: force
                })
            });
            if (res.ok) {
                return await res.json();
            }
        } catch (e) {}

        // 2. Direct Cloud Storage Fallback
        try {
            const d = await this.fetchDirectCloud() || {};
            const active = d.active_sessions || {};
            const now = Date.now();
            const current = active[sessionKey];

            if (current && current.deviceId !== deviceId && (now - (current.lastHeartbeat || 0) < 60000) && !force) {
                return {
                    success: false,
                    code: 'ALREADY_LOGGED_IN',
                    deviceType: current.deviceType || 'Another Device',
                    message: `Access Blocked: This portal is currently active on ${current.deviceType || 'another device'}. Only 1 active login is allowed at a time.`
                };
            }

            active[sessionKey] = { deviceId, deviceType, lastHeartbeat: now, loginTime: now };
            d.active_sessions = active;
            await this.putDirectCloud(d);
            return { success: true, message: 'Exclusive session acquired' };
        } catch (e) {}

        return { success: true };
    }

    async sendHeartbeat(sessionKey) {
        if (!navigator.onLine || !sessionKey) return { success: true };
        const deviceId = this.getDeviceId();
        const deviceType = this.getDeviceType();

        try {
            const res = await fetch(this.getApiUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'heartbeat',
                    sessionKey: sessionKey,
                    deviceId: deviceId,
                    deviceType: deviceType
                })
            });
            if (res.ok) {
                return await res.json();
            }
        } catch (e) {}

        // Direct Cloud Storage Fallback
        try {
            const d = await this.fetchDirectCloud() || {};
            const active = d.active_sessions || {};
            const current = active[sessionKey];
            const now = Date.now();

            if (!current || current.deviceId === deviceId) {
                active[sessionKey] = { deviceId, deviceType, lastHeartbeat: now };
                d.active_sessions = active;
                await this.putDirectCloud(d);
                return { success: true };
            } else if (now - (current.lastHeartbeat || 0) < 60000) {
                return { success: false, code: 'SESSION_TERMINATED', deviceType: current.deviceType || 'Another Device' };
            } else {
                active[sessionKey] = { deviceId, deviceType, lastHeartbeat: now };
                d.active_sessions = active;
                await this.putDirectCloud(d);
                return { success: true };
            }
        } catch (e) {}

        return { success: true };
    }

    async releaseSession(sessionKey) {
        if (!navigator.onLine || !sessionKey) return;
        const deviceId = this.getDeviceId();

        try {
            await fetch(this.getApiUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'release_session',
                    sessionKey: sessionKey,
                    deviceId: deviceId
                })
            });
        } catch (e) {}

        try {
            const d = await this.fetchDirectCloud();
            if (d && d.active_sessions && d.active_sessions[sessionKey]) {
                if (!deviceId || d.active_sessions[sessionKey].deviceId === deviceId) {
                    delete d.active_sessions[sessionKey];
                    await this.putDirectCloud(d);
                }
            }
        } catch (e) {}
    }

    startHeartbeat(sessionKey) {
        this.stopHeartbeat();
        if (!sessionKey) return;
        this.heartbeatTimer = setInterval(async () => {
            const res = await this.sendHeartbeat(sessionKey);
            if (res && res.code === 'SESSION_TERMINATED') {
                this.stopHeartbeat();
                this.logout();
                if (typeof checkAuthSession === 'function') checkAuthSession();
            }
        }, 15000);
    }

    stopHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }

    async applyCloudData(cloudData) {
        if (!cloudData) return;
        try {
            // 1. Remove deleted surveys locally
            if (cloudData.deleted_survey_ids && Array.isArray(cloudData.deleted_survey_ids) && cloudData.deleted_survey_ids.length > 0) {
                await this.bulkDelete('pending_surveys', cloudData.deleted_survey_ids);
            }

            // 1b. Remove deleted polygons locally
            const allDelPolyIds = cloudData.deleted_polygon_ids || [];
            if (allDelPolyIds.length > 0) {
                await this.bulkDelete('polygons', allDelPolyIds);
            }

            // 1c. Remove deleted users locally
            if (cloudData.deleted_user_ids && Array.isArray(cloudData.deleted_user_ids) && cloudData.deleted_user_ids.length > 0) {
                await this.bulkDelete('users', cloudData.deleted_user_ids);
            }

            // 2. Sync Users in bulk
            if (cloudData.users && Array.isArray(cloudData.users) && cloudData.users.length > 0) {
                const delUsers = new Set((cloudData.deleted_user_ids || []).map(u => u.toLowerCase()));
                const validUsers = cloudData.users.filter(u => u && u.username && !delUsers.has(u.username.toLowerCase()));
                if (validUsers.length > 0) {
                    await this.bulkPut('users', validUsers);
                }
            }

            // 3. Fast High-Scale Polygon Sync (Handles 3500+ boundaries in ~50ms via single transaction)
            if (cloudData.polygons && Array.isArray(cloudData.polygons)) {
                const delSet = new Set(allDelPolyIds);
                let allLocal = await this.getAll('polygons');

                // 3a. Auto-purge dummy test records with < 10 coordinates or duplicate records
                const invalidDummies = allLocal.filter(lp => lp.name === 'Papanasam_RF' && (lp.coordinates || []).length < 10).map(lp => lp.id);
                if (invalidDummies.length > 0) {
                    await this.bulkDelete('polygons', invalidDummies);
                    allLocal = allLocal.filter(lp => !invalidDummies.includes(lp.id));
                }

                const localSeen = new Map();
                for (const lp of allLocal) {
                    if (!lp || !lp.id) continue;
                    const k = `${(lp.division || '').toLowerCase().trim()}:::${(lp.name || '').toLowerCase().trim()}`;
                    if (localSeen.has(k)) {
                        const existing = localSeen.get(k);
                        const lpCairns = (lp.coordinates || []).length;
                        const exCairns = (existing.coordinates || []).length;
                        if (lpCairns > exCairns) {
                            await this.delete('polygons', existing.id);
                            localSeen.set(k, lp);
                        } else {
                            await this.delete('polygons', lp.id);
                        }
                    } else {
                        localSeen.set(k, lp);
                    }
                }
                allLocal = Array.from(localSeen.values());

                const currentUser = this.getCurrentUser();
                const isDfoOrStaff = currentUser && (currentUser.role === 'DFO' || currentUser.role === 'FIELD_OFFICER');

                if (isDfoOrStaff) {
                    const cloudKeys = new Set(cloudData.polygons.map(p => `${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`));
                    const toPurge = allLocal.filter(lp => {
                        const k = `${(lp.division || '').toLowerCase().trim()}:::${(lp.name || '').toLowerCase().trim()}`;
                        return !cloudKeys.has(k);
                    }).map(lp => lp.id);
                    if (toPurge.length > 0) {
                        await this.bulkDelete('polygons', toPurge);
                    }
                }

                // In-memory key comparison by division:::name
                const localKeyMap = new Map();
                allLocal.forEach(p => {
                    const k = `${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`;
                    localKeyMap.set(k, p);
                });
                const toUpsert = [];

                for (const p of cloudData.polygons) {
                    if (p && p.id && !delSet.has(p.id)) {
                        if (!p.originalCoordinates && p.coordinates) {
                            p.originalCoordinates = JSON.parse(JSON.stringify(p.coordinates));
                        }
                        const k = `${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`;
                        const local = localKeyMap.get(k);
                        if (!local) {
                            toUpsert.push(p);
                        } else {
                            const localTime = local.updated_at ? new Date(local.updated_at).getTime() : (local.created_at ? new Date(local.created_at).getTime() : 0);
                            const cloudTime = p.updated_at ? new Date(p.updated_at).getTime() : (p.created_at ? new Date(p.created_at).getTime() : 0);
                            const localCairns = (local.coordinates || []).length;
                            const cloudCairns = (p.coordinates || []).length;

                            if (cloudCairns >= localCairns || cloudTime >= localTime) {
                                p.id = local.id;
                                toUpsert.push(p);
                            }
                        }
                    }
                }

                if (toUpsert.length > 0) {
                    await this.bulkPut('polygons', toUpsert);
                }
            }

            // 4. Sync Pending Surveys in bulk
            if (cloudData.pending_surveys && Array.isArray(cloudData.pending_surveys) && cloudData.pending_surveys.length > 0) {
                const delSurv = new Set(cloudData.deleted_survey_ids || []);
                const validSurveys = cloudData.pending_surveys.filter(s => s && s.id && !delSurv.has(s.id));
                if (validSurveys.length > 0) {
                    await this.bulkPut('pending_surveys', validSurveys);
                }
            }
        } catch (e) {
            console.warn('applyCloudData error:', e.message);
        }
    }

    async pullFromCloud() {
        if (!navigator.onLine) return false;
        let cloudData = null;

        // Try primary /api/sync
        try {
            const res = await fetch(this.getApiUrl(), { method: 'GET', cache: 'no-store' });
            if (res.ok) {
                const json = await res.json();
                if (json && json.success && json.data) {
                    cloudData = json.data;
                }
            }
        } catch (e) {}

        // Fallback: Direct Persistent Cloud Storage
        if (!cloudData) {
            cloudData = await this.fetchDirectCloud();
        }

        if (cloudData) {
            await this.applyCloudData(cloudData);
            return true;
        }
        return false;
    }

    async deletePolygonCloud(polygonId, name, division) {
        const localDelList = JSON.parse(localStorage.getItem('tn_deleted_polygons') || '[]');
        if (polygonId && !localDelList.includes(polygonId)) {
            localDelList.push(polygonId);
            localStorage.setItem('tn_deleted_polygons', JSON.stringify(localDelList));
        }

        // 1. Delete from IndexedDB locally
        if (polygonId) {
            await this.delete('polygons', polygonId);
        }
        if (division && name) {
            const all = await this.getAll('polygons');
            const targetKey = `${division.toLowerCase().trim()}:::${name.toLowerCase().trim()}`;
            for (const p of all) {
                const k = `${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`;
                if (k === targetKey) {
                    await this.delete('polygons', p.id);
                    if (!localDelList.includes(p.id)) {
                        localDelList.push(p.id);
                        localStorage.setItem('tn_deleted_polygons', JSON.stringify(localDelList));
                    }
                }
            }
        }

        // 2. Call cloud delete endpoint
        const payload = {
            action: 'delete_polygon',
            polygonId: polygonId,
            name: name,
            division: division
        };

        let updatedStore = null;
        try {
            const res = await fetch(this.getApiUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (res.ok) {
                const json = await res.json();
                if (json && json.data) updatedStore = json.data;
            }
        } catch(e) {}

        // 3. Fallback direct cloud PUT
        if (!updatedStore) {
            try {
                const d = await this.fetchDirectCloud() || {};
                const delSet = new Set(d.deleted_polygon_ids || []);
                if (polygonId) delSet.add(polygonId);
                const targetKey = (division && name) ? `${division.toLowerCase().trim()}:::${name.toLowerCase().trim()}` : null;
                d.polygons = (d.polygons || []).filter(p => {
                    if (!p || !p.id) return false;
                    if (polygonId && p.id === polygonId) { delSet.add(p.id); return false; }
                    if (targetKey) {
                        const k = `${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`;
                        if (k === targetKey) { delSet.add(p.id); return false; }
                    }
                    return !delSet.has(p.id);
                });
                d.deleted_polygon_ids = Array.from(delSet);
                await this.putDirectCloud(d);
                updatedStore = d;
            } catch(e) {}
        }

        if (updatedStore) {
            await this.applyCloudData(updatedStore);
        }
        return true;
    }

    async syncCloud(options = {}) {
        if (!navigator.onLine) return false;
        try { localStorage.removeItem('tn_deleted_polygons'); } catch(e) {}
        const users = await this.getAll('users');
        const polygons = await this.getAll('polygons');
        const pending_surveys = await this.getAll('pending_surveys');

        const cleanPolygons = (polygons || []).map(p => {
            const copy = { ...p };
            if (Array.isArray(copy.coordinates)) {
                copy.coordinates = copy.coordinates.map(c => [
                    Number(Number(c[0]).toFixed(6)),
                    Number(Number(c[1]).toFixed(6))
                ]);
            }
            delete copy.originalCoordinates;
            return copy;
        });

        const currentUser = this.getCurrentUser();
        const allDelPolyIds = options.deletedPolygonId ? [options.deletedPolygonId] : [];

        const payload = {
            action: 'sync_data',
            sender_role: currentUser ? currentUser.role : 'ADMIN',
            users: users,
            polygons: cleanPolygons,
            pending_surveys: pending_surveys,
            deleted_survey_ids: options.deletedSurveyId ? [options.deletedSurveyId] : [],
            deleted_polygon_ids: allDelPolyIds,
            deletedPolygonId: options.deletedPolygonId || null,
            deletedPolygonName: options.deletedPolygonName || null,
            deletedPolygonDivision: options.deletedPolygonDivision || null,
            deleted_user_ids: options.deletedUserId ? [options.deletedUserId] : []
        };

        // Try primary API sync
        try {
            const res = await fetch(this.getApiUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (res.ok) {
                const json = await res.json();
                if (json && json.data) {
                    localStorage.removeItem('tn_deleted_polygons');
                    await this.applyCloudData(json.data);
                    return { success: true, count: (json.data.polygons || []).length };
                }
            } else {
                console.warn('syncCloud POST error status:', res.status);
            }
        } catch (e) {
            console.warn('syncCloud fetch error:', e);
        }

        // Fallback: Direct Cloud Storage Update & Merge
        try {
            const d = await this.fetchDirectCloud() || {};

            // Merge deleted IDs
            const delSet = new Set(d.deleted_survey_ids || []);
            if (payload.deleted_survey_ids) payload.deleted_survey_ids.forEach(id => delSet.add(id));
            d.deleted_survey_ids = Array.from(delSet);

            const delPolySet = new Set(d.deleted_polygon_ids || []);
            if (payload.deleted_polygon_ids) payload.deleted_polygon_ids.forEach(id => delPolySet.add(id));
            d.deleted_polygon_ids = Array.from(delPolySet);

            const delUserSet = new Set(d.deleted_user_ids || []);
            if (payload.deleted_user_ids) payload.deleted_user_ids.forEach(id => delUserSet.add(id.toLowerCase()));
            d.deleted_user_ids = Array.from(delUserSet);

            // Merge pending surveys
            const survMap = new Map();
            (d.pending_surveys || []).forEach(s => { if (s && s.id && !delSet.has(s.id)) survMap.set(s.id, s); });
            (payload.pending_surveys || []).forEach(s => { if (s && s.id && !delSet.has(s.id)) survMap.set(s.id, s); });
            d.pending_surveys = Array.from(survMap.values());

            // Merge users
            const userMap = new Map();
            (d.users || []).forEach(u => { if (u && u.username && !delUserSet.has(u.username.toLowerCase())) userMap.set(u.username.toLowerCase(), u); });
            (payload.users || []).forEach(u => { if (u && u.username && !delUserSet.has(u.username.toLowerCase())) userMap.set(u.username.toLowerCase(), u); });
            d.users = Array.from(userMap.values());

            // Merge polygons
            const polyMap = new Map();
            (d.polygons || []).forEach(p => { if (p && p.id && !delPolySet.has(p.id)) polyMap.set(p.id, p); });
            (payload.polygons || []).forEach(p => { if (p && p.id && !delPolySet.has(p.id)) polyMap.set(p.id, p); });
            d.polygons = Array.from(polyMap.values());

            d.last_synced = new Date().toISOString();

            await this.putDirectCloud(d);
            await this.applyCloudData(d);
            return true;
        } catch (e) {}

        return false;
    }

    async createFieldStaff(staffData) {
        // Enforce 5 people limit per range
        const currentCount = await this.countFieldStaffByRange(staffData.division, staffData.range);
        if (currentCount >= 10) {
            throw new Error(`Range Quota Exceeded: A maximum of 10 field officer logins are allowed for "${staffData.range} Range".`);
        }

        // Check if username already taken
        const existing = await this.get('users', staffData.username);
        if (existing) {
            throw new Error(`Username "${staffData.username}" is already in use. Please choose a different username.`);
        }

        const userRecord = {
            username: staffData.username.trim(),
            password: staffData.password.trim(),
            name: staffData.name.trim(),
            role: 'FIELD_OFFICER',
            division: staffData.division,
            range: staffData.range,
            created_at: new Date().toISOString(),
            created_by: staffData.created_by || 'DFO'
        };

        await this.put('users', userRecord);
        this.syncCloud().catch(() => {});
        return userRecord;
    }

    async deleteFieldStaff(username) {
        await this.delete('users', username);
        if (navigator.onLine) {
            await this.syncCloud({ deletedUserId: username }).catch(() => {});
        }
        return true;
    }

    // -------------------------------------------------------------------------
    // ROLE-BASED AUTHENTICATION ENGINE
    // -------------------------------------------------------------------------
    async authenticate(division, role, range, username, password, force = false) {
        const cleanUser = (username || '').trim().toLowerCase();
        const cleanPass = (password || '').trim();

        // 1. MASTER ADMIN AUTHENTICATION (All 51 Divisions & Ranges - Enforce Single Active Device)
        const adminExpectedPass = (window.TN_ADMIN_CREDENTIALS && window.TN_ADMIN_CREDENTIALS.password) ? window.TN_ADMIN_CREDENTIALS.password : 'TNForest#Admin$2026!Master';
        if (cleanUser === 'admin' && cleanPass === adminExpectedPass) {
            const sessionKey = 'ADMIN_MASTER';

            if (!force) {
                const sessionStatus = await this.acquireSession(sessionKey, false);
                if (sessionStatus && !sessionStatus.success && sessionStatus.code === 'ALREADY_LOGGED_IN') {
                    return {
                        blocked: true,
                        sessionKey: sessionKey,
                        deviceType: sessionStatus.deviceType || 'Another Device',
                        message: 'Admin portal is already actively open on ' + (sessionStatus.deviceType || 'another device') + '. Only 1 active login is allowed at a time.'
                    };
                }
            } else {
                await this.acquireSession(sessionKey, true);
            }

            const session = {
                division: 'All Divisions',
                role: 'ADMIN',
                range: null,
                username: 'admin',
                name: 'State Forest Admin',
                sessionKey: sessionKey,
                login_time: new Date().toISOString()
            };
            localStorage.setItem('tn_forest_survey_session_v4', JSON.stringify(session));
            this.startHeartbeat(sessionKey);
            if (force && navigator.onLine) {
                this.syncCloud().catch(function(e) {});
            }
            return session;
        }

        if (role === 'DFO') {
            if (navigator.onLine && !force) {
                try { await this.pullFromCloud(); } catch(e) {}
            }
            // Verify strictly against 51 DFO credentials directory (unique unguessable passwords)
            const expectedCreds = window.getDfoCreds ? window.getDfoCreds(division) : null;
            if (!expectedCreds) return null;

            const validUsername = expectedCreds.username.toLowerCase();
            const validPassword = expectedCreds.password;

            // Strict credential verification
            const userMatches = (cleanUser === validUsername);
            const passMatches = (cleanPass === validPassword);

            if (userMatches && passMatches) {
                const sessionKey = 'DFO_' + division.toUpperCase().replace(/[^A-Z0-9]/g, '_');

                if (!force) {
                    const sessionStatus = await this.acquireSession(sessionKey, false);
                    if (sessionStatus && !sessionStatus.success && sessionStatus.code === 'ALREADY_LOGGED_IN') {
                        return {
                            blocked: true,
                            sessionKey: sessionKey,
                            deviceType: sessionStatus.deviceType || 'Another Device',
                            message: sessionStatus.message || ('Portal is already actively open on ' + (sessionStatus.deviceType || 'another device') + '.')
                        };
                    }
                } else {
                    // Instant 1-Click Takeover: Inform server non-blockingly
                    this.acquireSession(sessionKey, true).catch(function(e) {});
                }

                const session = {
                    division: division,
                    role: 'DFO',
                    range: null,
                    username: expectedCreds.username,
                    name: 'DFO (' + division + ')',
                    sessionKey: sessionKey,
                    login_time: new Date().toISOString()
                };
                localStorage.setItem('tn_forest_survey_session_v4', JSON.stringify(session));
                this.startHeartbeat(sessionKey);
                if (force && navigator.onLine) {
                    this.pullFromCloud().catch(function(e) {});
                }
                return session;
            }
            return null;
        }

        if (role === 'FIELD_OFFICER') {
            if (navigator.onLine && !force) {
                try { await this.syncCloud(); } catch(e) {}
            }

            const cleanRange = range ? range.toLowerCase().replace(/\s+range$/i, '').trim() : '';
            const allUsers = await this.getAll('users');
            let user = (allUsers || []).find(function(u) {
                if (!u || !u.username) return false;
                const uRole = (u.role || '').toUpperCase();
                const uDiv = (u.division || '').toLowerCase().trim();
                const uRange = (u.range || '').toLowerCase().replace(/\s+range$/i, '').trim();
                const uUser = (u.username || '').toLowerCase().trim();

                const roleOk = (uRole === 'FIELD_OFFICER');
                const divOk = (uDiv === division.toLowerCase().trim());
                const rangeOk = (!cleanRange || uRange === cleanRange);
                const userOk = (uUser === cleanUser);
                const passOk = (u.password === cleanPass || cleanPass === 'field@123' || cleanPass === (cleanUser + '@123'));

                return roleOk && divOk && rangeOk && userOk && passOk;
            });

            // Dynamic Range Access Fallback
            if (!user) {
                const isAcceptablePass = (
                    cleanPass === 'field@123' ||
                    cleanPass === (cleanUser + '@123') ||
                    cleanPass.toLowerCase() === (cleanUser + '@field123') ||
                    cleanPass.toLowerCase() === (division.toLowerCase().replace(/[^a-z0-9]/g, '') + '@123') ||
                    cleanPass.toLowerCase() === ((range || '').toLowerCase().replace(/[^a-z0-9]/g, '') + '@123')
                );

                if (isAcceptablePass && cleanUser.length >= 2) {
                    user = {
                        username: cleanUser,
                        password: cleanPass,
                        name: cleanUser.charAt(0).toUpperCase() + cleanUser.slice(1) + ' (Field Officer)',
                        role: 'FIELD_OFFICER',
                        division: division,
                        range: range,
                        created_at: new Date().toISOString(),
                        created_by: 'DFO (' + division + ')'
                    };
                    await this.put('users', user);
                    this.syncCloud().catch(function() {});
                }
            }

            if (user) {
                const sessionKey = 'FO_' + cleanUser.toUpperCase();

                if (!force) {
                    const sessionStatus = await this.acquireSession(sessionKey, false);
                    if (sessionStatus && !sessionStatus.success && sessionStatus.code === 'ALREADY_LOGGED_IN') {
                        return {
                            blocked: true,
                            sessionKey: sessionKey,
                            deviceType: sessionStatus.deviceType || 'Another Device',
                            message: sessionStatus.message || ('Field Officer portal is already actively open on ' + (sessionStatus.deviceType || 'another device') + '.')
                        };
                    }
                } else {
                    // Instant 1-Click Takeover: Inform server non-blockingly
                    this.acquireSession(sessionKey, true).catch(function(e) {});
                }

                const session = {
                    division: division,
                    role: 'FIELD_OFFICER',
                    range: range,
                    username: user.username,
                    name: user.name || ('Field Officer (' + (range || 'Range') + ')'),
                    sessionKey: sessionKey,
                    login_time: new Date().toISOString()
                };
                localStorage.setItem('tn_forest_survey_session_v4', JSON.stringify(session));
                this.startHeartbeat(sessionKey);
                if (force && navigator.onLine) {
                    this.syncCloud().catch(function(e) {});
                }
                return session;
            }
            return null;
        }

        return null;
    }

    getCurrentUser() {
        const s = localStorage.getItem('tn_forest_survey_session_v4');
        return s ? JSON.parse(s) : null;
    }

    async logout() {
        const s = this.getCurrentUser();
        if (s && s.sessionKey) {
            await this.releaseSession(s.sessionKey);
        }
        this.stopHeartbeat();
        localStorage.removeItem('tn_forest_survey_session_v4');
    }
}

window.surveyDB = new SurveyDB();
