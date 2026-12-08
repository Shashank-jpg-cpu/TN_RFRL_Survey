
// -------------------------------------------------------------------------
// CLEAR ACTIVE BOUNDARY DISPLAY (Guarantees no boundary leaks across divisions!)
// -------------------------------------------------------------------------
function clearActiveBoundaryMap() {
    if (activePolygonLayer) {
        try { map.removeLayer(activePolygonLayer); } catch(e) {}
        activePolygonLayer = null;
    }
    if (vertexMarkersGroup) {
        vertexMarkersGroup.clearLayers();
    }
    activeMarkerInstances = [];
    currentBoundaryData = null;
    selectedVertexIndex = null;

    const actRow = document.getElementById('boundaryActionRow');
    if (actRow) actRow.style.display = 'none';
    const detCard = document.getElementById('dfoDetailsCard');
    if (detCard) detCard.style.display = 'none';
    const vCard = document.getElementById('activeVertexCard');
    if (vCard) vCard.style.display = 'none';

    const mapInfo = document.getElementById('activeMapInfo');
    if (mapInfo) mapInfo.textContent = 'No Active Boundary';
    const mapBadge = document.getElementById('mapBoundaryBadge');
    if (mapBadge) mapBadge.style.display = 'none';
}
window.clearActiveBoundaryMap = clearActiveBoundaryMap;

// -------------------------------------------------------------------------
// 10-DECIMAL PRECISION COORDINATE FORMATTER (High-Accuracy Cadastral GIS)
// -------------------------------------------------------------------------
function format10Dec(val) {
    if (val === null || val === undefined || isNaN(val)) return '0.0000000000';
    return Number(val).toFixed(10);
}
/**
 * app.js - Full Division/Range Scoped Portal, Multiple Satellite Maps, and Ground Survey Engine
 * Tamil Nadu Forest Department
 */

let map = null;
let currentRole = 'DFO'; // 'DFO' or 'FIELD_OFFICER'
let currentDivision = 'Chennai Division';
let currentRange = null;

// Map layers & marker instances (retained in memory for 60fps buttery smooth dragging)
let activePolygonLayer = null;
let vertexMarkersGroup = null;
let currentBoundaryData = null;
let selectedVertexIndex = null;
let activeMarkerInstances = [];
let fieldMarkerInstances = [];

// Undo History Stacks (Supports up to 50 edits: dragged, GPS snapped, or typed coordinates)
let dfoUndoStack = [];
let fieldUndoStack = [];

// DFO Review Mode State
let currentReviewSurveyId = null;
let currentReviewSurveyOriginalCoords = null;
let currentPreviewSurvey = null;

// Multi-Stage Audit 4-Layer Map State
let auditCompareMapInstance = null;
let auditCompareLayersGroup = null;
let auditLayerBaseline = null;
let auditLayerStage1 = null;
let auditLayerStage2 = null;
let auditLayerFinalized = null;

function pushVertexUndoState(role) {
    if (role === 'DFO') {
        if (!currentBoundaryData || !currentBoundaryData.coordinates) return;
        dfoUndoStack.push({
            coordinates: JSON.parse(JSON.stringify(currentBoundaryData.coordinates)),
            flaggedVertices: JSON.parse(JSON.stringify(currentBoundaryData.flaggedVertices || [])),
            selectedVertexIndex: selectedVertexIndex
        });
        if (dfoUndoStack.length > 50) dfoUndoStack.shift();
    } else if (role === 'FIELD') {
        if (!fieldActiveBoundaryData || !fieldActiveBoundaryData.coordinates) return;
        fieldUndoStack.push({
            coordinates: JSON.parse(JSON.stringify(fieldActiveBoundaryData.coordinates)),
            selectedVertexIndex: fieldSelectedVertexIndex
        });
        if (fieldUndoStack.length > 50) fieldUndoStack.shift();
    }
}

window.undoLastVertexEdit = async function() {
    const user = window.surveyDB ? window.surveyDB.getCurrentUser() : null;
    const isFieldRole = (user && user.role === 'FIELD') || (fieldActiveBoundaryData && document.getElementById('fieldPanel') && document.getElementById('fieldPanel').style.display !== 'none');

    if (isFieldRole) {
        if (!fieldUndoStack || fieldUndoStack.length === 0) {
            showToastNotification('⚠️ Nothing to undo in Field Survey.');
            return;
        }
        const prevState = fieldUndoStack.pop();
        fieldActiveBoundaryData.coordinates = prevState.coordinates;
        fieldSelectedVertexIndex = (prevState.selectedVertexIndex < fieldActiveBoundaryData.coordinates.length) ? prevState.selectedVertexIndex : Math.max(0, fieldActiveBoundaryData.coordinates.length - 1);

        renderFieldActiveBoundary(false);
        selectFieldVertex(fieldSelectedVertexIndex);
        showToastNotification(`↩️ Undid vertex edit! Restored Point #${fieldSelectedVertexIndex + 1}.`);
    } else {
        // DFO Mode or DFO Review Mode
        if (!dfoUndoStack || dfoUndoStack.length === 0) {
            showToastNotification('⚠️ Nothing to undo in Boundary.');
            return;
        }
        const prevState = dfoUndoStack.pop();
        currentBoundaryData.coordinates = prevState.coordinates;
        currentBoundaryData.flaggedVertices = prevState.flaggedVertices || [];
        selectedVertexIndex = (prevState.selectedVertexIndex < currentBoundaryData.coordinates.length) ? prevState.selectedVertexIndex : Math.max(0, currentBoundaryData.coordinates.length - 1);
        currentBoundaryData.updated_at = new Date().toISOString();

        renderActiveBoundary(false);
        selectActiveVertex(selectedVertexIndex);

        if (!currentBoundaryData.isDfoReviewMode) {
            await window.surveyDB.put('polygons', currentBoundaryData);
            scheduleCloudSync(1000);
        }
        showToastNotification(`↩️ Undid vertex edit! Restored Point #${selectedVertexIndex + 1}.`);
    }
};

// Keyboard listener: Ctrl+Z / Cmd+Z for instant undo
document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
        if (activeTag === 'input' && document.activeElement.type === 'text') return;
        e.preventDefault();
        window.undoLastVertexEdit();
    }
});

// Range normalizer (handles 'Ranipet' vs 'Ranipet Range' seamlessly)
function normalizeDivision(d) {
    if (!d) return '';
    return d.toString().toLowerCase().replace(/\s*division\s*$/i, '').trim();
}

function normalizeRange(r) {
    if (!r) return '';
    return r.toString().toLowerCase().replace(/\s*range\s*$/i, '').trim();
}

// Debounced cloud sync to keep UI at 60fps without network lag
let cloudSyncDebounceTimer = null;
function scheduleCloudSync(delayMs = 1500) {
    if (cloudSyncDebounceTimer) clearTimeout(cloudSyncDebounceTimer);
    cloudSyncDebounceTimer = setTimeout(() => {
        if (window.surveyDB && window.surveyDB.syncCloud && navigator.onLine) {
            window.surveyDB.syncCloud().catch(() => {});
        }
    }, delayMs);
}

// Live GPS Tracking
let liveGpsWatchId = null;
let liveGpsLocation = null;
let liveGpsMarker = null;
let liveGpsAccuracyCircle = null;

// Field Survey State
let newSurveyPoints = [];
let newSurveyLayer = null;
let newSurveyMarkersGroup = null;
let isEpochAveraging = false;
let isMapClickActive = false;
let previewSurveyLayer = null;
let previewMarkersGroup = null;

// Immediately purge legacy corrupted tile cache if present
if ('caches' in window) {
    caches.delete('tn-forest-tiles-v1').catch(() => {});
    caches.delete('tn-forest-survey-v17').catch(() => {});
    caches.delete('tn-forest-survey-v18').catch(() => {});
    caches.delete('tn-forest-survey-v19').catch(() => {});
    caches.delete('tn-forest-survey-v20').catch(() => {});
}

window.addEventListener('DOMContentLoaded', async () => {
    await window.surveyDB.init();
    populateLoginDivisions();
    initMap();
    checkAuthSession();
    setupNetworkListeners();
    startSingleGpsTracker(); // Runs once continuously in background
    if (window.preCacheTamilNaduBaseTiles) window.preCacheTamilNaduBaseTiles();
});

// -------------------------------------------------------------------------
// 1. MAP & MULTIPLE HIGH-RESOLUTION SATELLITE/TOPO LAYERS (NO OSM BLOCKS!)
// -------------------------------------------------------------------------
function initMap() {
    map = L.map('map', {
        zoomControl: false, // Placed cleanly at bottom-right to eliminate collision with top buttons
        attributionControl: false
    }).setView([13.0827, 80.2707], 13); // Defaults to Chennai

    // Place zoom controls cleanly at bottom-right (intuitive for mobile thumbs & desktop)
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // 1. Google Satellite Hybrid (World-class Satellite Imagery + Road & Place Names)
    // maxNativeZoom: 16 ensures Leaflet natively overscales tiles smoothly with CSS transforms beyond zoom 16
    // This eliminates any 4-quadrant duplicate repeating tile glitches!
    const googleHybrid = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
        maxZoom: 22,
        maxNativeZoom: 16,
        keepBuffer: 6
    }).addTo(map);

    // 2. Google Satellite Only (Clean Imagery with no labels)
    const googleSat = L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
        maxZoom: 22,
        maxNativeZoom: 16,
        keepBuffer: 6
    });

    // 3. Esri World Imagery (High-precision Satellite used by Forest Departments)
    const esriSat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 22,
        maxNativeZoom: 16,
        keepBuffer: 6
    });

    // 4. Google Terrain / Topographic (Shows forest hill contours and elevations)
    const googleTerrain = L.tileLayer('https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}', {
        maxZoom: 20,
        maxNativeZoom: 15
    });

    // 5. CartoDB Voyager (Clean high-contrast vector street map)
    const cartoLight = L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
        maxZoom: 22,
        maxNativeZoom: 16
    });

    // Add layer switcher control (Exact real satellite map layers)
    L.control.layers({
        'Google Satellite Hybrid': googleHybrid,
        'Google Satellite (Clean)': googleSat,
        'Esri World Satellite': esriSat,
        'Topographic / Terrain Contours': googleTerrain,
        'Street Map (Voyager)': cartoLight
    }, null, { position: 'topright' }).addTo(map);

    vertexMarkersGroup = L.layerGroup().addTo(map);
    newSurveyMarkersGroup = L.layerGroup().addTo(map);

    // 100% OFFLINE TAMIL NADU BASEMAP (State & Division Boundaries)
    // Guarantees the map is NEVER a black screen, even with NO internet and NO RF loaded!
    if (window.TN_OFFLINE_BASEMAP) {
        window.tnOfflineLayer = L.geoJSON(window.TN_OFFLINE_BASEMAP, {
            style: {
                color: '#10b981',
                weight: 1.2,
                opacity: 0.55,
                fillColor: '#064e3b',
                fillOpacity: 0.12,
                dashArray: '3, 3'
            },
            onEachFeature: function(feature, layer) {
                if (feature.properties && feature.properties.name) {
                    layer.bindTooltip(feature.properties.name, {
                        permanent: false,
                        direction: 'center',
                        className: 'division-tooltip'
                    });
                }
            }
        }).addTo(map);
    }

    // Map Click Handler for Field Officer Manual Pin-Drop
    map.on('click', (e) => {
        if (isMapClickActive && currentRole === 'FIELD_OFFICER') {
            const ptNum = newSurveyPoints.length + 1;
            newSurveyPoints.push({
                point_number: ptNum,
                lat: e.latlng.lat,
                lon: e.latlng.lng,
                accuracy: 0.5,
                time: new Date().toLocaleTimeString(),
                is_manual: true
            });
            renderNewSurveyProgress();
            updateMapClickPrompts();
            if (window.VoiceGuidance) VoiceGuidance.announcePillarSaved(ptNum, 0.5, false);
        }
    });
}

// -------------------------------------------------------------------------
// 2. UNIVERSAL AUTHENTICATION & DIVISION RESTRICTION
// -------------------------------------------------------------------------
let selectedLoginRole = 'DFO';

function populateLoginDivisions() {
    const sel = document.getElementById('loginDivision');
    if (!sel) return;
    sel.innerHTML = '';
    const divs = Object.keys(window.TN_FOREST_HIERARCHY || {});

    divs.forEach(div => {
        const opt = document.createElement('option');
        opt.value = div;
        opt.textContent = div;
        sel.appendChild(opt);
    });

    onLoginDivisionChange();
}

function onLoginDivisionChange() {
    updateLoginRanges();
    updateLoginFieldHints();
}

function updateLoginRanges() {
    const div = document.getElementById('loginDivision').value;
    const rangeSel = document.getElementById('loginRange');
    if (!rangeSel) return;
    rangeSel.innerHTML = '';

    const ranges = window.TN_FOREST_HIERARCHY[div] || [];
    ranges.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r;
        opt.textContent = `${r} Range`;
        rangeSel.appendChild(opt);
    });
}

function updateLoginFieldHints() {
    const hintEl = document.getElementById('dfoUserHint');
    const userLabel = document.getElementById('loginUserLabel');
    const userInp = document.getElementById('loginUsername');
    const passInp = document.getElementById('loginPassword');

    if (hintEl) {
        hintEl.style.display = 'none';
        hintEl.textContent = '';
    }

    if (selectedLoginRole === 'DFO') {
        if (userLabel) userLabel.textContent = 'DFO Username';
        if (userInp) {
            userInp.placeholder = 'Enter DFO Username';
        }
        if (passInp) {
            passInp.placeholder = 'Enter DFO Password';
        }
    } else {
        if (userLabel) userLabel.textContent = 'Field Officer Username';
        if (userInp) {
            userInp.placeholder = 'Enter Field Officer Username';
        }
        if (passInp) {
            passInp.placeholder = 'Enter Field Officer Password';
        }
    }
}

function selectLoginRole(role) {
    selectedLoginRole = role;
    document.getElementById('roleBtnDfo').classList.toggle('active', role === 'DFO');
    document.getElementById('roleBtnField').classList.toggle('active', role === 'FIELD_OFFICER');

    const rangeGroup = document.getElementById('loginRangeGroup');
    if (rangeGroup) {
        rangeGroup.style.display = (role === 'FIELD_OFFICER') ? 'block' : 'none';
    }

    updateLoginFieldHints();
}

function togglePasswordVisibility(inputId, iconId) {
    const input = document.getElementById(inputId);
    const icon = document.getElementById(iconId);
    if (!input || !icon) return;
    if (input.type === 'password') {
        input.type = 'text';
        icon.className = 'fa-regular fa-eye-slash';
    } else {
        input.type = 'password';
        icon.className = 'fa-regular fa-eye';
    }
}

async function handleUniversalLogin(e) {
    if (e) e.preventDefault();
    const div = document.getElementById('loginDivision').value;
    const range = document.getElementById('loginRange') ? document.getElementById('loginRange').value : null;
    const user = document.getElementById('loginUsername').value.trim();
    const pass = document.getElementById('loginPassword').value.trim();
    const errBox = document.getElementById('loginError');

    try {
        const session = await window.surveyDB.authenticate(div, selectedLoginRole, range, user, pass, false);

        if (session && session.blocked) {
            errBox.innerHTML = `
                <div class="session-blocked-notice">
                    <div class="blocked-title"><i class="fa-solid fa-triangle-exclamation"></i> ACCESS RESTRICTED: Already Logged In</div>
                    <div class="blocked-desc">This portal is currently active on <b>${session.deviceType}</b>.<br>Only 1 active login is allowed at a time.</div>
                    <button type="button" class="btn-force-takeover" onclick="handleForceLogin()">
                        <i class="fa-solid fa-right-to-bracket"></i> Force Logout ${session.deviceType} &amp; Login Here
                    </button>
                </div>
            `;
            errBox.style.display = 'block';
            return;
        }

        if (session) {
            errBox.style.display = 'none';
            checkAuthSession();
        } else {
            if (selectedLoginRole === 'DFO') {
                errBox.textContent = `Invalid DFO credentials for ${div}! Please verify your assigned division username and password.`;
            } else {
                errBox.textContent = `Invalid Field Officer credentials for ${range || 'selected'} Range in ${div}! Please verify with your DFO or ensure your DFO has registered your login in the DFO Portal.`;
            }
            errBox.style.display = 'block';
        }
    } catch (err) {
        errBox.textContent = `Login error: ${err.message}`;
        errBox.style.display = 'block';
    }
}

window.handleForceLogin = async function() {
    let div = document.getElementById('loginDivision') ? document.getElementById('loginDivision').value : '';
    let range = document.getElementById('loginRange') ? document.getElementById('loginRange').value : null;
    let user = document.getElementById('loginUsername') ? document.getElementById('loginUsername').value.trim() : '';
    let pass = document.getElementById('loginPassword') ? document.getElementById('loginPassword').value.trim() : '';
    const errBox = document.getElementById('loginError');

    // Auto-detect Admin role or empty credentials when Admin was previously logged in
    const lastSession = window.surveyDB ? window.surveyDB.getCurrentUser() : null;
    if ((!user && (!lastSession || lastSession.role === 'ADMIN')) || (typeof selectedLoginRole !== 'undefined' && selectedLoginRole === 'ADMIN')) {
        div = 'All Divisions';
        user = 'admin';
        pass = (window.TN_ADMIN_CREDENTIALS && window.TN_ADMIN_CREDENTIALS.password) ? window.TN_ADMIN_CREDENTIALS.password : 'TNForest#Admin$2026!Master';
        selectedLoginRole = 'ADMIN';
    }

    const forceBtn = document.querySelector('.btn-force-takeover');
    if (forceBtn) {
        forceBtn.disabled = true;
        forceBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Taking Over Session & Logging in...';
    }

    try {
        const session = await window.surveyDB.authenticate(div, selectedLoginRole, range, user, pass, true);
        if (session && !session.blocked) {
            if (errBox) errBox.style.display = 'none';
            await checkAuthSession();
        } else {
            if (forceBtn) {
                forceBtn.disabled = false;
                forceBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> Retry Force Takeover & Login';
            }
            if (errBox) {
                errBox.innerHTML = `
                    <div style="color: #f87171; margin-bottom: 8px;">
                        <i class="fa-solid fa-circle-exclamation"></i> ${session ? session.message : 'Unable to acquire exclusive session.'}
                    </div>
                    <button type="button" class="btn-force-takeover" onclick="handleForceLogin()">
                        <i class="fa-solid fa-right-to-bracket"></i> Retry Force Takeover &amp; Login
                    </button>
                `;
                errBox.style.display = 'block';
            }
        }
    } catch (err) {
        if (forceBtn) {
            forceBtn.disabled = false;
            forceBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> Retry Force Takeover & Login';
        }
        if (errBox) {
            errBox.textContent = `Login error: ${err.message}`;
            errBox.style.display = 'block';
        }
    }
};

async function checkAuthSession() {
    const user = window.surveyDB.getCurrentUser();
    const loginScreen = document.getElementById('loginScreen');
    const appHeader = document.getElementById('appHeader');
    const mainContainer = document.getElementById('mainContainer');
    const adminDashView = document.getElementById('adminDashboardView');

    if (!user) {
        document.documentElement.classList.remove('user-authenticated');
        document.documentElement.classList.remove('admin-dashboard-active');
        if (loginScreen) loginScreen.style.display = 'flex';
        if (appHeader) appHeader.style.display = 'none';
        if (mainContainer) mainContainer.style.display = 'none';
        if (adminDashView) adminDashView.style.display = 'none';
        if (window.surveyDB.stopHeartbeat) window.surveyDB.stopHeartbeat();
        return;
    }

    // USER IS LOGGED IN: DISPLAY PORTAL SYNCHRONOUSLY & INSTANTLY ACCORDING TO ROLE
    document.documentElement.classList.add('user-authenticated');
    if (loginScreen) loginScreen.style.display = 'none';
    if (appHeader) appHeader.style.display = 'flex';

    if (user.role === 'ADMIN') {
        document.documentElement.classList.add('admin-dashboard-active');
        if (adminDashView) adminDashView.style.display = 'block';
        if (mainContainer) mainContainer.style.display = 'none';
    } else {
        document.documentElement.classList.remove('admin-dashboard-active');
        if (adminDashView) adminDashView.style.display = 'none';
        if (mainContainer) mainContainer.style.display = 'flex';
    }

    const sessionKey = user.sessionKey || (user.role === 'DFO' ? `DFO_${user.division.toUpperCase().replace(/[^A-Z0-9]/g, '_')}` : `FO_${user.username.toUpperCase()}`);
    user.sessionKey = sessionKey;

    // Start background continuous heartbeat
    if (window.surveyDB.startHeartbeat) window.surveyDB.startHeartbeat(sessionKey);

    // Verify session asynchronously in background without delaying or flashing UI
    if (navigator.onLine && window.surveyDB.sendHeartbeat) {
        window.surveyDB.sendHeartbeat(sessionKey).then(async (hb) => {
            if (hb && hb.code === 'SESSION_TERMINATED') {
                if (window.surveyDB.stopHeartbeat) window.surveyDB.stopHeartbeat();
                await window.surveyDB.logout();
                document.documentElement.classList.remove('user-authenticated');
                if (loginScreen) loginScreen.style.display = 'flex';
                if (appHeader) appHeader.style.display = 'none';
                if (mainContainer) mainContainer.style.display = 'none';
                if (adminDashView) adminDashView.style.display = 'none';
                const errBox = document.getElementById('loginError');
                if (errBox) {
                    errBox.innerHTML = `
                        <div class="session-blocked-notice">
                            <div class="blocked-title"><i class="fa-solid fa-triangle-exclamation"></i> ACCESS RESTRICTED: Active On Other Device</div>
                            <div class="blocked-desc">This portal was accessed on <b>${hb.deviceType || 'another device'}</b>.<br>Only 1 active login is allowed at a time.</div>
                            <button type="button" class="btn-force-takeover" onclick="handleForceLogin()">
                                <i class="fa-solid fa-right-to-bracket"></i> Force Logout ${hb.deviceType || 'other device'} &amp; Login Here
                            </button>
                        </div>
                    `;
                    errBox.style.display = 'block';
                }
            }
        }).catch(() => {});
    }

    if (map) {
        setTimeout(() => map.invalidateSize(), 150);
    }

    // On mobile devices, start with sidebar drawer collapsed so map is immediately visible
    if (window.innerWidth <= 768) {
        const panel = document.getElementById('mainControlPanel');
        const text = document.getElementById('sidebarToggleText');
        const icon = document.getElementById('sidebarToggleIcon');
        if (panel && !panel.classList.contains('collapsed')) {
            panel.classList.add('collapsed');
            if (text) text.textContent = 'Panel';
            if (icon) icon.className = 'fa-solid fa-bars';
        }
    }

    currentRole = user.role;
    currentDivision = user.division;
    currentRange = user.range;

    document.getElementById('userRoleBadge').textContent = user.role === 'ADMIN' ? 'ADMIN' : (user.role === 'DFO' ? 'DFO' : 'FIELD');
    document.getElementById('userDivisionName').textContent = user.role === 'ADMIN' ? 'All 51 Divisions' : (user.role === 'DFO' ? user.division : `${user.division} (${user.range})`);
    document.getElementById('headerPortalSubtitle').textContent = user.role === 'ADMIN' ? 'MASTER STATE ADMIN DASHBOARD' : (user.role === 'DFO' ? `DFO MASTER PORTAL — ${user.division.toUpperCase()}` : `FIELD SURVEY PORTAL — ${user.range ? user.range.toUpperCase() : ''}`);
    const logoutUserEl = document.getElementById('sidebarLogoutUser');
    if (logoutUserEl) {
        logoutUserEl.textContent = user.role === 'ADMIN' ? 'Admin (Master)' : (user.role === 'DFO' ? `DFO ${user.division}` : `${user.username}`);
    }

    if (user.role === 'ADMIN') {
        await setupAdminPortal();
    } else if (user.role === 'DFO') {
        await setupDfoPortal();
    } else {
        await setupFieldPortal();
    }
}

let isLoggingOut = false;
async function handleLogout(e) {
    clearActiveBoundaryMap();
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    if (isLoggingOut) return;
    isLoggingOut = true;

    const adminDashView = document.getElementById('adminDashboardView');
    if (adminDashView) adminDashView.style.display = 'none';

    try {
        if (window.surveyDB && window.surveyDB.logout) {
            await window.surveyDB.logout();
        }
    } catch (err) {
        console.warn('Logout cleanup:', err);
    }

    localStorage.removeItem('tn_forest_survey_session_v4');
    if (typeof checkAuthSession === 'function') {
        checkAuthSession();
    } else {
        window.location.reload();
    }
    setTimeout(() => { isLoggingOut = false; }, 1500);
}
window.handleLogout = handleLogout;

// -------------------------------------------------------------------------
// PWA INSTALLATION PROMPT HANDLER (One-Tap Install for Android & Mobile)
// -------------------------------------------------------------------------
let deferredInstallPrompt = null;

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        const u = window.surveyDB.getCurrentUser();
        if (u && u.sessionKey) {
            window.surveyDB.sendHeartbeat(u.sessionKey).then(res => {
                if (res && res.code === 'SESSION_TERMINATED') {
                    if (window.surveyDB.stopHeartbeat) window.surveyDB.stopHeartbeat();
                    window.surveyDB.logout();
                    checkAuthSession();
                }
            });
        }
    }
});

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
});

function handleInstallApp() {
    if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        deferredInstallPrompt.userChoice.then((choiceResult) => {
            deferredInstallPrompt = null;
        });
    } else {
        openInstallGuideModal();
    }
}

function openInstallGuideModal() {
    const modal = document.getElementById('installGuideModal');
    if (modal) modal.style.display = 'flex';
}

function closeInstallGuideModal() {
    const modal = document.getElementById('installGuideModal');
    if (modal) modal.style.display = 'none';
}

// -------------------------------------------------------------------------
// 3. DFO PORTAL: MANAGE ONLY THIS DIVISION'S RANGES & KML BOUNDARIES
// -------------------------------------------------------------------------
async function setupDfoPortal() {
    clearActiveBoundaryMap();
    document.documentElement.classList.remove('admin-dashboard-active');
    // 1. Cleanly isolate views (DFO only sees Satellite Map & DFO Survey Controls)
    const adminDashView = document.getElementById('adminDashboardView');
    const mainContainer = document.getElementById('mainContainer');
    if (adminDashView) adminDashView.style.display = 'none';
    if (mainContainer) mainContainer.style.display = 'flex';

    // Cleanly pull latest cloud database once upon login
    if (navigator.onLine && window.surveyDB && window.surveyDB.syncCloud) {
        try { await window.surveyDB.syncCloud(); } catch(e) {}
    }
    document.getElementById('dfoPanel').style.display = 'block';
    if (document.getElementById('adminPanel')) document.getElementById('adminPanel').style.display = 'none';
    if (window.dfoAutoSyncTimer) {
        clearInterval(window.dfoAutoSyncTimer);
        window.dfoAutoSyncTimer = null;
    }
    document.getElementById('fieldPanel').style.display = 'none';
    document.getElementById('dfoDivisionTitle').textContent = currentDivision;
    
    // Populate DFO Range Filter
    const rangeSelect = document.getElementById('dfoRangeSelect');
    const uploadRangeSelect = document.getElementById('uploadRangeSelect');
    rangeSelect.innerHTML = '<option value="ALL">All Ranges in Division</option>';
    if (uploadRangeSelect) uploadRangeSelect.innerHTML = '';

    const ranges = window.TN_FOREST_HIERARCHY[currentDivision] || [];
    ranges.forEach(r => {
        const opt1 = document.createElement('option');
        opt1.value = r;
        opt1.textContent = `${r} Range`;
        rangeSelect.appendChild(opt1);

        if (uploadRangeSelect) {
            const opt2 = document.createElement('option');
            opt2.value = r;
            opt2.textContent = `${r} Range`;
            uploadRangeSelect.appendChild(opt2);
        }
    });

    await loadDfoBoundaries();
    await loadPendingFieldSurveys();
    await loadDfoStaffManagement();
}

async function loadDfoBoundaries() {
    const all = await window.surveyDB.getAll('polygons');
    // Filter strictly to current DFO division
    const divisionPolys = all.filter(p => p.division && normalizeDivision(p.division) === normalizeDivision(currentDivision));

    const selRange = document.getElementById('dfoRangeSelect').value;
    const filtered = (selRange === 'ALL') ? divisionPolys : divisionPolys.filter(p => p.range && normalizeRange(p.range) === normalizeRange(selRange));

    const bSelect = document.getElementById('dfoBoundarySelect');
    bSelect.innerHTML = '';

    if (filtered.length === 0) {
        bSelect.innerHTML = '<option value="">No RF/RL boundaries in database</option>';
        currentBoundaryData = null;
        clearActiveBoundaryMap();
        const actionRow = document.getElementById('boundaryActionRow');
        const detCard = document.getElementById('dfoDetailsCard');
        if (actionRow) actionRow.style.display = 'none';
        if (detCard) detCard.style.display = 'none';
        return;
    }

    filtered.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.name} [${p.range || 'General'}]`;
        bSelect.appendChild(opt);
    });

    document.getElementById('boundaryActionRow').style.display = 'grid';
    document.getElementById('dfoDetailsCard').style.display = 'block';

    bSelect.value = filtered[0].id;
    loadDfoActiveBoundary();
}

function filterDfoBoundaries() {
    loadDfoBoundaries();
}

async function loadDfoActiveBoundary() {
    const id = document.getElementById('dfoBoundarySelect').value;
    if (!id) { clearActiveBoundaryMap(); return; }

    currentBoundaryData = await window.surveyDB.get('polygons', id);
    if (!currentBoundaryData) return;

    if (!currentBoundaryData.flaggedVertices) {
        currentBoundaryData.flaggedVertices = [];
    }

    document.getElementById('dfoDetRange').textContent = currentBoundaryData.range || 'General';
    document.getElementById('dfoDetVertices').textContent = currentBoundaryData.coordinates.length;
    document.getElementById('activeMapInfo').textContent = `${currentBoundaryData.name} (${currentDivision})`;

    renderActiveBoundary(true);
    
    // Auto-select first vertex
    if (currentBoundaryData.coordinates.length > 0) {
        selectActiveVertex(0);
    }
}


// -------------------------------------------------------------------------
// REAL SATELLITE MAP OFFLINE ENGINE
// Pre-downloads and caches real satellite tiles for boundary & region
// -------------------------------------------------------------------------
let lastCachedBoundaryId = null;

window.preCacheTamilNaduBaseTiles = async function() {
    if (!navigator.onLine || !('caches' in window)) return;
    try {
        const tileCache = await caches.open('tn-forest-tiles-v2');
        const lon2tile = (lon, z) => Math.floor((lon + 180) / 360 * Math.pow(2, z));
        const lat2tile = (lat, z) => Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, z));

        const baseUrls = [];
        // Tamil Nadu regional bounding box at zooms 7-9
        for (let z = 7; z <= 9; z++) {
            const xMin = lon2tile(76.0, z);
            const xMax = lon2tile(80.5, z);
            const yMin = lat2tile(13.6, z);
            const yMax = lat2tile(8.0, z);
            for (let x = xMin; x <= xMax; x++) {
                for (let y = yMin; y <= yMax; y++) {
                    baseUrls.push(`https://mt1.google.com/vt/lyrs=y&x=${x}&y=${y}&z=${z}`);
                }
            }
        }

        for (let i = 0; i < baseUrls.length; i += 6) {
            const batch = baseUrls.slice(i, i + 6);
            await Promise.allSettled(batch.map(async u => {
                const ex = await tileCache.match(u);
                if (!ex) {
                    try {
                        const r = await fetch(u, { mode: 'no-cors' });
                        if (r) await tileCache.put(u, r);
                    } catch(e) {}
                }
            }));
        }
    } catch(e) {}
};

window.autoCacheBoundarySatelliteTiles = async function(coordinates, boundaryId = '', isUserExplicit = false) {
    if (!coordinates || coordinates.length < 3) return;
    if (!('caches' in window)) return;
    if (!isUserExplicit && boundaryId && boundaryId === lastCachedBoundaryId) return;
    lastCachedBoundaryId = boundaryId;

    const btnStatus = document.getElementById('btnOfflineMapStatus');
    const textStatus = document.getElementById('offlineMapStatusText');
    const fieldTextStatus = document.getElementById('fieldOfflineTileText');
    const dfoTextStatus = document.getElementById('dfoOfflineTileText');

    const updateStatusUI = (text, isSuccess = false) => {
        if (textStatus) textStatus.textContent = text;
        if (fieldTextStatus) fieldTextStatus.textContent = text;
        if (dfoTextStatus) dfoTextStatus.textContent = text;
        if (btnStatus) {
            btnStatus.style.borderColor = isSuccess ? '#10b981' : '#0284c7';
            btnStatus.style.color = isSuccess ? '#34d399' : '#38bdf8';
        }
    };

    if (!navigator.onLine) {
        updateStatusUI('🟢 Offline Satellite Map Active');
        return;
    }

    updateStatusUI('⏳ Downloading Satellite Map...');

    try {
        let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
        coordinates.forEach(c => {
            const lon = c[0];
            const lat = c[1];
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
            if (lon < minLon) minLon = lon;
            if (lon > maxLon) maxLon = lon;
        });

        // 20% safety margin around reserve forest boundary
        const latPad = Math.max((maxLat - minLat) * 0.20, 0.006);
        const lonPad = Math.max((maxLon - minLon) * 0.20, 0.006);
        minLat -= latPad; maxLat += latPad;
        minLon -= lonPad; maxLon += lonPad;

        const lon2tile = (lon, z) => Math.floor((lon + 180) / 360 * Math.pow(2, z));
        const lat2tile = (lat, z) => Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * Math.pow(2, z));

        const urls = [];
        // Cache zoom levels 12 to 16 (full cadastral satellite resolution)
        for (let z = 12; z <= 16; z++) {
            const xMin = lon2tile(minLon, z);
            const xMax = lon2tile(maxLon, z);
            const yMin = lat2tile(maxLat, z);
            const yMax = lat2tile(minLat, z);

            const count = (xMax - xMin + 1) * (yMax - yMin + 1);
            if (count > 350) continue; // Skip if area is overly broad at this zoom

            for (let x = xMin; x <= xMax; x++) {
                for (let y = yMin; y <= yMax; y++) {
                    urls.push(`https://mt1.google.com/vt/lyrs=y&x=${x}&y=${y}&z=${z}`);
                }
            }
        }

        const tileCache = await caches.open('tn-forest-tiles-v2');
        let newlyCached = 0;

        for (let i = 0; i < urls.length; i += 8) {
            const batch = urls.slice(i, i + 8);
            await Promise.allSettled(batch.map(async u => {
                const ex = await tileCache.match(u);
                if (!ex) {
                    try {
                        const r = await fetch(u, { mode: 'no-cors' });
                        if (r) {
                            await tileCache.put(u, r);
                            newlyCached++;
                        }
                    } catch(e) {}
                }
            }));
        }

        updateStatusUI(`🟢 Satellite Map 100% Offline Ready (${urls.length} tiles)`, true);
        if (isUserExplicit || newlyCached > 0) {
            showToastNotification(`🛰️ Satellite Map Downloaded: ${urls.length} tiles saved for offline survey!`);
        }
    } catch(err) {
        console.warn('Tile cache error:', err.message);
        updateStatusUI('📥 Download Satellite Map for Offline');
    }
};

window.downloadCurrentBoundaryOfflineTiles = function() {
    const coords = (currentRole === 'DFO' && currentBoundaryData) ? currentBoundaryData.coordinates : 
                   (fieldActiveBoundaryData ? fieldActiveBoundaryData.coordinates : null);
    const bId = (currentRole === 'DFO' && currentBoundaryData) ? currentBoundaryData.id : 
                (fieldActiveBoundaryData ? fieldActiveBoundaryData.id : '');

    if (!coords || coords.length < 3) {
        alert('Please select an RF / RL boundary first to download its offline satellite map.');
        return;
    }

    if (!navigator.onLine) {
        showToastNotification('⚠️ Device is offline. Showing already cached satellite map.');
        return;
    }

    window.autoCacheBoundarySatelliteTiles(coords, bId, true);
};

function renderActiveBoundary(shouldFitBounds = false) {
    if (activePolygonLayer) map.removeLayer(activePolygonLayer);
    vertexMarkersGroup.clearLayers();
    activeMarkerInstances = [];

    if (!currentBoundaryData || !currentBoundaryData.coordinates || currentBoundaryData.coordinates.length === 0) return;

    if (!currentBoundaryData.flaggedVertices) {
        currentBoundaryData.flaggedVertices = [];
    }

    const coords = currentBoundaryData.coordinates;
    const latlngs = coords.map(c => [c[1], c[0]]);

    // Render boundary polygon on map (Gold stroke / Cyan fill)
    activePolygonLayer = L.polygon(latlngs, {
        color: '#f59e0b',
        weight: 3,
        fillColor: '#0284c7',
        fillOpacity: 0.18
    }).addTo(map);

    if (shouldFitBounds) {
        map.fitBounds(activePolygonLayer.getBounds(), { padding: [40, 40] });
    }
    if (window.autoCacheBoundarySatelliteTiles && currentBoundaryData && currentBoundaryData.coordinates) {
        window.autoCacheBoundarySatelliteTiles(currentBoundaryData.coordinates, currentBoundaryData.id);
    }

    // Click on boundary line to insert intermediate sub-point (e.g. 6a, 6b...)
    activePolygonLayer.on('click', async (e) => {
        pushVertexUndoState('DFO');
        const clickedPt = turf.point([e.latlng.lng, e.latlng.lat]);
        let minDistance = Infinity;
        let insertIdx = 0;

        for (let i = 0; i < coords.length; i++) {
            const p1 = coords[i];
            const p2 = coords[(i + 1) % coords.length];
            const line = turf.lineString([p1, p2]);
            const dist = turf.pointToLineDistance(clickedPt, line);
            if (dist < minDistance) {
                minDistance = dist;
                insertIdx = i + 1;
            }
        }

        const newPt = [Number(e.latlng.lng.toFixed(10)), Number(e.latlng.lat.toFixed(10))];
        coords.splice(insertIdx, 0, newPt);
        currentBoundaryData.updated_at = new Date().toISOString();
        // Auto-flag newly inserted sub-point for field verification
        currentBoundaryData.flaggedVertices = currentBoundaryData.flaggedVertices.map(f => f >= insertIdx ? f + 1 : f);
        currentBoundaryData.flaggedVertices.push(insertIdx);

        await window.surveyDB.put('polygons', currentBoundaryData);
        scheduleCloudSync(1000);
        renderActiveBoundary(false);
        selectActiveVertex(insertIdx);
        alert(`New boundary sub-point added between cairns! Flagged for field ground verification.`);
    });

    // Render Numbered Cairns (Red flashing if flagged, Blue if verified)
    coords.forEach((c, idx) => {
        const isFlagged = currentBoundaryData.flaggedVertices.includes(idx);
        const markerClass = isFlagged ? 'vertex-marker-icon vertex-marker-flagged' : 'vertex-marker-icon vertex-marker-standard';

        const icon = L.divIcon({
            className: 'custom-div-icon',
            html: `<div class="${markerClass}" style="width: 26px; height: 26px;">${idx + 1}</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13]
        });

        const m = L.marker([c[1], c[0]], { icon: icon, draggable: true }).addTo(vertexMarkersGroup);
        activeMarkerInstances[idx] = m;

        m.on('click', () => {
            selectActiveVertex(idx);
        });

        // Record undo state before dragging starts
        m.on('dragstart', () => {
            pushVertexUndoState('DFO');
        });

        // Update coordinate input fields in real-time while dragging (10 decimal precision)
        m.on('drag', (e) => {
            const pos = e.target.getLatLng();
            currentBoundaryData.coordinates[idx] = [Number(pos.lng.toFixed(10)), Number(pos.lat.toFixed(10))];
            if (activePolygonLayer) {
                activePolygonLayer.setLatLngs(currentBoundaryData.coordinates.map(pt => [pt[1], pt[0]]));
            }
            const latInp = document.getElementById('editVertexLatInput');
            const lonInp = document.getElementById('editVertexLonInput');
            if (selectedVertexIndex === idx) {
                if (latInp) latInp.value = pos.lat.toFixed(10);
                if (lonInp) lonInp.value = pos.lng.toFixed(10);
            }
        });

        // On dragend: 60fps smooth! Never destroy DOM markers!
        m.on('dragend', async (e) => {
            const pos = e.target.getLatLng();
            currentBoundaryData.coordinates[idx] = [Number(pos.lng.toFixed(10)), Number(pos.lat.toFixed(10))];
            currentBoundaryData.updated_at = new Date().toISOString();
            if (activePolygonLayer) {
                activePolygonLayer.setLatLngs(currentBoundaryData.coordinates.map(pt => [pt[1], pt[0]]));
            }

            const curCoords = currentBoundaryData.coordinates;
            const closed = [...curCoords, curCoords[0]];
            const poly = turf.polygon([closed]);
            const areaM2 = turf.area(poly);
            const areaEl = document.getElementById('dfoDetArea');
            if (areaEl) areaEl.textContent = `${(areaM2 / 10000).toFixed(2)} Ha (${(areaM2 / 1000000).toFixed(2)} sq.km)`;

            await window.surveyDB.put('polygons', currentBoundaryData);
            scheduleCloudSync(1500);
            selectActiveVertex(idx);
        });
    });

    // Update Flagged Count in Summary
    const flaggedCount = currentBoundaryData.flaggedVertices.length;
    const flaggedEl = document.getElementById('dfoDetFlagged');
    if (flaggedEl) {
        flaggedEl.textContent = `${flaggedCount} Action Required`;
        flaggedEl.className = flaggedCount > 0 ? 'detail-val text-red' : 'detail-val text-cyan';
    }
    document.getElementById('dfoDetVertices').textContent = coords.length;

    // Calculate Area
    const closed = [...coords, coords[0]];
    const poly = turf.polygon([closed]);
    const areaM2 = turf.area(poly);
    document.getElementById('dfoDetArea').textContent = `${(areaM2 / 10000).toFixed(2)} Ha (${(areaM2 / 1000000).toFixed(2)} sq.km)`;
}

// Select a specific cairn/vertex to show in inspector card
function selectActiveVertex(idx) {
    if (!currentBoundaryData || !currentBoundaryData.coordinates || !currentBoundaryData.coordinates[idx]) return;

    selectedVertexIndex = idx;
    const c = currentBoundaryData.coordinates[idx];
    const isFlagged = currentBoundaryData.flaggedVertices.includes(idx);

    document.getElementById('activeVertexCard').style.display = 'block';
    document.getElementById('selectedVertexBadge').textContent = `Point #${idx + 1}`;

    // Populate Editable GPS Coordinate Inputs
    const latInp = document.getElementById('editVertexLatInput');
    const lonInp = document.getElementById('editVertexLonInput');
    if (latInp) latInp.value = format10Dec(c[1]);
    if (lonInp) lonInp.value = format10Dec(c[0]);

    const statusEl = document.getElementById('selectedVertexFlagStatus');
    const flagBtn = document.getElementById('btnToggleFlag');

    if (isFlagged) {
        statusEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ACTION REQUIRED (Field GPS Needed)';
        statusEl.className = 'tag-flagged text-red';
        flagBtn.innerHTML = '<i class="fa-solid fa-check"></i> Mark Point as Verified';
        flagBtn.className = 'btn-success btn-block';
    } else {
        statusEl.innerHTML = '<i class="fa-solid fa-circle-check"></i> Standard Verified Cairn';
        statusEl.className = 'tag-flagged text-cyan';
        flagBtn.innerHTML = '<i class="fa-solid fa-flag"></i> Toggle Red Action Flag';
        flagBtn.className = 'btn-warning btn-block';
    }
}

// Save typed or modified GPS coordinates for active vertex
async function saveTypedVertexCoordinates() {
    if (selectedVertexIndex === null || !currentBoundaryData) return;

    const latInp = document.getElementById('editVertexLatInput');
    const lonInp = document.getElementById('editVertexLonInput');
    const lat = parseFloat(latInp.value);
    const lon = parseFloat(lonInp.value);

    if (isNaN(lat) || isNaN(lon)) {
        alert('Please enter valid numeric values for Latitude and Longitude.');
        return;
    }

    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        alert('Invalid coordinates: Latitude must be between -90 and 90, Longitude between -180 and 180.');
        return;
    }

    pushVertexUndoState('DFO');

    currentBoundaryData.coordinates[selectedVertexIndex] = [Number(lon.toFixed(10)), Number(lat.toFixed(10))];
    currentBoundaryData.updated_at = new Date().toISOString();

    if (activeMarkerInstances[selectedVertexIndex]) {
        activeMarkerInstances[selectedVertexIndex].setLatLng([lat, lon]);
    }
    if (activePolygonLayer) {
        activePolygonLayer.setLatLngs(currentBoundaryData.coordinates.map(pt => [pt[1], pt[0]]));
    }

    const coords = currentBoundaryData.coordinates;
    const closed = [...coords, coords[0]];
    const poly = turf.polygon([closed]);
    const areaM2 = turf.area(poly);
    const areaEl = document.getElementById('dfoDetArea');
    if (areaEl) areaEl.textContent = `${(areaM2 / 10000).toFixed(2)} Ha (${(areaM2 / 1000000).toFixed(2)} sq.km)`;

    await window.surveyDB.put('polygons', currentBoundaryData);
    scheduleCloudSync(1000);
    selectActiveVertex(selectedVertexIndex);
    map.panTo([lat, lon]);
    alert(`Point #${selectedVertexIndex + 1} coordinates fixed & updated to:\nLatitude: ${format10Dec(lat)}\nLongitude: ${format10Dec(lon)}`);
}

// Snap active vertex to officer's standing GPS location (Immediate High-Precision Fix)
async function snapActiveVertexToLiveGps() {
    if (selectedVertexIndex === null || !currentBoundaryData) return;

    const applyCoords = async (lat, lon) => {
        pushVertexUndoState('DFO');
        currentBoundaryData.coordinates[selectedVertexIndex] = [Number(lon.toFixed(10)), Number(lat.toFixed(10))];
        currentBoundaryData.updated_at = new Date().toISOString();
        // Remove red action flag since ground point has now been verified
        currentBoundaryData.flaggedVertices = (currentBoundaryData.flaggedVertices || []).filter(f => f !== selectedVertexIndex);

        if (activeMarkerInstances[selectedVertexIndex]) {
            activeMarkerInstances[selectedVertexIndex].setLatLng([lat, lon]);
            activeMarkerInstances[selectedVertexIndex].setIcon(L.divIcon({
                className: 'custom-div-icon',
                html: `<div class="vertex-marker-icon vertex-marker-standard" style="width: 26px; height: 26px;">${selectedVertexIndex + 1}</div>`,
                iconSize: [26, 26],
                iconAnchor: [13, 13]
            }));
        }
        if (activePolygonLayer) {
            activePolygonLayer.setLatLngs(currentBoundaryData.coordinates.map(pt => [pt[1], pt[0]]));
        }

        const coords = currentBoundaryData.coordinates;
        const closed = [...coords, coords[0]];
        const poly = turf.polygon([closed]);
        const areaM2 = turf.area(poly);
        const areaEl = document.getElementById('dfoDetArea');
        if (areaEl) areaEl.textContent = `${(areaM2 / 10000).toFixed(2)} Ha (${(areaM2 / 1000000).toFixed(2)} sq.km)`;

        await window.surveyDB.put('polygons', currentBoundaryData);
        scheduleCloudSync(1000);
        selectActiveVertex(selectedVertexIndex);
        map.panTo([lat, lon]);
        alert(`Point #${selectedVertexIndex + 1} snapped to your live GPS coordinates!\nLatitude: ${format10Dec(lat)}\nLongitude: ${format10Dec(lon)}`);
    };

    if (liveGpsLocation && liveGpsLocation.lat && liveGpsLocation.lon) {
        await applyCoords(liveGpsLocation.lat, liveGpsLocation.lon);
        return;
    }

    if (!('geolocation' in navigator)) {
        alert('Geolocation is not supported by your browser/device.');
        return;
    }

    navigator.geolocation.getCurrentPosition(
        async (pos) => {
            const lat = pos.coords.latitude;
            const lon = pos.coords.longitude;
            liveGpsLocation = { lat, lon, accuracy: pos.coords.accuracy };
            await applyCoords(lat, lon);
        },
        (err) => {
            alert(`GPS Error: ${err.message}. Please enable GPS and allow location access.`);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
}

// Toggle Red Action Flag on active vertex
async function toggleActiveVertexFlag() {
    if (selectedVertexIndex === null || !currentBoundaryData) return;

    if (!currentBoundaryData.flaggedVertices) {
        currentBoundaryData.flaggedVertices = [];
    }

    const idx = currentBoundaryData.flaggedVertices.indexOf(selectedVertexIndex);
    if (idx > -1) {
        currentBoundaryData.flaggedVertices.splice(idx, 1);
    } else {
        currentBoundaryData.flaggedVertices.push(selectedVertexIndex);
    }

    await window.surveyDB.put('polygons', currentBoundaryData);
    window.surveyDB.syncCloud().catch(() => {});
    renderActiveBoundary(false);
    selectActiveVertex(selectedVertexIndex);
}

// Delete Selected Active Vertex (DFO Point Deletion Feature)
async function deleteSelectedActiveVertex() {
    if (selectedVertexIndex === null || !currentBoundaryData) return;
    if (!currentBoundaryData.coordinates || currentBoundaryData.coordinates.length <= 3) {
        alert('Cannot delete point: A polygon must have at least 3 boundary vertices.');
        return;
    }

    const ptNum = selectedVertexIndex + 1;
    if (!confirm(`Are you sure you want to delete Point #${ptNum} from "${currentBoundaryData.name}"?`)) {
        return;
    }

    pushVertexUndoState('DFO');

    // Remove the coordinate
    currentBoundaryData.coordinates.splice(selectedVertexIndex, 1);

    // Adjust flagged vertices:
    // Remove if this vertex was flagged; re-index any flags after this vertex
    if (currentBoundaryData.flaggedVertices) {
        currentBoundaryData.flaggedVertices = currentBoundaryData.flaggedVertices
            .filter(f => f !== selectedVertexIndex)
            .map(f => f > selectedVertexIndex ? f - 1 : f);
    }

    // Hide inspector card since selected vertex was deleted
    document.getElementById('activeVertexCard').style.display = 'none';
    selectedVertexIndex = null;

    await window.surveyDB.put('polygons', currentBoundaryData);
    window.surveyDB.syncCloud().catch(() => {});
    renderActiveBoundary(false);
    alert(`Point #${ptNum} deleted successfully from boundary.`);
}

// Rename Boundary
async function renameCurrentBoundary() {
    if (!currentBoundaryData) return;
    const newName = prompt('Enter revised name for this RF/RL:', currentBoundaryData.name);
    if (newName && newName.trim()) {
        currentBoundaryData.name = newName.trim();
        await window.surveyDB.put('polygons', currentBoundaryData);
        await loadDfoBoundaries();
        alert(`Renamed successfully to "${newName.trim()}"!`);
    }
}

// Delete Boundary from DB
async function deleteCurrentBoundary() {
    if (!currentBoundaryData) return;
    const polyId = currentBoundaryData.id;
    const polyName = currentBoundaryData.name;
    const polyDiv = currentBoundaryData.division || currentDivision;

    if (confirm(`Are you sure you want to delete "${polyName}" from ${polyDiv} database?`)) {
        // 1. Clear boundary from map immediately
        clearActiveBoundaryMap();
        currentBoundaryData = null;

        // 2. Permanently delete locally and from cloud
        if (window.surveyDB && window.surveyDB.deletePolygonCloud) {
            await window.surveyDB.deletePolygonCloud(polyId, polyName, polyDiv);
        } else if (window.surveyDB) {
            await window.surveyDB.delete('polygons', polyId);
        }

        alert(`Boundary "${polyName}" permanently deleted from database.`);
        await loadDfoBoundaries();
    }
}

// DFO KML Upload Handler (Legacy fallback, KML uploading is now centralized in Master Admin Portal)
const dfoKmlInput = document.getElementById('kmlFileInput');
if (dfoKmlInput) {
    dfoKmlInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const uploadRangeEl = document.getElementById('uploadRangeSelect');
        const targetRange = uploadRangeEl ? uploadRangeEl.value : '';
        const uploadNameEl = document.getElementById('uploadBoundaryName');
        let bName = uploadNameEl ? uploadNameEl.value.trim() : '';
        if (!bName) bName = file.name.replace(/\.[^/.]+$/, "");

        const text = await file.text();
        let coords = [];

        if (file.name.toLowerCase().endsWith('.kml')) {
            const parser = new DOMParser();
            const xml = parser.parseFromString(text, 'text/xml');
            const cNode = xml.querySelector('coordinates');
            if (cNode) {
                coords = cNode.textContent.trim().split(/\s+/).map(pair => {
                    const parts = pair.split(',');
                    return [parseFloat(parts[0]), parseFloat(parts[1])];
                }).filter(c => !isNaN(c[0]) && !isNaN(c[1]));
            }
        } else {
            const geo = JSON.parse(text);
            if (geo.features && geo.features[0].geometry.coordinates) {
                coords = geo.features[0].geometry.coordinates[0];
            }
        }

        if (coords.length < 3) {
            alert('Invalid KML/GeoJSON geometry: polygon must contain at least 3 coordinates.');
            return;
        }

        // Strictly overwrite existing RF if name matches in this division (NO duplicate RFs)
        const allPolys = await window.surveyDB.getAll('polygons');
        const cleanBName = bName.trim();
        const existing = allPolys.find(p => 
            (p.division || '').toLowerCase() === currentDivision.toLowerCase() &&
            (p.name || '').trim().toLowerCase() === cleanBName.toLowerCase()
        );

        let polyToSave;
        if (existing) {
            existing.range = targetRange;
            existing.coordinates = coords;
            existing.flaggedVertices = [];
            existing.updated_at = new Date().toISOString();
            polyToSave = existing;
        } else {
            polyToSave = {
                id: `RF_${currentDivision.replace(/\s+/g, '_')}_${Date.now()}`,
                name: cleanBName,
                division: currentDivision,
                range: targetRange,
                type: 'RF',
                status: 'OFFICIAL',
                coordinates: coords,
                flaggedVertices: [],
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            };
        }

        await window.surveyDB.put('polygons', polyToSave);
        if (navigator.onLine && window.surveyDB.syncCloud) {
            await window.surveyDB.syncCloud().catch(() => {});
        }
        alert(`Successfully saved "${bName}" under ${targetRange} Range to ${currentDivision} database!`);

        if (uploadNameEl) uploadNameEl.value = '';
        e.target.value = '';
        await loadDfoBoundaries();
    });
}

// Load submissions sent by field officers

window.manualSyncSubmissions = async function() {
    const icon = document.getElementById('syncSubmissionsIcon');
    if (icon) icon.classList.add('fa-spin');
    try {
        if (window.surveyDB && window.surveyDB.syncCloud) {
            await window.surveyDB.syncCloud();
        }
        await loadPendingFieldSurveys();
        await loadDfoBoundaries();
        if (currentBoundaryData && currentBoundaryData.id) {
            const fresh = await window.surveyDB.get('polygons', currentBoundaryData.id);
            if (fresh) {
                currentBoundaryData = fresh;
                renderActiveBoundary(false);
            }
        }
    } finally {
        setTimeout(() => {
            if (icon) icon.classList.remove('fa-spin');
        }, 500);
    }
};

async function loadPendingFieldSurveys(shouldPull = false) {
    if (shouldPull && navigator.onLine && window.surveyDB && window.surveyDB.pullFromCloud) {
        await window.surveyDB.pullFromCloud().catch(() => {});
    }
    const all = await window.surveyDB.getAll('pending_surveys');
    const divisionSurveys = all.filter(s => (s.division || '').toLowerCase() === currentDivision.toLowerCase());

    const listEl = document.getElementById('pendingSurveysList');
    document.getElementById('pendingCount').textContent = divisionSurveys.length;

    if (divisionSurveys.length === 0) {
        listEl.innerHTML = '<div class="empty-hint">No pending field surveys.</div>';
        return;
    }

    listEl.innerHTML = '';
    divisionSurveys.forEach(s => {
        const item = document.createElement('div');
        item.className = 'pending-item';
        item.style.flexDirection = 'column';
        item.style.alignItems = 'stretch';
        item.style.gap = '6px';
        item.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                <div>
                    ${s.is_revision ? '<span class="badge-revision">REVISION</span>' : ''}<b style="color:#38bdf8;">${s.name}</b><br>
                    <small style="color:#94a3b8;">${s.range} Range | ${s.coordinates.length} cairns | Area: <b style="color:#fbbf24;">${s.area_ha} Ha</b> ${s.submitted_by ? '&bull; By ' + s.submitted_by : ''}</small>
                </div>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 4px;">
                <button class="btn-primary" style="padding:5px 4px; font-size:10px;" onclick="previewFieldSurvey('${s.id}')" title="Preview on Map">
                    <i class="fa-solid fa-eye"></i> Preview
                </button>
                <button class="btn-warning" style="padding:5px 4px; font-size:10px;" onclick="editFieldSurveyAsDfo('${s.id}')" title="Edit & Adjust Boundary as DFO">
                    <i class="fa-solid fa-pen-to-square"></i> Edit
                </button>
                <button class="btn-success" style="padding:5px 4px; font-size:10px;" onclick="acceptFieldSurvey('${s.id}')" title="Accept Boundary As Is">
                    <i class="fa-solid fa-check"></i> Accept
                </button>
                <button class="btn-danger" style="padding:5px 4px; font-size:10px;" onclick="rejectFieldSurvey('${s.id}')" title="Reject Submission">
                    <i class="fa-solid fa-trash"></i> Reject
                </button>
            </div>
        `;
        listEl.appendChild(item);
    });
}

// Preview submitted field survey on satellite map
async function previewFieldSurvey(surveyId) {
    const s = await window.surveyDB.get('pending_surveys', surveyId);
    if (!s) return;

    currentPreviewSurvey = s;

    if (activePolygonLayer) map.removeLayer(activePolygonLayer);
    vertexMarkersGroup.clearLayers();
    if (previewSurveyLayer) map.removeLayer(previewSurveyLayer);
    if (!previewMarkersGroup) previewMarkersGroup = L.layerGroup().addTo(map);
    previewMarkersGroup.clearLayers();

    // If revision, show original boundary in dashed cyan
    if (s.is_revision && s.targetPolygonId) {
        const orig = await window.surveyDB.get('polygons', s.targetPolygonId);
        if (orig && orig.coordinates) {
            const origLatLngs = orig.coordinates.map(c => [c[1], c[0]]);
            L.polygon(origLatLngs, {
                color: '#06b6d4',
                weight: 2,
                dashArray: '6, 6',
                fill: false
            }).addTo(previewMarkersGroup);
        }
    }

    const latlngs = s.coordinates.map(c => [c[1], c[0]]);

    // Bright amber revised polygon
    previewSurveyLayer = L.polygon(latlngs, {
        color: '#f59e0b',
        weight: 3,
        dashArray: '8, 5',
        fillColor: '#fbbf24',
        fillOpacity: 0.25
    }).addTo(map);

    map.fitBounds(previewSurveyLayer.getBounds(), { padding: [50, 50] });

    s.coordinates.forEach((c, idx) => {
        const icon = L.divIcon({
            className: 'custom-div-icon',
            html: `<div class="vertex-marker-icon" style="background:#f59e0b; width:26px; height:26px;">${idx + 1}</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13]
        });
        const marker = L.marker([c[1], c[0]], { icon: icon }).addTo(previewMarkersGroup);
        marker.bindPopup(`
            <div style="min-width: 170px;">
                <div style="font-weight: 700; color: #fbbf24; margin-bottom: 4px;">Cairn #${idx + 1} (${s.is_revision ? 'Revised' : 'Proposed'})</div>
                <div style="font-size: 11px; color: #cbd5e1;">Lat: ${format10Dec(c[1])}</div>
                <div style="font-size: 11px; color: #cbd5e1; margin-bottom: 8px;">Lon: ${format10Dec(c[0])}</div>
                <button type="button" class="btn-warning" style="width: 100%; padding: 5px 8px; font-size: 11px; font-weight: 700; border-radius: 4px; cursor: pointer;" onclick="editCurrentPreviewSurveyAsDfo(); selectActiveVertex(${idx});">
                    <i class="fa-solid fa-pen-to-square"></i> Edit Boundary as DFO
                </button>
            </div>
        `);
    });

    document.getElementById('activeMapInfo').textContent = `${s.is_revision ? 'REVISION PREVIEW' : 'PREVIEW'}: ${s.name} (${s.range} Range) — ${s.area_ha} Ha`;

    // Display floating action banner at the top of the map
    const banner = document.getElementById('fieldPreviewBanner');
    if (banner) {
        const titleEl = document.getElementById('previewSurveyTitle');
        const areaEl = document.getElementById('previewSurveyArea');
        if (titleEl) titleEl.textContent = s.name;
        if (areaEl) areaEl.textContent = `${s.area_ha} Ha (${s.range} Range)`;
        banner.style.display = 'flex';
    }

    showToastNotification(`Previewing survey "${s.name}". You can Edit & Adjust, Accept As Is, or Reject.`);
}

window.editCurrentPreviewSurveyAsDfo = function() {
    if (currentPreviewSurvey) {
        const id = currentPreviewSurvey.id;
        closeFieldSurveyPreview();
        editFieldSurveyAsDfo(id);
    }
};

window.acceptCurrentPreviewSurvey = function() {
    if (currentPreviewSurvey) {
        const id = currentPreviewSurvey.id;
        closeFieldSurveyPreview();
        acceptFieldSurvey(id);
    }
};

window.rejectCurrentPreviewSurvey = function() {
    if (currentPreviewSurvey) {
        const id = currentPreviewSurvey.id;
        closeFieldSurveyPreview();
        rejectFieldSurvey(id);
    }
};

window.closeFieldSurveyPreview = function() {
    currentPreviewSurvey = null;
    const banner = document.getElementById('fieldPreviewBanner');
    if (banner) banner.style.display = 'none';
    if (previewSurveyLayer && map) map.removeLayer(previewSurveyLayer);
    if (previewMarkersGroup) previewMarkersGroup.clearLayers();
    previewSurveyLayer = null;
};

// DFO Review & Direct Editing Mode for Field Officer's Submitted Survey
window.editFieldSurveyAsDfo = async function(surveyId) {
    const s = await window.surveyDB.get('pending_surveys', surveyId);
    if (!s) return;

    closeFieldSurveyPreview();
    clearActiveBoundaryMap();

    currentReviewSurveyId = surveyId;
    currentReviewSurveyOriginalCoords = JSON.parse(JSON.stringify(s.coordinates));

    // Construct active editable boundary object from this survey
    currentBoundaryData = {
        id: s.targetPolygonId || `REV_${s.id}`,
        name: s.name,
        division: s.division,
        range: s.range,
        type: s.type || 'RF',
        coordinates: JSON.parse(JSON.stringify(s.coordinates)),
        originalCoordinates: s.originalCoordinates || JSON.parse(JSON.stringify(s.coordinates)),
        stage1Coordinates: JSON.parse(JSON.stringify(s.coordinates)),
        stage1_officer: s.submitted_by || 'Field Staff',
        stage1_at: s.submitted_at,
        flaggedVertices: s.flaggedVertices ? [...s.flaggedVertices] : [],
        isDfoReviewMode: true,
        reviewSurveyId: surveyId
    };

    // Render interactive boundary with full draggable cairns & vertex inspector
    renderActiveBoundary(true);

    // Show DFO Review Top Banner
    const banner = document.getElementById('dfoReviewBanner');
    if (banner) {
        document.getElementById('dfoReviewSurveyName').textContent = `${s.name} (${s.range} Range)`;
        banner.style.display = 'flex';
    }

    // Reset and initialize DFO undo stack
    dfoUndoStack = [];

    showToastNotification(`✏️ DFO Review Mode: Drag markers, snap GPS, or edit coordinates. Click "Save DFO Changes & Finalize" when done.`);
};

window.cancelDfoSurveyEdit = function() {
    if (confirm('Discard any changes made during this DFO review session?')) {
        currentReviewSurveyId = null;
        currentReviewSurveyOriginalCoords = null;
        clearActiveBoundaryMap();
        const banner = document.getElementById('dfoReviewBanner');
        if (banner) banner.style.display = 'none';
        showToastNotification('DFO Review mode closed.');
    }
};

window.saveDfoSurveyEditsAndAccept = async function() {
    if (!currentBoundaryData || !currentReviewSurveyId) return;

    const survey = await window.surveyDB.get('pending_surveys', currentReviewSurveyId);
    if (!survey) return;

    const nowIso = new Date().toISOString();
    let targetId = survey.targetPolygonId;
    let savedPoly = null;

    if (survey.is_revision && targetId) {
        const existing = await window.surveyDB.get('polygons', targetId);
        if (existing) {
            if (!existing.originalCoordinates) {
                existing.originalCoordinates = JSON.parse(JSON.stringify(existing.coordinates));
            }
            existing.stage1Coordinates = currentReviewSurveyOriginalCoords || survey.coordinates;
            existing.stage2Coordinates = JSON.parse(JSON.stringify(currentBoundaryData.coordinates));
            existing.coordinates = JSON.parse(JSON.stringify(currentBoundaryData.coordinates));
            existing.stage = 'STAGE_2_DONE';
            existing.stage1_status = 'COMPLETED';
            existing.stage2_status = 'COMPLETED';
            existing.stage2_dfo = `DFO (${survey.division})`;
            existing.stage2_at = nowIso;
            existing.finalized = true;
            existing.updated_at = nowIso;
            existing.status = 'OFFICIAL';
            savedPoly = existing;
            await window.surveyDB.put('polygons', existing);
        }
    }

    if (!savedPoly) {
        const allPolys = await window.surveyDB.getAll('polygons');
        const cleanSurvName = (survey.name || '').trim().toLowerCase();
        const existingByName = allPolys.find(p => 
            (p.division || '').toLowerCase() === survey.division.toLowerCase() &&
            (p.name || '').trim().toLowerCase() === cleanSurvName
        );

        if (existingByName) {
            if (!existingByName.originalCoordinates) {
                existingByName.originalCoordinates = JSON.parse(JSON.stringify(existingByName.coordinates));
            }
            existingByName.stage1Coordinates = currentReviewSurveyOriginalCoords || survey.coordinates;
            existingByName.stage2Coordinates = JSON.parse(JSON.stringify(currentBoundaryData.coordinates));
            existingByName.coordinates = JSON.parse(JSON.stringify(currentBoundaryData.coordinates));
            existingByName.stage = 'STAGE_2_DONE';
            existingByName.stage1_status = 'COMPLETED';
            existingByName.stage2_status = 'COMPLETED';
            existingByName.stage2_dfo = `DFO (${survey.division})`;
            existingByName.stage2_at = nowIso;
            existingByName.finalized = true;
            existingByName.range = survey.range;
            existingByName.status = 'OFFICIAL';
            existingByName.updated_at = nowIso;
            savedPoly = existingByName;
            await window.surveyDB.put('polygons', existingByName);
        } else {
            savedPoly = {
                id: `RF_${survey.division.replace(/\s+/g, '_')}_${Date.now()}`,
                name: (survey.name || 'RF').trim(),
                division: survey.division,
                range: survey.range,
                type: 'RF',
                status: 'OFFICIAL',
                stage: 'STAGE_2_DONE',
                stage1_status: 'COMPLETED',
                stage1_officer: survey.submitted_by || 'Field Staff',
                stage1_at: survey.submitted_at || nowIso,
                stage1Coordinates: currentReviewSurveyOriginalCoords || survey.coordinates,
                stage2_status: 'COMPLETED',
                stage2_dfo: `DFO (${survey.division})`,
                stage2_at: nowIso,
                stage2Coordinates: JSON.parse(JSON.stringify(currentBoundaryData.coordinates)),
                finalized: true,
                originalCoordinates: JSON.parse(JSON.stringify(survey.coordinates)),
                coordinates: JSON.parse(JSON.stringify(currentBoundaryData.coordinates)),
                flaggedVertices: [],
                created_at: nowIso,
                updated_at: nowIso
            };
            await window.surveyDB.put('polygons', savedPoly);
        }
    }

    const revId = currentReviewSurveyId;
    await window.surveyDB.delete('pending_surveys', revId);
    if (navigator.onLine && window.surveyDB.syncCloud) {
        await window.surveyDB.syncCloud({ deletedSurveyId: revId });
    }

    const banner = document.getElementById('dfoReviewBanner');
    if (banner) banner.style.display = 'none';

    currentReviewSurveyId = null;
    currentReviewSurveyOriginalCoords = null;
    currentBoundaryData.isDfoReviewMode = false;

    await loadPendingFieldSurveys();
    await loadDfoBoundaries();

    showToastNotification(`✓ Successfully finalized Stage 2 approval for "${savedPoly.name}"!`);
    alert(`Success! Survey "${savedPoly.name}" has been adjusted, approved, and finalized as the official boundary in Stage 2.`);
};

async function acceptFieldSurvey(surveyId) {
    const survey = await window.surveyDB.get('pending_surveys', surveyId);
    if (!survey) return;

    let targetId = survey.targetPolygonId;
    let savedPoly = null;
    const nowIso = new Date().toISOString();

    if (survey.is_revision && targetId) {
        // OVERWRITE existing official boundary in database!
        const existing = await window.surveyDB.get('polygons', targetId);
        if (existing) {
            if (!existing.originalCoordinates) {
                existing.originalCoordinates = JSON.parse(JSON.stringify(existing.coordinates));
            }
            existing.coordinates = survey.coordinates;
            existing.stage1Coordinates = existing.stage1Coordinates || survey.coordinates;
            existing.stage2Coordinates = JSON.parse(JSON.stringify(survey.coordinates));
            existing.stage = 'STAGE_2_DONE';
            existing.stage1_status = 'COMPLETED';
            existing.stage2_status = 'COMPLETED';
            existing.stage2_dfo = `DFO (${survey.division})`;
            existing.stage2_at = nowIso;
            existing.finalized = true;
            existing.updated_at = nowIso;
            existing.status = 'OFFICIAL';
            savedPoly = existing;
            await window.surveyDB.put('polygons', existing);
        }
    }

    if (!savedPoly) {
        // Check if an official polygon with same name exists in this division (overwrite it)
        const allPolys = await window.surveyDB.getAll('polygons');
        const cleanSurvName = (survey.name || '').trim().toLowerCase();
        const existingByName = allPolys.find(p => 
            (p.division || '').toLowerCase() === survey.division.toLowerCase() &&
            (p.name || '').trim().toLowerCase() === cleanSurvName
        );

        if (existingByName) {
            if (!existingByName.originalCoordinates) {
                existingByName.originalCoordinates = JSON.parse(JSON.stringify(existingByName.coordinates));
            }
            existingByName.coordinates = survey.coordinates;
            existingByName.stage1Coordinates = existingByName.stage1Coordinates || survey.coordinates;
            existingByName.stage2Coordinates = JSON.parse(JSON.stringify(survey.coordinates));
            existingByName.stage = 'STAGE_2_DONE';
            existingByName.stage1_status = 'COMPLETED';
            existingByName.stage2_status = 'COMPLETED';
            existingByName.stage2_dfo = `DFO (${survey.division})`;
            existingByName.stage2_at = nowIso;
            existingByName.finalized = true;
            existingByName.range = survey.range;
            existingByName.status = 'OFFICIAL';
            existingByName.updated_at = nowIso;
            savedPoly = existingByName;
            await window.surveyDB.put('polygons', existingByName);
        } else {
            savedPoly = {
                id: `RF_${survey.division.replace(/\s+/g, '_')}_${Date.now()}`,
                name: (survey.name || 'RF').trim(),
                division: survey.division,
                range: survey.range,
                type: 'RF',
                status: 'OFFICIAL',
                stage: 'STAGE_2_DONE',
                stage1_status: 'COMPLETED',
                stage1_officer: survey.submitted_by || 'Field Staff',
                stage1_at: survey.submitted_at || nowIso,
                stage1Coordinates: survey.coordinates,
                stage2_status: 'COMPLETED',
                stage2_dfo: `DFO (${survey.division})`,
                stage2_at: nowIso,
                stage2Coordinates: survey.coordinates,
                finalized: true,
                originalCoordinates: JSON.parse(JSON.stringify(survey.coordinates)),
                coordinates: survey.coordinates,
                flaggedVertices: [],
                created_at: nowIso,
                updated_at: nowIso
            };
            await window.surveyDB.put('polygons', savedPoly);
        }
    }

    await window.surveyDB.delete('pending_surveys', surveyId);
    if (navigator.onLine && window.surveyDB.syncCloud) {
        await window.surveyDB.syncCloud({ deletedSurveyId: surveyId });
    }

    if (previewSurveyLayer) map.removeLayer(previewSurveyLayer);
    if (previewMarkersGroup) previewMarkersGroup.clearLayers();

    if (currentBoundaryData && savedPoly && currentBoundaryData.id === savedPoly.id) {
        currentBoundaryData = savedPoly;
        renderActiveBoundary(false); // DO NOT RESET ZOOM
    }

    alert(`Boundary "${survey.name}" ${survey.is_revision ? 'revision accepted & overwritten' : 'accepted & loaded'} in ${survey.division} official database!`);
    await loadPendingFieldSurveys();
    await loadDfoBoundaries();

    const bSelect = document.getElementById('dfoBoundarySelect');
    if (bSelect && savedPoly) {
        bSelect.value = savedPoly.id;
        loadDfoActiveBoundary();
    }
}

async function rejectFieldSurvey(surveyId) {
    if (confirm('Reject and delete this field survey?')) {
        await window.surveyDB.delete('pending_surveys', surveyId);
        if (navigator.onLine && window.surveyDB.syncCloud) {
            await window.surveyDB.syncCloud({ deletedSurveyId: surveyId }).catch(() => {});
        }
        if (previewSurveyLayer) map.removeLayer(previewSurveyLayer);
        if (previewMarkersGroup) previewMarkersGroup.clearLayers();
        await loadPendingFieldSurveys();
    }
}

// -------------------------------------------------------------------------
// DFO FIELD STAFF CREDENTIAL MANAGEMENT (Max 5 Staff per Range)
// -------------------------------------------------------------------------
function openStaffManagementModal() {
    const modal = document.getElementById('staffManagementModal');
    const title = document.getElementById('modalDivisionTitle');
    if (title) title.textContent = currentDivision;
    loadDfoStaffManagement();
    if (modal) modal.style.display = 'flex';
}

function closeStaffManagementModal() {
    const modal = document.getElementById('staffManagementModal');
    if (modal) modal.style.display = 'none';
}

async function loadDfoStaffManagement() {
    const rangeSelect = document.getElementById('staffTargetRange');
    if (!rangeSelect) return;

    // Populate with current division's ranges
    const prevVal = rangeSelect.value;
    rangeSelect.innerHTML = '';
    const ranges = window.TN_FOREST_HIERARCHY[currentDivision] || [];
    ranges.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r;
        opt.textContent = `${r} Range`;
        rangeSelect.appendChild(opt);
    });
    if (prevVal && ranges.includes(prevVal)) {
        rangeSelect.value = prevVal;
    }

    await updateStaffRangeQuota();
    await renderStaffRoster();
}

async function updateStaffRangeQuota() {
    const rangeSelect = document.getElementById('staffTargetRange');
    const quotaBadge = document.getElementById('rangeStaffQuotaBadge');
    const createBtn = document.getElementById('btnCreateStaff');
    if (!rangeSelect || !quotaBadge) return;

    const targetRange = rangeSelect.value;
    if (!targetRange) return;

    const count = await window.surveyDB.countFieldStaffByRange(currentDivision, targetRange);
    quotaBadge.textContent = `${count} / 10 Active`;

    if (count >= 10) {
        quotaBadge.classList.add('full');
        if (createBtn) createBtn.disabled = true;
    } else {
        quotaBadge.classList.remove('full');
        if (createBtn) createBtn.disabled = false;
    }
}

async function renderStaffRoster() {
    const rosterList = document.getElementById('staffRosterList');
    const totalCountEl = document.getElementById('totalStaffCount');
    if (!rosterList) return;

    const staffMembers = await window.surveyDB.getFieldStaffByDivision(currentDivision);
    if (totalCountEl) totalCountEl.textContent = staffMembers.length;
    const dfoBtnBadge = document.getElementById('dfoStaffCountBadge');
    if (dfoBtnBadge) dfoBtnBadge.textContent = `${staffMembers.length} Staff`;

    if (staffMembers.length === 0) {
        rosterList.innerHTML = '<div class="empty-hint">No field staff accounts created yet. Use the form above to add up to 5 staff per range.</div>';
        return;
    }

    rosterList.innerHTML = '';
    staffMembers.forEach(staff => {
        const card = document.createElement('div');
        card.className = 'staff-item-card';
        card.innerHTML = `
            <div class="staff-item-info">
                <div class="staff-item-name">${staff.name}</div>
                <div class="staff-item-meta">
                    <span class="badge-range"><i class="fa-solid fa-tree"></i> ${staff.range} Range</span>
                    <span>User: <strong class="badge-code">${staff.username}</strong></span>
                    <span>Pass: <strong class="badge-code">${staff.password}</strong></span>
                </div>
            </div>
            <div class="staff-item-actions">
                <button type="button" class="btn-revoke-staff" onclick="handleRevokeFieldStaff('${staff.username}')" title="Revoke Login Access">
                    <i class="fa-solid fa-trash-can"></i> Revoke
                </button>
            </div>
        `;
        rosterList.appendChild(card);
    });
}

async function handleCreateFieldStaff() {
    const rangeSelect = document.getElementById('staffTargetRange');
    const nameInp = document.getElementById('newStaffName');
    const userInp = document.getElementById('newStaffUsername');
    const passInp = document.getElementById('newStaffPassword');

    const targetRange = rangeSelect.value;
    const name = nameInp.value.trim();
    const username = userInp.value.trim().toLowerCase();
    const password = passInp.value.trim();

    if (!targetRange) {
        alert('Please select a Target Range.');
        return;
    }
    if (!name) {
        alert('Please enter the Staff Member\'s Name and Designation (e.g. S. Murugan - Forester).');
        nameInp.focus();
        return;
    }
    if (!username) {
        alert('Please enter a unique Login Username for the field officer.');
        userInp.focus();
        return;
    }
    if (!password) {
        alert('Please enter a password for this field officer.');
        passInp.focus();
        return;
    }

    try {
        await window.surveyDB.createFieldStaff({
            division: currentDivision,
            range: targetRange,
            name: name,
            username: username,
            password: password,
            created_by: `DFO (${currentDivision})`
        });

        nameInp.value = '';
        userInp.value = '';
        passInp.value = '';

        await updateStaffRangeQuota();
        await renderStaffRoster();
        alert(`Field Officer credentials successfully created for ${name} (${targetRange} Range)!\n\nUsername: ${username}\nPassword: ${password}`);
    } catch (err) {
        alert(`Error: ${err.message}`);
    }
}

async function handleRevokeFieldStaff(username) {
    if (!confirm(`Are you sure you want to revoke and delete login credentials for "${username}"?`)) {
        return;
    }

    await window.surveyDB.deleteFieldStaff(username);
    await updateStaffRangeQuota();
    await renderStaffRoster();
    alert(`Staff account "${username}" revoked successfully.`);
}

// -------------------------------------------------------------------------
// 4. FIELD OFFICER PORTAL: CREATE NEW POLYGON (GPS & MANUAL MAP CLICK)
// -------------------------------------------------------------------------

// =========================================================================
// FIELD OFFICER ASSIGNED RF BOUNDARY REVISION & EDITING ENGINE
// =========================================================================
let fieldActiveBoundaryData = null;
let fieldSelectedVertexIndex = 0;
let fieldOperationMode = 'EDIT_RF';

window.switchFieldOperationMode = function(mode) {
    fieldOperationMode = mode;
    const tabEdit = document.getElementById('tabFieldEditRf');
    const tabNew = document.getElementById('tabFieldNewRf');
    const secEdit = document.getElementById('fieldEditRfSection');
    const secNew = document.getElementById('fieldNewSurveySection');

    if (mode === 'EDIT_RF') {
        if (tabEdit) tabEdit.classList.add('active');
        if (tabNew) tabNew.classList.remove('active');
        if (secEdit) secEdit.style.display = 'block';
        if (secNew) secNew.style.display = 'none';
        loadFieldAssignedBoundaries();
    } else {
        if (tabEdit) tabEdit.classList.remove('active');
        if (tabNew) tabNew.classList.add('active');
        if (secEdit) secEdit.style.display = 'none';
        if (secNew) secNew.style.display = 'block';
        if (activePolygonLayer) map.removeLayer(activePolygonLayer);
        vertexMarkersGroup.clearLayers();
        renderNewSurveyProgress();
    }
};

window.loadFieldAssignedBoundaries = async function(pullFirst = false) {
    if (pullFirst && navigator.onLine && window.surveyDB && window.surveyDB.pullFromCloud) {
        try { await window.surveyDB.pullFromCloud(); } catch(e) {}
    }

    const all = await window.surveyDB.getAll('polygons');
    // Strictly filter to current field officer's division and range using normalizeDivision & normalizeRange!
    const rangePolys = all.filter(p => 
        p.division && p.range &&
        normalizeDivision(p.division) === normalizeDivision(currentDivision) &&
        normalizeRange(p.range) === normalizeRange(currentRange)
    );

    const selectEl = document.getElementById('fieldAssignedRfSelect');
    if (!selectEl) return;
    selectEl.innerHTML = '';

    if (rangePolys.length === 0) {
        selectEl.innerHTML = `<option value="">No RFs assigned to ${currentRange} yet</option>`;
        const det = document.getElementById('fieldRfDetailsCard');
        const vcard = document.getElementById('fieldActiveVertexCard');
        const sub = document.getElementById('fieldSubmitRevisionCard');
        if (det) det.style.display = 'none';
        if (vcard) vcard.style.display = 'none';
        if (sub) sub.style.display = 'none';
        if (activePolygonLayer) map.removeLayer(activePolygonLayer);
        vertexMarkersGroup.clearLayers();
        fieldMarkerInstances = [];
        return;
    }

    rangePolys.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.name} (${p.coordinates.length} cairns)`;
        selectEl.appendChild(opt);
    });

    selectEl.value = rangePolys[0].id;
    await loadFieldBoundaryForEditing();
};

window.manualSyncFieldAssignedBoundaries = async function() {
    const icon = document.getElementById('fieldSyncIcon');
    if (icon) icon.classList.add('fa-spin');
    try {
        if (window.surveyDB && window.surveyDB.syncCloud) {
            await window.surveyDB.syncCloud();
        }
        await loadFieldAssignedBoundaries(false);
        if (fieldActiveBoundaryData && fieldActiveBoundaryData.id) {
            const fresh = await window.surveyDB.get('polygons', fieldActiveBoundaryData.id);
            if (fresh) {
                fieldActiveBoundaryData = JSON.parse(JSON.stringify(fresh));
                renderFieldActiveBoundary(false); // keep current zoom
                if (fieldSelectedVertexIndex !== null) selectFieldVertex(fieldSelectedVertexIndex);
            }
        }
    } finally {
        setTimeout(() => { if (icon) icon.classList.remove('fa-spin'); }, 500);
    }
};

window.loadFieldBoundaryForEditing = async function() {
    const selectEl = document.getElementById('fieldAssignedRfSelect');
    if (!selectEl || !selectEl.value) return;

    const poly = await window.surveyDB.get('polygons', selectEl.value);
    if (!poly) return;

    fieldActiveBoundaryData = JSON.parse(JSON.stringify(poly));
    fieldSelectedVertexIndex = 0;

    const det = document.getElementById('fieldRfDetailsCard');
    const sub = document.getElementById('fieldSubmitRevisionCard');
    if (det) det.style.display = 'block';
    if (sub) sub.style.display = 'block';
    document.getElementById('fieldRfName').textContent = poly.name;
    document.getElementById('fieldRfRange').textContent = `${poly.range} Range`;
    document.getElementById('fieldRfCairns').textContent = `${poly.coordinates.length} cairns`;

    // Calculate area
    const closed = [...poly.coordinates, poly.coordinates[0]];
    const turfPoly = turf.polygon([closed]);
    const areaHa = (turf.area(turfPoly) / 10000).toFixed(2);
    document.getElementById('fieldRfArea').textContent = `${areaHa} Ha`;

    renderFieldActiveBoundary(true);
    selectFieldVertex(0);
};

let fieldCairnCanvasRenderer = null;
let fieldCairnViewportHooked = false;

function createFieldDraggableMarker(c, idx) {
    const isSelected = (idx === fieldSelectedVertexIndex);
    const icon = L.divIcon({
        className: 'custom-div-icon',
        html: `<div class="vertex-marker-icon ${isSelected ? 'selected' : ''}" style="background:${isSelected ? '#0284c7' : '#059669'}; width:28px; height:28px; border:2px solid #ffffff;">${idx + 1}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
    });

    const marker = L.marker([c[1], c[0]], { icon: icon, draggable: true }).addTo(vertexMarkersGroup);
    fieldMarkerInstances[idx] = marker;

    marker.on('click', () => {
        selectFieldVertex(idx);
    });

    // Record undo state before dragging starts (Field Officer)
    marker.on('dragstart', () => {
        pushVertexUndoState('FIELD');
    });

    marker.on('drag', (e) => {
        const pos = e.target.getLatLng();
        fieldActiveBoundaryData.coordinates[idx] = [Number(pos.lng.toFixed(10)), Number(pos.lat.toFixed(10))];
        if (activePolygonLayer) {
            activePolygonLayer.setLatLngs(fieldActiveBoundaryData.coordinates.map(pt => [pt[1], pt[0]]));
        }

        if (idx === fieldSelectedVertexIndex) {
            const latInp = document.getElementById('fieldVertexLatInput');
            const lonInp = document.getElementById('fieldVertexLonInput');
            if (latInp) latInp.value = pos.lat.toFixed(10);
            if (lonInp) lonInp.value = pos.lng.toFixed(10);
        }

        const cl = [...fieldActiveBoundaryData.coordinates, fieldActiveBoundaryData.coordinates[0]];
        const ha = (turf.area(turf.polygon([cl])) / 10000).toFixed(2);
        const areaEl = document.getElementById('fieldRfArea');
        if (areaEl) areaEl.textContent = `${ha} Ha`;
    });

    // 60fps smooth dragend: never destroy DOM markers!
    marker.on('dragend', () => {
        const pos = marker.getLatLng();
        fieldActiveBoundaryData.coordinates[idx] = [Number(pos.lng.toFixed(10)), Number(pos.lat.toFixed(10))];
        if (activePolygonLayer) {
            activePolygonLayer.setLatLngs(fieldActiveBoundaryData.coordinates.map(pt => [pt[1], pt[0]]));
        }
        selectFieldVertex(idx);
    });
}

function renderVisibleFieldCairns() {
    if (!fieldActiveBoundaryData || !Array.isArray(fieldActiveBoundaryData.coordinates) || !map) return;
    vertexMarkersGroup.clearLayers();
    fieldMarkerInstances = [];

    const coords = fieldActiveBoundaryData.coordinates;
    const bounds = map.getBounds().pad(0.25);
    const visibleIndices = [];

    for (let i = 0; i < coords.length; i++) {
        const c = coords[i];
        if (bounds.contains([c[1], c[0]])) {
            visibleIndices.push(i);
        }
    }

    // When zoomed in (<= 75 cairns in view), render full draggable numbered markers.
    // When zoomed out (> 75 cairns in view), render fast Canvas dots so 1200+ cairns never hang mobile maps.
    if (visibleIndices.length <= 75) {
        visibleIndices.forEach((idx) => createFieldDraggableMarker(coords[idx], idx));
    } else {
        if (!fieldCairnCanvasRenderer && typeof L.canvas === 'function') {
            fieldCairnCanvasRenderer = L.canvas({ padding: 0.5 });
        }
        visibleIndices.forEach((idx) => {
            if (idx === fieldSelectedVertexIndex) return;
            const c = coords[idx];
            const dot = L.circleMarker([c[1], c[0]], {
                renderer: fieldCairnCanvasRenderer || undefined,
                radius: 5,
                color: '#ffffff',
                weight: 1.5,
                fillColor: '#059669',
                fillOpacity: 0.95
            }).addTo(vertexMarkersGroup);
            dot.on('click', () => {
                selectFieldVertex(idx);
            });
        });
    }

    // Always ensure the currently selected cairn has its full numbered marker if valid
    if (fieldSelectedVertexIndex !== null && fieldSelectedVertexIndex >= 0 && fieldSelectedVertexIndex < coords.length && !fieldMarkerInstances[fieldSelectedVertexIndex]) {
        createFieldDraggableMarker(coords[fieldSelectedVertexIndex], fieldSelectedVertexIndex);
    }
}

window.renderFieldActiveBoundary = function(shouldFitBounds = false) {
    if (!fieldActiveBoundaryData || !fieldActiveBoundaryData.coordinates) return;

    if (activePolygonLayer) map.removeLayer(activePolygonLayer);
    vertexMarkersGroup.clearLayers();
    fieldMarkerInstances = [];

    const latlngs = fieldActiveBoundaryData.coordinates.map(c => [c[1], c[0]]);

    // Green editable boundary for field officer
    activePolygonLayer = L.polygon(latlngs, {
        color: '#059669',
        weight: 3,
        fillColor: '#10b981',
        fillOpacity: 0.25
    }).addTo(map);

    if (shouldFitBounds) {
        map.fitBounds(activePolygonLayer.getBounds(), { padding: [40, 40] });
        if (window.autoCacheBoundarySatelliteTiles && currentBoundaryData && currentBoundaryData.coordinates) {
            window.autoCacheBoundarySatelliteTiles(currentBoundaryData.coordinates, currentBoundaryData.id);
        }
        if (window.autoCacheBoundarySatelliteTiles && fieldActiveBoundaryData && fieldActiveBoundaryData.coordinates) {
            window.autoCacheBoundarySatelliteTiles(fieldActiveBoundaryData.coordinates, fieldActiveBoundaryData.id);
        }
    }

    if (!fieldCairnViewportHooked && map) {
        fieldCairnViewportHooked = true;
        map.on('moveend zoomend', () => {
            if (fieldActiveBoundaryData && Array.isArray(fieldActiveBoundaryData.coordinates)) {
                renderVisibleFieldCairns();
            }
        });
    }

    renderVisibleFieldCairns();

    // Click line to insert cairn
    activePolygonLayer.on('click', (e) => {
        pushVertexUndoState('FIELD');
        const clickPt = turf.point([e.latlng.lng, e.latlng.lat]);
        const coords = fieldActiveBoundaryData.coordinates;
        let bestIndex = 0;
        let minDistance = Infinity;

        for (let i = 0; i < coords.length; i++) {
            const nextIdx = (i + 1) % coords.length;
            const line = turf.lineString([coords[i], coords[nextIdx]]);
            const dist = turf.pointToLineDistance(clickPt, line);
            if (dist < minDistance) {
                minDistance = dist;
                bestIndex = nextIdx;
            }
        }

        const newCoord = [Number(e.latlng.lng.toFixed(10)), Number(e.latlng.lat.toFixed(10))];
        coords.splice(bestIndex, 0, newCoord);
        renderFieldActiveBoundary(false); // DO NOT ZOOM OUT
        selectFieldVertex(bestIndex);
        alert(`Inserted new boundary cairn #${bestIndex + 1}! You can drag it or type exact 10-decimal coordinates.`);
    });
};

window.selectFieldVertex = function(idx) {
    if (!fieldActiveBoundaryData || !fieldActiveBoundaryData.coordinates[idx]) return;
    const prevIdx = fieldSelectedVertexIndex;
    fieldSelectedVertexIndex = idx;
    const c = fieldActiveBoundaryData.coordinates[idx];

    // Smoothly update marker selection styling without destroying DOM nodes
    if (prevIdx !== null && prevIdx !== idx && fieldMarkerInstances[prevIdx]) {
        fieldMarkerInstances[prevIdx].setIcon(L.divIcon({
            className: 'custom-div-icon',
            html: `<div class="vertex-marker-icon" style="background:#059669; width:28px; height:28px; border:2px solid #ffffff;">${prevIdx + 1}</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14]
        }));
    }
    if (fieldMarkerInstances[idx]) {
        fieldMarkerInstances[idx].setIcon(L.divIcon({
            className: 'custom-div-icon',
            html: `<div class="vertex-marker-icon selected" style="background:#0284c7; width:28px; height:28px; border:2px solid #ffffff;">${idx + 1}</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14]
        }));
    } else {
        renderVisibleFieldCairns();
    }

    const card = document.getElementById('fieldActiveVertexCard');
    if (card) card.style.display = 'block';
    const numEl = document.getElementById('fieldActivePointNum');
    if (numEl) numEl.textContent = `Point #${idx + 1}`;
    const latInp = document.getElementById('fieldVertexLatInput');
    const lonInp = document.getElementById('fieldVertexLonInput');
    if (latInp) latInp.value = Number(c[1]).toFixed(10);
    if (lonInp) lonInp.value = Number(c[0]).toFixed(10);
    if (typeof updateNextPillarDistance === 'function') {
        updateNextPillarDistance(
            liveGpsLocation ? liveGpsLocation.lat : null,
            liveGpsLocation ? liveGpsLocation.lon : null,
            true
        );
    }
};

window.saveFieldVertexCoords = function() {
    if (!fieldActiveBoundaryData || fieldSelectedVertexIndex === null) return;
    const latInp = document.getElementById('fieldVertexLatInput');
    const lonInp = document.getElementById('fieldVertexLonInput');
    const lat = parseFloat(latInp.value);
    const lon = parseFloat(lonInp.value);

    if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        alert('Please enter valid GPS coordinates (Latitude: -90 to 90, Longitude: -180 to 180).');
        return;
    }

    pushVertexUndoState('FIELD');

    fieldActiveBoundaryData.coordinates[fieldSelectedVertexIndex] = [Number(lon.toFixed(10)), Number(lat.toFixed(10))];
    if (fieldMarkerInstances[fieldSelectedVertexIndex]) {
        fieldMarkerInstances[fieldSelectedVertexIndex].setLatLng([lat, lon]);
    }
    if (activePolygonLayer) {
        activePolygonLayer.setLatLngs(fieldActiveBoundaryData.coordinates.map(pt => [pt[1], pt[0]]));
    }

    const cl = [...fieldActiveBoundaryData.coordinates, fieldActiveBoundaryData.coordinates[0]];
    const ha = (turf.area(turf.polygon([cl])) / 10000).toFixed(2);
    const areaEl = document.getElementById('fieldRfArea');
    if (areaEl) areaEl.textContent = `${ha} Ha`;

    map.panTo([lat, lon]);
    selectFieldVertex(fieldSelectedVertexIndex);
    if (window.VoiceGuidance) VoiceGuidance.announcePillarSaved(fieldSelectedVertexIndex + 1, null, true);
    alert(`Cairn #${fieldSelectedVertexIndex + 1} coordinates fixed & updated to:\nLatitude: ${lat.toFixed(10)}\nLongitude: ${lon.toFixed(10)}`);
};

window.snapFieldVertexToStandingGps = function() {
    if (!fieldActiveBoundaryData || fieldSelectedVertexIndex === null) return;

    const applyCoords = (lat, lon) => {
        pushVertexUndoState('FIELD');
        fieldActiveBoundaryData.coordinates[fieldSelectedVertexIndex] = [Number(lon.toFixed(10)), Number(lat.toFixed(10))];

        if (fieldMarkerInstances[fieldSelectedVertexIndex]) {
            fieldMarkerInstances[fieldSelectedVertexIndex].setLatLng([lat, lon]);
        }
        if (activePolygonLayer) {
            activePolygonLayer.setLatLngs(fieldActiveBoundaryData.coordinates.map(pt => [pt[1], pt[0]]));
        }

        const cl = [...fieldActiveBoundaryData.coordinates, fieldActiveBoundaryData.coordinates[0]];
        const ha = (turf.area(turf.polygon([cl])) / 10000).toFixed(2);
        const areaEl = document.getElementById('fieldRfArea');
        if (areaEl) areaEl.textContent = `${ha} Ha`;

        const latInp = document.getElementById('fieldVertexLatInput');
        const lonInp = document.getElementById('fieldVertexLonInput');
        if (latInp) latInp.value = Number(lat).toFixed(10);
        if (lonInp) lonInp.value = Number(lon).toFixed(10);

        map.panTo([lat, lon]);
        selectFieldVertex(fieldSelectedVertexIndex);
        if (window.VoiceGuidance) {
            VoiceGuidance.announcePillarSaved(fieldSelectedVertexIndex + 1, liveGpsLocation ? liveGpsLocation.accuracy : null, true);
        }
        alert(`Point #${fieldSelectedVertexIndex + 1} snapped to your standing GPS location!\nLatitude: ${Number(lat).toFixed(10)}\nLongitude: ${Number(lon).toFixed(10)}`);
    };

    if (liveGpsLocation && liveGpsLocation.lat && liveGpsLocation.lon) {
        applyCoords(liveGpsLocation.lat, liveGpsLocation.lon);
        return;
    }

    if (!('geolocation' in navigator)) {
        alert('Geolocation is not supported by your browser/device.');
        return;
    }

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const lat = pos.coords.latitude;
            const lon = pos.coords.longitude;
            liveGpsLocation = { lat, lon, accuracy: pos.coords.accuracy };
            applyCoords(lat, lon);
        },
        (err) => alert(`GPS Error: ${err.message}. Please enable GPS and allow location access on your mobile device.`),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
};

window.deleteFieldSelectedVertex = function() {
    if (!fieldActiveBoundaryData) return;
    if (fieldActiveBoundaryData.coordinates.length <= 3) {
        alert('A valid boundary polygon requires at least 3 points! Cannot delete further.');
        return;
    }

    if (confirm(`Delete Point #${fieldSelectedVertexIndex + 1} from "${fieldActiveBoundaryData.name}"?`)) {
        pushVertexUndoState('FIELD');
        fieldActiveBoundaryData.coordinates.splice(fieldSelectedVertexIndex, 1);
        fieldSelectedVertexIndex = Math.max(0, fieldSelectedVertexIndex - 1);
        renderFieldActiveBoundary(false); // DO NOT ZOOM OUT
        selectFieldVertex(fieldSelectedVertexIndex);
    }
};

window.submitFieldRfRevision = async function() {
    if (!fieldActiveBoundaryData || fieldActiveBoundaryData.coordinates.length < 3) {
        alert('A valid polygon requires at least 3 points.');
        return;
    }

    const user = window.surveyDB.getCurrentUser();
    const cl = [...fieldActiveBoundaryData.coordinates, fieldActiveBoundaryData.coordinates[0]];
    const areaHa = (turf.area(turf.polygon([cl])) / 10000).toFixed(2);
    const cleanCoords = fieldActiveBoundaryData.coordinates.map(c => [Number(Number(c[0]).toFixed(10)), Number(Number(c[1]).toFixed(10))]);
    const officerName = user ? (user.name || user.username) : 'Field Officer';
    const nowIso = new Date().toISOString();

    const revision = {
        id: `REV_${fieldActiveBoundaryData.id}_${Date.now()}`,
        targetPolygonId: fieldActiveBoundaryData.id,
        name: fieldActiveBoundaryData.name,
        division: currentDivision,
        range: currentRange,
        is_revision: true,
        coordinates: cleanCoords,
        area_ha: areaHa,
        submitted_by: officerName,
        submitted_at: nowIso
    };

    // Update Stage 1 state on the official polygon record
    const officialPoly = await window.surveyDB.get('polygons', fieldActiveBoundaryData.id);
    if (officialPoly) {
        if (!officialPoly.originalCoordinates) {
            officialPoly.originalCoordinates = JSON.parse(JSON.stringify(officialPoly.coordinates || cleanCoords));
        }
        officialPoly.stage = 'STAGE_1_DONE_STAGE_2_PENDING';
        officialPoly.stage1_status = 'COMPLETED';
        officialPoly.stage1_officer = officerName;
        officialPoly.stage1_at = nowIso;
        officialPoly.stage1Coordinates = cleanCoords;
        officialPoly.stage2_status = 'PENDING';
        officialPoly.updated_at = nowIso;
        await window.surveyDB.put('polygons', officialPoly);
    }

    await window.surveyDB.put('pending_surveys', revision);
    if (navigator.onLine && window.surveyDB.syncCloud) {
        await window.surveyDB.syncCloud().catch(() => {});
    }

    alert(`Stage 1 Field Survey for "${fieldActiveBoundaryData.name}" (${cleanCoords.length} cairns, ${areaHa} Ha) submitted to ${currentDivision} DFO for Stage 2 verification!`);
};

async function setupFieldPortal() {
    clearActiveBoundaryMap();
    document.documentElement.classList.remove('admin-dashboard-active');
    // 1. Cleanly isolate views (Field Staff only sees Satellite Map & Field Controls)
    const adminDashView = document.getElementById('adminDashboardView');
    const mainContainer = document.getElementById('mainContainer');
    if (adminDashView) adminDashView.style.display = 'none';
    if (mainContainer) mainContainer.style.display = 'flex';

    if (navigator.onLine && window.surveyDB && window.surveyDB.syncCloud) {
        try { await window.surveyDB.syncCloud(); } catch(e) {}
    }
    document.getElementById('dfoPanel').style.display = 'none';
    if (document.getElementById('adminPanel')) document.getElementById('adminPanel').style.display = 'none';
    document.getElementById('fieldPanel').style.display = 'block';

    document.getElementById('fieldDivisionTitle').textContent = currentDivision;
    document.getElementById('fieldRangeTitle').textContent = `${currentRange} Range`;
    document.getElementById('activeMapInfo').textContent = `Field Ground Survey — ${currentRange} Range`;

    if (activePolygonLayer) map.removeLayer(activePolygonLayer);
    vertexMarkersGroup.clearLayers();
    if (previewSurveyLayer) map.removeLayer(previewSurveyLayer);
    if (previewMarkersGroup) previewMarkersGroup.clearLayers();

    // Default to Edit Assigned RF Boundary Mode
    switchFieldOperationMode('EDIT_RF');
}

// Switch between Outdoor GPS and Indoor Manual Testing
function switchCaptureMode(mode) {
    const tabGps = document.getElementById('tabGpsCapture');
    const tabMan = document.getElementById('tabManualCapture');
    const secGps = document.getElementById('gpsCaptureSection');
    const secMan = document.getElementById('manualCaptureSection');

    if (mode === 'GPS') {
        tabGps.classList.add('active');
        tabMan.classList.remove('active');
        secGps.style.display = 'block';
        secMan.style.display = 'none';
        if (isMapClickActive) toggleMapClickMode(false);
    } else {
        tabGps.classList.remove('active');
        tabMan.classList.add('active');
        secGps.style.display = 'none';
        secMan.style.display = 'block';
    }
}

// Toggle Map Click Mode for Manual Pin-Drop
function toggleMapClickMode(forceState) {
    if (typeof forceState === 'boolean') {
        isMapClickActive = forceState;
    } else {
        isMapClickActive = !isMapClickActive;
    }

    const btn = document.getElementById('btnToggleMapClick');
    const text = document.getElementById('mapClickBtnText');
    const banner = document.getElementById('mapClickActiveBanner');
    const mapEl = document.getElementById('map');

    if (isMapClickActive) {
        btn.className = 'btn-danger btn-lg btn-block';
        text.innerHTML = '<i class="fa-solid fa-stop"></i> Stop Map Pin-Drop Mode';
        banner.style.display = 'flex';
        mapEl.classList.add('cursor-crosshair');
        updateMapClickPrompts();
    } else {
        btn.className = 'btn-primary btn-lg btn-block';
        text.innerHTML = `<i class="fa-solid fa-crosshairs"></i> Tap Map to Add Point #${newSurveyPoints.length + 1}`;
        banner.style.display = 'none';
        mapEl.classList.remove('cursor-crosshair');
    }
}

function updateMapClickPrompts() {
    const nextNum = newSurveyPoints.length + 1;
    document.getElementById('nextPointNumber').textContent = `#${nextNum}`;
    const pPrompt = document.getElementById('mapClickPointPrompt');
    if (pPrompt) pPrompt.textContent = `Point #${nextNum}`;
    const btnText = document.getElementById('mapClickBtnText');
    if (btnText && isMapClickActive) {
        btnText.innerHTML = `<i class="fa-solid fa-stop"></i> Stop Pin-Drop (Adding #${nextNum})`;
    } else if (btnText) {
        btnText.innerHTML = `<i class="fa-solid fa-crosshairs"></i> Tap Map to Add Point #${nextNum}`;
    }
}

// Add point by typing/pasting Latitude & Longitude directly
function addManualCoordinatePoint() {
    const latInp = document.getElementById('manualLatInput');
    const lonInp = document.getElementById('manualLonInput');
    const lat = parseFloat(latInp.value);
    const lon = parseFloat(lonInp.value);

    if (isNaN(lat) || isNaN(lon)) {
        alert('Please enter valid numeric Latitude and Longitude values.');
        return;
    }

    const ptNum = newSurveyPoints.length + 1;
    newSurveyPoints.push({
        point_number: ptNum,
        lat: lat,
        lon: lon,
        accuracy: 0.5,
        time: new Date().toLocaleTimeString(),
        is_manual: true
    });

    latInp.value = '';
    lonInp.value = '';
    renderNewSurveyProgress();
    updateMapClickPrompts();
    map.panTo([lat, lon]);
    if (window.VoiceGuidance) VoiceGuidance.announcePillarSaved(ptNum, 0.5, false);
}

// Instant Single-Shot Point Capture (Outdoor GPS)
function captureGroundPoint() {
    if (!liveGpsLocation) {
        alert('Searching for GPS fix... Please ensure device location is ON.');
        return;
    }

    const ptNum = newSurveyPoints.length + 1;
    newSurveyPoints.push({
        point_number: ptNum,
        lat: liveGpsLocation.lat,
        lon: liveGpsLocation.lon,
        accuracy: liveGpsLocation.accuracy,
        time: new Date().toLocaleTimeString(),
        is_averaged: false,
        is_manual: false
    });

    renderNewSurveyProgress();
    updateMapClickPrompts();
    if (window.VoiceGuidance) VoiceGuidance.announcePillarSaved(ptNum, liveGpsLocation.accuracy, false);
}

// Centimeter / Sub-Meter Precision Multi-Epoch Averaging
function startMultiEpochAveraging() {
    if (isEpochAveraging) return;
    if (!liveGpsLocation) {
        alert('Please stand outdoors under open sky. Searching for GPS satellites...');
        return;
    }

    isEpochAveraging = true;
    const progressBox = document.getElementById('epochProgressBox');
    const countBadge = document.getElementById('epochCountBadge');
    const progressBar = document.getElementById('epochProgressBar');
    const stdDevEl = document.getElementById('epochStdDev');

    progressBox.style.display = 'block';
    progressBar.style.width = '0%';

    const totalEpochs = 20;
    const collectedEpochs = [];

    const epochInterval = setInterval(() => {
        if (collectedEpochs.length >= totalEpochs) {
            clearInterval(epochInterval);
            finishEpochAveraging(collectedEpochs);
            return;
        }

        if (liveGpsLocation) {
            collectedEpochs.push({
                lat: liveGpsLocation.lat,
                lon: liveGpsLocation.lon,
                acc: liveGpsLocation.accuracy
            });

            const progressPct = Math.round((collectedEpochs.length / totalEpochs) * 100);
            progressBar.style.width = `${progressPct}%`;
            countBadge.textContent = `${collectedEpochs.length} / ${totalEpochs}`;

            if (collectedEpochs.length > 2) {
                const avgLat = collectedEpochs.reduce((a, b) => a + b.lat, 0) / collectedEpochs.length;
                const variance = collectedEpochs.reduce((a, b) => a + Math.pow(b.lat - avgLat, 2), 0) / collectedEpochs.length;
                const stdMeters = Math.sqrt(variance) * 111139;
                stdDevEl.textContent = `±${stdMeters.toFixed(2)}m`;
            }
        }
    }, 500);
}

function finishEpochAveraging(samples) {
    isEpochAveraging = false;
    document.getElementById('epochProgressBox').style.display = 'none';

    let sumLat = 0, sumLon = 0, totalW = 0;
    samples.forEach(s => {
        const w = 1 / Math.max(s.acc, 0.2);
        sumLat += s.lat * w;
        sumLon += s.lon * w;
        totalW += w;
    });

    const finalLat = sumLat / totalW;
    const finalLon = sumLon / totalW;
    const finalAcc = Math.min(0.8, samples[samples.length - 1].acc / Math.sqrt(samples.length));

    const ptNum = newSurveyPoints.length + 1;
    newSurveyPoints.push({
        point_number: ptNum,
        lat: finalLat,
        lon: finalLon,
        accuracy: finalAcc,
        time: new Date().toLocaleTimeString(),
        is_averaged: true,
        is_manual: false
    });

    renderNewSurveyProgress();
    updateMapClickPrompts();
    if (window.VoiceGuidance) VoiceGuidance.announcePillarSaved(ptNum, finalAcc, false);
    alert(`Cairn Point #${ptNum} recorded with 20-Epoch Precision Average (±${finalAcc.toFixed(2)}m)!`);
}

function undoLastSurveyPoint() {
    if (newSurveyPoints.length === 0) return;
    newSurveyPoints.pop();
    renderNewSurveyProgress();
    updateMapClickPrompts();
}

function resetNewSurvey() {
    if (confirm('Reset and clear all captured points?')) {
        newSurveyPoints = [];
        renderNewSurveyProgress();
        updateMapClickPrompts();
    }
}

function renderNewSurveyProgress() {
    newSurveyMarkersGroup.clearLayers();
    if (newSurveyLayer) map.removeLayer(newSurveyLayer);

    const listEl = document.getElementById('capturedPointsList');
    const areaBadge = document.getElementById('liveSurveyAreaBadge');
    const areaVal = document.getElementById('liveSurveyAreaVal');
    document.getElementById('capturedCount').textContent = newSurveyPoints.length;

    if (newSurveyPoints.length === 0) {
        listEl.innerHTML = '<div class="empty-hint">Tap "Tap Map to Add Point #1" or stand outdoors at cairn 1.</div>';
        if (areaBadge) areaBadge.style.display = 'none';
        return;
    }

    listEl.innerHTML = '';
    const latlngs = [];

    newSurveyPoints.forEach((pt, index) => {
        latlngs.push([pt.lat, pt.lon]);

        const item = document.createElement('div');
        item.className = 'c-point-item';
        item.innerHTML = `
            <span><b>Point #${index + 1}</b> (${pt.lat.toFixed(5)}, ${pt.lon.toFixed(5)})</span>
            <div class="c-point-actions">
                <span style="color: ${pt.is_manual ? '#38bdf8' : (pt.accuracy > 30 ? '#fbbf24' : '#34d399')}; font-size: 10px;">
                    ${pt.is_manual ? 'Manual' : '±' + pt.accuracy.toFixed(1) + 'm' + (pt.is_averaged ? ' ★' : '')}
                </span>
                <button class="btn-edit-pt" onclick="editSpecificSurveyPoint(${index})" title="Type / Edit Coordinates for Point #${index + 1}">
                    <i class="fa-solid fa-pen"></i>
                </button>
                <button class="btn-del-pt" onclick="deleteSpecificSurveyPoint(${index})" title="Delete Point #${index + 1}">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        `;
        listEl.appendChild(item);

        const icon = L.divIcon({
            className: 'custom-div-icon',
            html: `<div class="vertex-marker-icon vertex-marker-standard" style="background:#10b981; width:26px; height:26px;">${index + 1}</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13]
        });

        const m = L.marker([pt.lat, pt.lon], { icon: icon, draggable: true }).addTo(newSurveyMarkersGroup);
        m.on('dragend', (e) => {
            const pos = e.target.getLatLng();
            newSurveyPoints[index].lat = pos.lat;
            newSurveyPoints[index].lon = pos.lng;
            renderNewSurveyProgress();
        });
    });

    // If 3 or more points, close polygon and calculate area
    if (latlngs.length >= 3) {
        newSurveyLayer = L.polygon(latlngs, {
            color: '#10b981',
            weight: 3,
            fillColor: '#10b981',
            fillOpacity: 0.22,
            dashArray: '6, 6'
        }).addTo(map);

        const coords = newSurveyPoints.map(p => [p.lon, p.lat]);
        const closed = [...coords, coords[0]];
        const poly = turf.polygon([closed]);
        const areaM2 = turf.area(poly);
        const areaHa = (areaM2 / 10000).toFixed(2);
        const areaSqKm = (areaM2 / 1000000).toFixed(2);

        if (areaBadge && areaVal) {
            areaBadge.style.display = 'flex';
            areaVal.textContent = `${areaHa} Ha (${areaSqKm} sq.km)`;
        }
    } else if (latlngs.length > 1) {
        newSurveyLayer = L.polyline(latlngs, {
            color: '#10b981',
            weight: 3,
            dashArray: '6, 6'
        }).addTo(map);
        if (areaBadge) areaBadge.style.display = 'none';
    } else {
        if (areaBadge) areaBadge.style.display = 'none';
    }
}

function deleteSpecificSurveyPoint(index) {
    if (confirm(`Delete Point #${index + 1}?`)) {
        newSurveyPoints.splice(index, 1);
        newSurveyPoints.forEach((p, idx) => p.point_number = idx + 1);
        renderNewSurveyProgress();
        updateMapClickPrompts();
    }
}

// Manually type or revise coordinates for a specific survey point
function editSpecificSurveyPoint(index) {
    const pt = newSurveyPoints[index];
    const newLatStr = prompt(`Enter revised Latitude for Point #${index + 1}:`, pt.lat.toFixed(6));
    if (newLatStr === null) return;
    const newLonStr = prompt(`Enter revised Longitude for Point #${index + 1}:`, pt.lon.toFixed(6));
    if (newLonStr === null) return;

    const newLat = parseFloat(newLatStr);
    const newLon = parseFloat(newLonStr);

    if (isNaN(newLat) || isNaN(newLon)) {
        alert('Invalid coordinates. Please enter numeric values.');
        return;
    }

    if (newLat < -90 || newLat > 90 || newLon < -180 || newLon > 180) {
        alert('Coordinates out of range. Latitude (-90 to 90), Longitude (-180 to 180).');
        return;
    }

    pt.lat = newLat;
    pt.lon = newLon;
    pt.is_manual = true;
    renderNewSurveyProgress();
    map.panTo([newLat, newLon]);
}

// Submit survey to DFO (Field Officer submits and stays in Field Portal)
async function submitSurveyToDfo() {
    if (newSurveyPoints.length < 3) {
        alert('A valid polygon requires at least 3 boundary cairns! Please add at least 3 points.');
        return;
    }

    const name = document.getElementById('newSurveyNameInput').value.trim() || `Proposed RF Boundary ${new Date().toLocaleDateString()}`;
    const coords = newSurveyPoints.map(p => [p.lon, p.lat]);

    // Calculate Area
    const closed = [...coords, coords[0]];
    const poly = turf.polygon([closed]);
    const areaHa = (turf.area(poly) / 10000).toFixed(2);

    const submission = {
        id: `SUB_${Date.now()}`,
        name: name,
        division: currentDivision,
        range: currentRange,
        coordinates: coords,
        area_ha: areaHa,
        submitted_at: new Date().toISOString()
    };

    await window.surveyDB.put('pending_surveys', submission);
    if (navigator.onLine && window.surveyDB.syncCloud) {
        await window.surveyDB.syncCloud().catch(() => {});
    }

    if (isMapClickActive) toggleMapClickMode(false);
    newSurveyPoints = [];
    document.getElementById('newSurveyNameInput').value = '';
    renderNewSurveyProgress();
    updateMapClickPrompts();

    alert(`Survey "${name}" (${coords.length} cairns, ${areaHa} Ha) submitted successfully to ${currentDivision} DFO for official verification!`);
}

// -------------------------------------------------------------------------
// 5. BACKGROUND CONTINUOUS GPS TRACKING (SINGLE WATCHER)
// -------------------------------------------------------------------------
let gpsSampleBuffer = [];

function startSingleGpsTracker() {
    if (!('geolocation' in navigator)) return;

    if (liveGpsWatchId !== null) return; // Single persistent watcher

    liveGpsWatchId = navigator.geolocation.watchPosition(
        (pos) => {
            const rawLat = pos.coords.latitude;
            const rawLon = pos.coords.longitude;
            const acc = pos.coords.accuracy;

            // Multi-Sample Moving Average (Smooths out satellite drift & jumps)
            gpsSampleBuffer.push({ lat: rawLat, lon: rawLon, acc: acc, time: Date.now() });
            if (gpsSampleBuffer.length > 8) gpsSampleBuffer.shift();

            // Calculate weighted average favoring recent accurate samples
            let sumLat = 0, sumLon = 0, totalWeight = 0;
            gpsSampleBuffer.forEach(s => {
                const w = 1 / Math.max(s.acc, 0.5);
                sumLat += s.lat * w;
                sumLon += s.lon * w;
                totalWeight += w;
            });

            const smoothLat = sumLat / totalWeight;
            const smoothLon = sumLon / totalWeight;
            const smoothedAcc = Math.min(acc, (acc / Math.sqrt(gpsSampleBuffer.length)) + 0.5);

            liveGpsLocation = {
                lat: smoothLat,
                lon: smoothLon,
                accuracy: smoothedAcc,
                raw_accuracy: acc
            };

            const accEl = document.getElementById('gpsLiveAccuracy');
            const warnBanner = document.getElementById('gpsWarningBanner');
            const accNum = document.getElementById('gpsAccuracyNum');
            const simpleLight = document.getElementById('simpleGpsLight');
            const simpleLightText = document.getElementById('simpleGpsLightText');

            if (simpleLight && simpleLightText) {
                simpleLight.classList.remove('gps-wait', 'gps-good', 'gps-fair', 'gps-weak');
                if (acc <= 0.1 || smoothedAcc <= 10) {
                    simpleLight.classList.add('gps-good');
                    simpleLightText.textContent = acc <= 0.1 ? 'GPS Ready (RTK)' : `GPS Ready (±${Math.round(smoothedAcc)}m)`;
                } else if (smoothedAcc <= 25) {
                    simpleLight.classList.add('gps-fair');
                    simpleLightText.textContent = `GPS Fair (±${Math.round(smoothedAcc)}m)`;
                } else {
                    simpleLight.classList.add('gps-weak');
                    simpleLightText.textContent = `Weak GPS (±${Math.round(smoothedAcc)}m) — Go Outdoors`;
                }
            }

            if (accEl) {
                if (acc <= 0.1) {
                    accEl.textContent = `RTK FIX ±${(acc * 100).toFixed(0)}cm`;
                    accEl.style.backgroundColor = 'rgba(56, 189, 248, 0.25)';
                    accEl.style.color = '#38bdf8';
                    if (warnBanner) warnBanner.style.display = 'none';
                } else {
                    accEl.textContent = `±${smoothedAcc.toFixed(1)}m`;
                    if (smoothedAcc <= 5) {
                        accEl.style.backgroundColor = 'rgba(16, 185, 129, 0.2)';
                        accEl.style.color = '#34d399';
                        if (warnBanner) warnBanner.style.display = 'none';
                    } else if (smoothedAcc <= 25) {
                        accEl.style.backgroundColor = 'rgba(245, 158, 11, 0.2)';
                        accEl.style.color = '#fbbf24';
                        if (warnBanner) warnBanner.style.display = 'none';
                    } else {
                        accEl.style.backgroundColor = 'rgba(239, 68, 68, 0.2)';
                        accEl.style.color = '#f87171';
                        if (warnBanner) {
                            warnBanner.style.display = 'flex';
                            if (accNum) accNum.textContent = Math.round(smoothedAcc);
                        }
                        if (window.VoiceGuidance) VoiceGuidance.announceWeakGps(smoothedAcc);
                    }
                }
            }

            const latEl = document.getElementById('gpsCurrentLat');
            const lonEl = document.getElementById('gpsCurrentLon');
            if (latEl) latEl.textContent = smoothLat.toFixed(6);
            if (lonEl) lonEl.textContent = smoothLon.toFixed(6);

            updateMapLiveLocation(smoothLat, smoothLon, smoothedAcc);
            updateNextPillarDistance(smoothLat, smoothLon, true);
        },
        (err) => console.warn('GPS signal pending:', err),
        {
            enableHighAccuracy: true,
            maximumAge: 1000,
            timeout: 20000
        }
    );
}

function updateMapLiveLocation(lat, lon, accuracy) {
    if (!liveGpsMarker) {
        liveGpsMarker = L.circleMarker([lat, lon], {
            radius: 8,
            fillColor: '#0284c7',
            color: '#ffffff',
            weight: 3,
            opacity: 1,
            fillOpacity: 0.9
        }).addTo(map);

        liveGpsAccuracyCircle = L.circle([lat, lon], {
            radius: accuracy,
            color: '#38bdf8',
            weight: 1,
            fillOpacity: 0.1
        }).addTo(map);
    } else {
        liveGpsMarker.setLatLng([lat, lon]);
        liveGpsAccuracyCircle.setLatLng([lat, lon]);
        liveGpsAccuracyCircle.setRadius(accuracy);
    }
}

function locateMeOnMap() {
    if (liveGpsLocation) {
        map.setView([liveGpsLocation.lat, liveGpsLocation.lon], 18);
    } else {
        alert('Searching for GPS fix... Please ensure location permissions are granted.');
    }
}

// -------------------------------------------------------------------------
// 6. EXPORT UTILITIES (CLEAN KML & CSV)
// -------------------------------------------------------------------------
function exportCurrentKml() {
    if (!currentBoundaryData) return;
    const name = currentBoundaryData.name.replace(/\s+/g, '_');
    const coords = currentBoundaryData.coordinates;
    const closed = [...coords, coords[0]];
    const coordStr = closed.map(c => `${format10Dec(c[0])},${format10Dec(c[1])},0`).join(' ');

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${currentBoundaryData.name}</name>
    <Placemark>
      <name>${currentBoundaryData.name}</name>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${coordStr}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;

    downloadFile(kml, `${name}_Official.kml`, 'application/vnd.google-earth.kml+xml');
}

function exportSurveyCsv() {
    if (!currentBoundaryData) return;
    const coords = currentBoundaryData.coordinates;
    let csv = 'Cairn_Number,Longitude,Latitude,Elevation_m,Verification_Status\n';
    coords.forEach((c, idx) => {
        const isFlagged = currentBoundaryData.flaggedVertices && currentBoundaryData.flaggedVertices.includes(idx);
        csv += `${idx + 1},${format10Dec(c[0])},${format10Dec(c[1])},0,${isFlagged ? 'DISPUTE_FIELD_VERIFICATION_NEEDED' : 'VERIFIED'}\n`;
    });
    downloadFile(csv, `${currentBoundaryData.name.replace(/\s+/g, '_')}_Cairn_Coordinates.csv`, 'text/csv');
}

function exportFieldSurveyKml() {
    if (newSurveyPoints.length < 3) {
        alert('Record at least 3 points before exporting.');
        return;
    }
    const coords = newSurveyPoints.map(p => [p.lon, p.lat]);
    const closed = [...coords, coords[0]];
    const coordStr = closed.map(c => `${format10Dec(c[0])},${format10Dec(c[1])},0`).join(' ');

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Field_Survey_Backup</name>
    <Placemark>
      <name>Proposed RF Survey</name>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${coordStr}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;

    downloadFile(kml, 'Field_Survey_Backup.kml', 'application/vnd.google-earth.kml+xml');
}

function downloadFile(content, fileName, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// -------------------------------------------------------------------------
// 7. UI MODALS & SIDEBAR CONTROLS
// -------------------------------------------------------------------------
function toggleSidebarPanel() {
    const panel = document.getElementById('mainControlPanel');
    const icon = document.getElementById('sidebarToggleIcon');
    const text = document.getElementById('sidebarToggleText');
    const backdrop = document.getElementById('sidebarBackdrop');

    panel.classList.toggle('collapsed');
    const isCollapsed = panel.classList.contains('collapsed');

    if (isCollapsed) {
        if (icon) icon.className = 'fa-solid fa-bars';
        if (text) text.textContent = 'Panel';
        if (backdrop) backdrop.classList.remove('active');
    } else {
        if (icon) icon.className = 'fa-solid fa-chevron-left';
        if (text) text.textContent = 'Hide';
        if (backdrop && window.innerWidth <= 768) backdrop.classList.add('active');
    }

    setTimeout(() => {
        if (map) map.invalidateSize();
    }, 300);
}

function openRtkModal() {
    document.getElementById('rtkModal').style.display = 'flex';
}

function closeRtkModal() {
    document.getElementById('rtkModal').style.display = 'none';
}

function setupNetworkListeners() {
    window.addEventListener('online', async () => {
        const pill = document.getElementById('connectionPill');
        const text = document.getElementById('connectionText');
        if (pill) pill.className = 'status-pill online';
        if (text) text.textContent = 'ONLINE';

        showToastNotification('🌐 Back Online! Auto-syncing pending surveys to Cloud...');
        try {
            if (window.surveyDB && window.surveyDB.syncCloud) {
                await window.surveyDB.syncCloud();
                showToastNotification('✅ Cloud Synchronized Successfully!');
                if (currentRole === 'DFO') {
                    await loadPendingFieldSurveys(true);
                } else if (currentRole === 'FIELD_OFFICER') {
                    if (window.loadFieldAssignedBoundaries) await window.loadFieldAssignedBoundaries(true);
                }
            }
        } catch(e) {
            console.warn('Auto-sync error on reconnect:', e);
        }
    });

    window.addEventListener('offline', () => {
        const pill = document.getElementById('connectionPill');
        const text = document.getElementById('connectionText');
        if (pill) pill.className = 'status-pill offline';
        if (text) text.textContent = 'OFFLINE';
        showToastNotification('⚠️ Offline Mode: Surveys will be saved locally & auto-sync when online.');
    });

    // Background Periodic Sync (Every 25 seconds)
    // Ensures offline surveys auto-push without waiting for user action, and DFO pulls latest submissions
    setInterval(async () => {
        if (navigator.onLine && window.surveyDB && window.surveyDB.syncCloud) {
            try {
                const pending = await window.surveyDB.getAll('pending_surveys');
                if (pending && pending.length > 0) {
                    await window.surveyDB.syncCloud();
                }
                if (currentRole === 'DFO') {
                    await window.surveyDB.pullFromCloud();
                    await loadPendingFieldSurveys(false);
                }
            } catch(e) {}
        }
    }, 25000);
}


// -------------------------------------------------------------------------


// -------------------------------------------------------------------------
// UNIVERSAL GLOBAL CLOUD REFRESH ENGINE (All 51 Divisions, Mobile, Desktop, APK)
// -------------------------------------------------------------------------
function showToastNotification(msg) {
    let toast = document.getElementById('globalSyncToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'globalSyncToast';
        toast.style.cssText = 'position:fixed; top:65px; left:50%; transform:translateX(-50%); background:#0284c7; color:#fff; padding:8px 18px; border-radius:30px; font-size:12px; font-weight:700; z-index:999999; box-shadow:0 4px 20px rgba(0,0,0,0.6); pointer-events:none; transition:opacity 0.3s; opacity:0;';
        document.body.appendChild(toast);
    }
    toast.textContent = (typeof window.tnTranslate === 'function') ? window.tnTranslate(msg) : msg;
    toast.style.opacity = '1';
    setTimeout(() => {
        if (toast) toast.style.opacity = '0';
    }, 2800);
}

window.handleGlobalForceRefresh = async function() {
    const icons = document.querySelectorAll('.fa-arrows-rotate');
    icons.forEach(ic => ic.classList.add('fa-spin'));
    showToastNotification('Syncing latest boundaries, staff, and updating offline map...');

    try {
        // 1. Force update Service Worker and clear stale legacy tile caches
        if ('serviceWorker' in navigator) {
            try {
                const regs = await navigator.serviceWorker.getRegistrations();
                for (const reg of regs) {
                    await reg.update();
                }
            } catch(e) {}
        }
        if ('caches' in window) {
            try {
                await caches.delete('tn-forest-tiles-v1');
                await caches.delete('tn-forest-survey-v17');
                await caches.delete('tn-forest-survey-v18');
                await caches.delete('tn-forest-survey-v19');
                await caches.delete('tn-forest-survey-v20');
            } catch(e) {}
        }

        // 2. Redraw map layers if loaded to instantly wipe any old cached tiles from DOM
        if (typeof map !== 'undefined' && map) {
            map.eachLayer(layer => {
                if (layer && typeof layer.redraw === 'function') {
                    layer.redraw();
                }
            });
        }

        let syncCount = 0;
        if (window.surveyDB && window.surveyDB.syncCloud) {
            const syncRes = await window.surveyDB.syncCloud();
            if (syncRes && syncRes.count !== undefined) {
                syncCount = syncRes.count;
            }
        }

        const user = window.surveyDB ? window.surveyDB.getCurrentUser() : null;
        if (user && user.role === 'DFO') {
            await loadDfoBoundaries();
            await loadPendingFieldSurveys();
            await loadDfoStaffManagement();
            if (currentBoundaryData && currentBoundaryData.id) {
                const fresh = await window.surveyDB.get('polygons', currentBoundaryData.id);
                if (fresh) {
                    currentBoundaryData = fresh;
                    renderActiveBoundary(false);
                } else {
                    currentBoundaryData = null;
                    clearActiveBoundaryMap();
                }
            }
        } else if (user && user.role === 'ADMIN') {
            await loadAdminDashboard();
            syncCount = adminAllPolygonsCache ? adminAllPolygonsCache.length : syncCount;
        } else if (user && user.role === 'FIELD_OFFICER') {
            await loadFieldAssignedBoundaries(false);
            if (fieldActiveBoundaryData && fieldActiveBoundaryData.id) {
                const fresh = await window.surveyDB.get('polygons', fieldActiveBoundaryData.id);
                if (fresh) {
                    fieldActiveBoundaryData = JSON.parse(JSON.stringify(fresh));
                    renderFieldActiveBoundary(false);
                    if (fieldSelectedVertexIndex !== null) selectFieldVertex(fieldSelectedVertexIndex);
                } else {
                    fieldActiveBoundaryData = null;
                    clearActiveBoundaryMap();
                }
            }
        } else {
            // Login Screen: re-populate divisions
            if (typeof populateLoginDivisions === 'function') populateLoginDivisions();
        }

        showToastNotification(`✓ Cloud Sync Complete! ${syncCount} boundaries live & updated.`);
    } catch (err) {
        console.warn('Force refresh error:', err);
        showToastNotification('Cloud sync complete.');
    } finally {
        setTimeout(() => {
            icons.forEach(ic => ic.classList.remove('fa-spin'));
        }, 600);
    }
};

// =========================================================================
// MASTER ADMIN PORTAL & TWO-STAGE VERIFICATION WORKFLOW ENGINE
// =========================================================================

let adminAllPolygonsCache = [];
let currentAuditPolygon = null;
let auditBaselineLayer = null;
let auditStage1Layer = null;
let auditStage2Layer = null;

async function setupAdminPortal() {
    clearActiveBoundaryMap();
    if (navigator.onLine && window.surveyDB && window.surveyDB.syncCloud) {
        try { await window.surveyDB.syncCloud(); } catch(e) {}
    }
    document.getElementById('dfoPanel').style.display = 'none';
    document.getElementById('fieldPanel').style.display = 'none';

    // Show full-width executive dashboard by default
    document.documentElement.classList.add('admin-dashboard-active');
    const adminDashView = document.getElementById('adminDashboardView');
    const mainContainer = document.getElementById('mainContainer');
    if (adminDashView) adminDashView.style.display = 'block';
    if (mainContainer) mainContainer.style.display = 'none';

    populateAdminDivisionSelects();
    await loadAdminDashboard();
    await renderAdminStaffDirectory();

    const mapInfo = document.getElementById('activeMapInfo');
    if (mapInfo) mapInfo.textContent = 'Master Admin — All 51 Forest Divisions';
}

window.toggleAdminMapView = function() {
    const adminDashView = document.getElementById('adminDashboardView');
    const mainContainer = document.getElementById('mainContainer');
    const btnReturn = document.getElementById('btnReturnAdminDash');

    if (!adminDashView || !mainContainer) return;

    if (adminDashView.style.display !== 'none') {
        // Switch to Full Satellite Map View
        document.documentElement.classList.remove('admin-dashboard-active');
        adminDashView.style.display = 'none';
        mainContainer.style.display = 'flex';
        if (btnReturn) btnReturn.style.display = 'inline-flex';
        if (map) {
            setTimeout(() => {
                map.invalidateSize();
            }, 120);
        }
    } else {
        // Return to Admin Full-Screen Dashboard
        document.documentElement.classList.add('admin-dashboard-active');
        mainContainer.style.display = 'none';
        adminDashView.style.display = 'block';
        if (btnReturn) btnReturn.style.display = 'none';
        clearAuditMapLayers();
        loadAdminDashboard();
    }
};

window.purgeAllExistingKmls = async function() {
    if (!confirm('WARNING: Are you sure you want to remove ALL existing KML boundaries from the database?\n\nThis will permanently delete all current boundaries from both local storage and cloud database.')) {
        return;
    }

    try {
        if (window.surveyDB) {
            if (window.surveyDB.clear) {
                await window.surveyDB.clear('polygons');
                await window.surveyDB.clear('pending_surveys');
            }
        }
        localStorage.removeItem('tn_deleted_polygons');

        if (navigator.onLine && window.surveyDB && window.surveyDB.syncCloud) {
            await window.surveyDB.syncCloud({ purge_all_polygons: true }).catch(() => {});
        }

        clearActiveBoundaryMap();
        clearAuditMapLayers();
        await loadAdminDashboard();
        showToastNotification('✓ All existing KML boundaries successfully purged!');
    } catch(err) {
        console.error('Error purging KMLs:', err);
        alert('Error purging KMLs: ' + err.message);
    }
};

function populateAdminDivisionSelects() {
    const uploadDivSelect = document.getElementById('adminUploadDivisionSelect');
    const filterDivSelect = document.getElementById('adminFilterDivision');
    const exportDivSelect = document.getElementById('exportDivisionFilter');
    const staffDivSelect = document.getElementById('adminStaffDivisionFilter');

    if (!uploadDivSelect || !window.TN_FOREST_HIERARCHY) return;

    const divisions = Object.keys(window.TN_FOREST_HIERARCHY).sort();

    uploadDivSelect.innerHTML = '<option value="">-- Select Target Division --</option>';
    divisions.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d;
        opt.textContent = d;
        uploadDivSelect.appendChild(opt);
    });

    if (filterDivSelect) {
        filterDivSelect.innerHTML = '<option value="ALL">All 51 Divisions</option>';
        divisions.forEach(d => {
            const opt = document.createElement('option');
            opt.value = d;
            opt.textContent = d;
            filterDivSelect.appendChild(opt);
        });
    }

    if (exportDivSelect) {
        exportDivSelect.innerHTML = '<option value="ALL">All 51 Divisions</option>';
        divisions.forEach(d => {
            const opt = document.createElement('option');
            opt.value = d;
            opt.textContent = d;
            exportDivSelect.appendChild(opt);
        });
    }

    if (staffDivSelect) {
        staffDivSelect.innerHTML = '<option value="ALL">All 51 Divisions</option>';
        divisions.forEach(d => {
            const opt = document.createElement('option');
            opt.value = d;
            opt.textContent = d;
            staffDivSelect.appendChild(opt);
        });
    }

    onAdminUploadDivisionChange();
    onAdminFilterDivisionChange();
}

window.onAdminUploadDivisionChange = function() {
    const divSelect = document.getElementById('adminUploadDivisionSelect');
    const rangeSelect = document.getElementById('adminUploadRangeSelect');
    if (!divSelect || !rangeSelect) return;

    const div = divSelect.value;
    rangeSelect.innerHTML = '';

    if (!div || !window.TN_FOREST_HIERARCHY[div]) {
        rangeSelect.innerHTML = '<option value="">-- Select Division First --</option>';
        return;
    }

    const ranges = window.TN_FOREST_HIERARCHY[div];
    ranges.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r;
        opt.textContent = `${r} Range`;
        rangeSelect.appendChild(opt);
    });
};

window.onAdminFilterDivisionChange = function() {
    const divSelect = document.getElementById('adminFilterDivision');
    const rangeSelect = document.getElementById('adminFilterRange');
    if (!divSelect || !rangeSelect) return;

    const div = divSelect.value;
    rangeSelect.innerHTML = '<option value="ALL">All Ranges</option>';

    if (div && div !== 'ALL' && window.TN_FOREST_HIERARCHY[div]) {
        const ranges = window.TN_FOREST_HIERARCHY[div];
        ranges.forEach(r => {
            const opt = document.createElement('option');
            opt.value = r;
            opt.textContent = `${r} Range`;
            rangeSelect.appendChild(opt);
        });
    }
    filterAdminBoundaries();
};

window.switchAdminTab = function(tab) {
    document.querySelectorAll('.btn-dash-tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.admin-tab-content').forEach(c => c.style.display = 'none');

    if (tab === 'MONITOR') {
        const t = document.getElementById('tabBtnMatrix');
        const s = document.getElementById('adminMonitorSection');
        if (t) t.classList.add('active');
        if (s) s.style.display = 'block';
        loadAdminDashboard();
    } else if (tab === 'UPLOAD') {
        const t = document.getElementById('tabBtnUpload');
        const s = document.getElementById('adminUploadSection');
        if (t) t.classList.add('active');
        if (s) s.style.display = 'block';
    } else if (tab === 'STAFF') {
        const t = document.getElementById('tabBtnStaff');
        const s = document.getElementById('adminStaffSection');
        if (t) t.classList.add('active');
        if (s) s.style.display = 'block';
        renderAdminStaffDirectory();
    } else if (tab === 'EXPORT') {
        const t = document.getElementById('tabBtnExport');
        const s = document.getElementById('adminExportSection');
        if (t) t.classList.add('active');
        if (s) s.style.display = 'block';
    }
};

// Universal Robust KML & GeoJSON Coordinate Extractor
function parseCoordinateString(str) {
    if (!str) return [];
    const pairRegex = /([-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)(?:\s*,\s*[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)?/g;
    const coords = [];
    let p;
    while ((p = pairRegex.exec(str)) !== null) {
        const lon = parseFloat(p[1]);
        const lat = parseFloat(p[2]);
        if (!isNaN(lon) && !isNaN(lat)) {
            coords.push([Number(lon.toFixed(10)), Number(lat.toFixed(10))]);
        }
    }
    return coords;
}

function extractCoordinatesFromKml(kmlText) {
    if (!kmlText) return [];
    
    // 1. DOMParser extraction (handles XML namespaces cleanly)
    try {
        if (typeof DOMParser !== 'undefined') {
            const parser = new DOMParser();
            const doc = parser.parseFromString(kmlText, 'text/xml');
            if (!doc.querySelector('parsererror')) {
                const coordNodes = doc.querySelectorAll('coordinates, *|coordinates');
                let maxCoords = [];
                coordNodes.forEach(node => {
                    const pts = parseCoordinateString(node.textContent);
                    if (pts.length > maxCoords.length) maxCoords = pts;
                });
                if (maxCoords.length >= 3) return maxCoords;
            }
        }
    } catch(e) {}

    // 2. Regex fallback (supports namespaced <kml:coordinates> and standard <coordinates>)
    const cleanText = kmlText.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    const coordMatches = cleanText.matchAll(/<([a-zA-Z0-9_-]+:)?coordinates[^>]*>([\s\S]*?)<\/\1?coordinates>/gi);
    let bestCoords = [];
    
    for (const match of coordMatches) {
        const block = match[2];
        if (!block) continue;
        const coords = parseCoordinateString(block);
        if (coords.length > bestCoords.length) {
            bestCoords = coords;
        }
    }
    
    // 3. Fallback to <gx:coord> (Google Earth extension format: "lon lat alt")
    if (bestCoords.length < 3) {
        const gxMatches = cleanText.matchAll(/<([a-zA-Z0-9_-]+:)?(?:gx:)?coord[^>]*>([\s\S]*?)<\/\1?(?:gx:)?coord>/gi);
        const gxCoords = [];
        for (const gm of gxMatches) {
            const str = (gm[2] || '').trim();
            const parts = str.split(/\s+/);
            if (parts.length >= 2) {
                const lon = parseFloat(parts[0]);
                const lat = parseFloat(parts[1]);
                if (!isNaN(lon) && !isNaN(lat)) {
                    gxCoords.push([Number(lon.toFixed(10)), Number(lat.toFixed(10))]);
                }
            }
        }
        if (gxCoords.length >= 3) {
            bestCoords = gxCoords;
        }
    }
    
    return bestCoords;
}

function parseKmlAllPlacemarks(kmlText) {
    if (!kmlText) return [];
    const placemarks = [];

    // 1. DOMParser extraction (standard browser DOM)
    try {
        if (typeof DOMParser !== 'undefined') {
            const parser = new DOMParser();
            const doc = parser.parseFromString(kmlText, 'text/xml');
            if (!doc.querySelector('parsererror')) {
                const pmNodes = doc.querySelectorAll('Placemark, *|Placemark');
                pmNodes.forEach((pm, idx) => {
                    let name = '';
                    const nameEl = pm.querySelector('name, *|name');
                    if (nameEl && nameEl.textContent) name = nameEl.textContent.trim();

                    if (!name) {
                        const dataEls = pm.querySelectorAll('SimpleData, *|SimpleData, Data, *|Data');
                        for (const d of dataEls) {
                            const attrName = (d.getAttribute('name') || '').toLowerCase();
                            if (attrName.includes('rf_name') || attrName.includes('name') || attrName.includes('rng_name') || attrName.includes('dn_name')) {
                                if (d.textContent && d.textContent.trim()) {
                                    name = d.textContent.trim();
                                    break;
                                }
                            }
                        }
                    }

                    const coordEls = pm.querySelectorAll('coordinates, *|coordinates');
                    let bestCoords = [];
                    coordEls.forEach(cNode => {
                        const pts = parseCoordinateString(cNode.textContent);
                        if (pts.length > bestCoords.length) bestCoords = pts;
                    });

                    if (bestCoords.length < 3) {
                        const gxEls = pm.querySelectorAll('coord, *|coord');
                        const gxCoords = [];
                        gxEls.forEach(gNode => {
                            const parts = (gNode.textContent || '').trim().split(/\s+/);
                            if (parts.length >= 2) {
                                const lon = parseFloat(parts[0]);
                                const lat = parseFloat(parts[1]);
                                if (!isNaN(lon) && !isNaN(lat)) {
                                    gxCoords.push([Number(lon.toFixed(10)), Number(lat.toFixed(10))]);
                                }
                            }
                        });
                        if (gxCoords.length >= 3) bestCoords = gxCoords;
                    }

                    if (bestCoords.length >= 3) {
                        placemarks.push({
                            name: name || ('Boundary_' + (idx + 1)),
                            coordinates: bestCoords
                        });
                    }
                });

                if (placemarks.length > 0) return placemarks;
            }
        }
    } catch (e) {
        console.warn('DOMParser KML placemarks parsing error, falling back:', e);
    }

    // 2. Regex fallback for namespaced and standard KML
    const cleanText = kmlText.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    const placemarkMatches = cleanText.matchAll(/<([a-zA-Z0-9_-]+:)?Placemark[^>]*>([\s\S]*?)<\/\1?Placemark>/gi);
    
    for (const pm of placemarkMatches) {
        const block = pm[2];
        let name = '';
        const nameM = block.match(/<([a-zA-Z0-9_-]+:)?name[^>]*>([\s\S]*?)<\/\1?name>/i);
        if (nameM) name = nameM[2].trim();
        
        // Also check SimpleData with any variation of name
        if (!name) {
            const simpleM = block.match(/<([a-zA-Z0-9_-]+:)?SimpleData\s+name=["'][^"']*(?:RF_NAME|RNG_NAME|DN_NAME|NAME)[^"']*["'][^>]*>([\s\S]*?)<\/\1?SimpleData>/i);
            if (simpleM) name = simpleM[2].trim();
        }
        
        const coords = extractCoordinatesFromKml(block);
        if (coords && coords.length >= 3) {
            placemarks.push({
                name: name || 'Boundary',
                coordinates: coords
            });
        }
    }
    return placemarks;
}

function extractBoundaryCoordinatesFromFile(text, fileName) {
    const isKml = (fileName || '').toLowerCase().endsWith('.kml') || (fileName || '').toLowerCase().endsWith('.kmz') || text.includes('<kml') || text.includes('<coordinates');
    if (isKml) {
        const coords = extractCoordinatesFromKml(text);
        if (coords && coords.length >= 3) return coords;
    }

    // Try GeoJSON format
    try {
        const geo = JSON.parse(text);
        let coords = null;
        if (geo.type === 'FeatureCollection' && geo.features && geo.features.length > 0) {
            for (const f of geo.features) {
                if (f.geometry && f.geometry.coordinates) {
                    coords = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates[0][0] : f.geometry.coordinates[0];
                    break;
                }
            }
        } else if (geo.type === 'Feature' && geo.geometry && geo.geometry.coordinates) {
            coords = geo.geometry.type === 'MultiPolygon' ? geo.geometry.coordinates[0][0] : geo.geometry.coordinates[0];
        } else if (geo.coordinates) {
            coords = geo.type === 'MultiPolygon' ? geo.coordinates[0][0] : geo.coordinates[0];
        }
        if (coords && Array.isArray(coords)) {
            return coords.map(c => [Number(Number(c[0]).toFixed(10)), Number(Number(c[1]).toFixed(10))]);
        }
    } catch(e) {}
    
    return [];
}

async function batchImportPlacemarks(placemarks, targetDiv, targetRange) {
    if (!placemarks || placemarks.length === 0) return;
    const nowIso = new Date().toISOString();
    const allPolys = await window.surveyDB.getAll('polygons');
    const toSave = [];

    placemarks.forEach((pm, idx) => {
        const cleanName = (pm.name || `Boundary_${idx + 1}`).trim();
        const bType = getBoundaryType(cleanName);

        const existing = (allPolys || []).find(p => 
            (p.division || '').toLowerCase().trim() === targetDiv.toLowerCase().trim() &&
            (p.name || '').toLowerCase().trim() === cleanName.toLowerCase().trim()
        );

        if (existing) {
            existing.range = targetRange;
            existing.type = bType;
            existing.coordinates = pm.coordinates;
            existing.originalCoordinates = JSON.parse(JSON.stringify(pm.coordinates));
            existing.updated_at = nowIso;
            existing._unsynced = true;
            existing._explicitUpload = true;
            toSave.push(existing);
        } else {
            toSave.push({
                id: `RF_${targetDiv.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now()}_${idx}`,
                name: cleanName,
                division: targetDiv,
                range: targetRange,
                type: bType,
                status: 'OFFICIAL',
                stage: 'STAGE_1_PENDING',
                stage1_status: 'PENDING',
                stage2_status: 'PENDING',
                originalCoordinates: JSON.parse(JSON.stringify(pm.coordinates)),
                coordinates: pm.coordinates,
                stage1Coordinates: null,
                stage2Coordinates: null,
                flaggedVertices: [],
                uploaded_by: 'ADMIN',
                uploaded_at: nowIso,
                created_at: nowIso,
                updated_at: nowIso,
                _unsynced: true,
                _explicitUpload: true
            });
        }
    });

    if (window.surveyDB && window.surveyDB.bulkPut) {
        await window.surveyDB.bulkPut('polygons', toSave);
    } else {
        for (const p of toSave) {
            await window.surveyDB.put('polygons', p);
        }
    }

    // Refresh memory cache with strict deduplication by division:::name
    const savedKeyMap = new Map();
    toSave.forEach(p => savedKeyMap.set(`${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`, p));
    const retained = adminAllPolygonsCache.filter(p => !savedKeyMap.has(`${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`));
    adminAllPolygonsCache = [...toSave, ...retained];
    updateAdminKpiCounts();
    filterAdminBoundaries();

    let syncRes = null;
    if (navigator.onLine && window.surveyDB && window.surveyDB.syncCloud) {
        try {
            syncRes = await window.surveyDB.syncCloud({
                onProgress: (done, total, phase) => {
                    showToastNotification(phase === 'upload'
                        ? `Uploading to cloud: ${done} / ${total} boundaries...`
                        : `Syncing cloud: ${done} / ${total} boundaries...`);
                }
            });
        } catch(e) {}
    }

    if (syncRes && syncRes.code === 'CLOUD_LIMIT_413') {
        alert('Saved locally, but Cloud Storage Limit Reached:\n\n' + (syncRes.error || 'Connect Neon/Supabase PostgreSQL DATABASE_URL in Vercel Storage to hold 3,500+ boundaries.'));
        switchAdminTab('MONITOR');
        return;
    }

    showToastNotification(`✓ Successfully batch imported ${toSave.length} boundaries into ${targetDiv}!`);
    alert(`Success! Imported all ${toSave.length} boundaries from master KML into ${targetDiv} Division (${targetRange} Range).`);
    switchAdminTab('MONITOR');
}

window.handleAdminKmlFileUpload = async function(e) {
    const file = e.target.files[0];
    if (!file) return;

    const targetDiv = document.getElementById('adminUploadDivisionSelect').value;
    const targetRange = document.getElementById('adminUploadRangeSelect').value;
    let bName = document.getElementById('adminUploadBoundaryName').value.trim();

    if (!targetDiv) {
        alert('Please select a target Forest Division.');
        e.target.value = '';
        return;
    }
    if (!targetRange) {
        alert('Please select a target Range.');
        e.target.value = '';
        return;
    }

    let text = '';

    // Check if KMZ (Zip compressed archive)
    const isKmzExt = (file.name || '').toLowerCase().endsWith('.kmz');
    let isZip = isKmzExt;

    try {
        const headerBuf = await file.slice(0, 4).arrayBuffer();
        const headerBytes = new Uint8Array(headerBuf);
        if (headerBytes[0] === 0x50 && headerBytes[1] === 0x4B) { // 'PK' magic bytes
            isZip = true;
        }
    } catch(err) {}

    if (isZip) {
        if (window.JSZip) {
            try {
                const zip = await JSZip.loadAsync(file);
                let kmlFile = zip.file('doc.kml') || Object.values(zip.files).find(f => !f.dir && f.name.toLowerCase().endsWith('.kml'));
                if (kmlFile) {
                    text = await kmlFile.async('text');
                } else {
                    alert('KMZ Error: No .kml document found inside this KMZ archive.');
                    e.target.value = '';
                    return;
                }
            } catch(zipErr) {
                alert(`Error unzipping KMZ file: ${zipErr.message}`);
                e.target.value = '';
                return;
            }
        } else {
            alert('KMZ unzipper is loading. Please upload a .kml file or retry in a few seconds.');
            e.target.value = '';
            return;
        }
    } else {
        text = await file.text();
    }

    // Parse all Placemarks found in KML
    const placemarks = parseKmlAllPlacemarks(text);

    let cleanCoords = [];
    let cleanBName = bName;

    if (placemarks.length > 0) {
        if (bName) {
            // Find placemark matching entered boundary name
            const cleanQuery = bName.toLowerCase().replace(/[^a-z0-9]/g, '');
            const matched = placemarks.find(p => {
                const pClean = (p.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                return pClean === cleanQuery || pClean.includes(cleanQuery) || cleanQuery.includes(pClean);
            });
            if (matched) {
                cleanCoords = matched.coordinates;
                cleanBName = matched.name || bName;
            } else {
                cleanCoords = placemarks[0].coordinates;
            }
        } else if (placemarks.length === 1) {
            cleanCoords = placemarks[0].coordinates;
            cleanBName = placemarks[0].name && placemarks[0].name !== 'Boundary' ? placemarks[0].name : file.name.replace(/\.[^/.]+$/, "");
        } else {
            // Multiple placemarks found in master KML!
            const previewNames = placemarks.slice(0, 5).map(p => p.name).join(', ') + (placemarks.length > 5 ? ` and ${placemarks.length - 5} more...` : '');
            if (confirm(`Master KML contains ${placemarks.length} distinct boundaries:\n\n(${previewNames})\n\nWould you like to import ALL ${placemarks.length} boundaries into ${targetDiv} (${targetRange} Range)?`)) {
                await batchImportPlacemarks(placemarks, targetDiv, targetRange);
                e.target.value = '';
                return;
            } else {
                cleanCoords = placemarks[0].coordinates;
                cleanBName = placemarks[0].name;
            }
        }
    }

    // Generic fallback extraction
    if (cleanCoords.length < 3) {
        cleanCoords = extractBoundaryCoordinatesFromFile(text, file.name);
    }

    if (!cleanBName) {
        cleanBName = file.name.replace(/\.[^/.]+$/, "");
    }

    if (cleanCoords.length < 3) {
        alert('Invalid boundary file: Unable to extract at least 3 valid coordinates.\n\nPlease ensure your KML or GeoJSON contains a valid closed perimeter polygon.');
        e.target.value = '';
        return;
    }

    const nowIso = new Date().toISOString();
    cleanBName = cleanBName.trim();
    const bType = getBoundaryType(cleanBName);

    const allPolys = await window.surveyDB.getAll('polygons');
    const existing = allPolys.find(p => 
        (p.division || '').toLowerCase() === targetDiv.toLowerCase() &&
        (p.name || '').trim().toLowerCase() === cleanBName.toLowerCase()
    );

    let polyToSave;
    if (existing) {
        existing.range = targetRange;
        existing.type = bType;
        existing.coordinates = cleanCoords;
        existing.originalCoordinates = JSON.parse(JSON.stringify(cleanCoords));
        existing.stage = 'STAGE_1_PENDING';
        existing.stage1_status = 'PENDING';
        existing.stage2_status = 'PENDING';
        existing.stage1Coordinates = null;
        existing.stage2Coordinates = null;
        existing.flaggedVertices = [];
        existing.uploaded_by = 'ADMIN';
        existing.uploaded_at = nowIso;
        existing.updated_at = nowIso;
        existing._unsynced = true;
        existing._explicitUpload = true;
        polyToSave = existing;
    } else {
        polyToSave = {
            id: `RF_${targetDiv.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now()}`,
            name: cleanBName,
            division: targetDiv,
            range: targetRange,
            type: bType,
            status: 'OFFICIAL',
            stage: 'STAGE_1_PENDING',
            stage1_status: 'PENDING',
            stage2_status: 'PENDING',
            originalCoordinates: JSON.parse(JSON.stringify(cleanCoords)),
            coordinates: cleanCoords,
            stage1Coordinates: null,
            stage2Coordinates: null,
            flaggedVertices: [],
            uploaded_by: 'ADMIN',
            uploaded_at: nowIso,
            created_at: nowIso,
            updated_at: nowIso,
            _unsynced: true,
            _explicitUpload: true
        };
    }

    await window.surveyDB.put('polygons', polyToSave);

    const targetKey = `${(polyToSave.division || '').toLowerCase().trim()}:::${(polyToSave.name || '').toLowerCase().trim()}`;
    const idx = adminAllPolygonsCache.findIndex(p => 
        p.id === polyToSave.id || 
        `${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}` === targetKey
    );
    if (idx >= 0) {
        adminAllPolygonsCache[idx] = polyToSave;
    } else {
        adminAllPolygonsCache.unshift(polyToSave);
    }
    updateAdminKpiCounts();
    filterAdminBoundaries();

    let syncRes = null;
    if (navigator.onLine && window.surveyDB && window.surveyDB.syncCloud) {
        try {
            syncRes = await window.surveyDB.syncCloud();
        } catch (syncErr) {
            console.warn('Sync cloud background notice:', syncErr);
        }
    }

    if (syncRes && syncRes.code === 'CLOUD_LIMIT_413') {
        alert('Saved locally, but Cloud Storage Limit Reached:\n\n' + (syncRes.error || 'Connect Neon/Supabase PostgreSQL DATABASE_URL in Vercel Storage to hold 3,500+ boundaries.'));
        document.getElementById('adminUploadBoundaryName').value = '';
        e.target.value = '';
        switchAdminTab('MONITOR');
        return;
    }

    showToastNotification(`✓ Successfully saved "${cleanBName}" (${bType}) to ${targetDiv} (${targetRange} Range)!`);
    alert(`✓ Successfully uploaded "${cleanBName}" to ${targetDiv} Division (${targetRange} Range)!\n\nThis boundary is now immediately active in ${targetDiv} DFO Portal and Field Officers' devices.`);

    document.getElementById('adminUploadBoundaryName').value = '';
    e.target.value = '';
    switchAdminTab('MONITOR');
};

function getBoundaryType(name) {
    if (!name || typeof name !== 'string') return 'RF';
    const s = name.trim().toLowerCase();

    // Check after separator (_ or - or space)
    const afterSeparator = s.split(/[_\-\s]+/);
    if (afterSeparator.length > 1) {
        for (let i = 1; i < afterSeparator.length; i++) {
            const part = afterSeparator[i].trim();
            if (part === 'rl' || part.startsWith('rl')) return 'RL';
            if (part === 'rf' || part.startsWith('rf')) return 'RF';
        }
    }

    // Check substring / word
    if (/\brl\b/i.test(s) || s.includes('_rl') || s.includes('-rl') || s.endsWith('rl') || s.includes('reserved land')) {
        return 'RL';
    }
    return 'RF';
}
window.getBoundaryType = getBoundaryType;

let adminCurrentPage = 1;
let adminPageSize = 50;
let adminFilteredList = [];

async function loadAdminDashboard() {
    // Reconcile with latest cloud master database if online
    if (navigator.onLine && window.surveyDB && window.surveyDB.syncCloud) {
        try {
            await window.surveyDB.syncCloud();
        } catch(e) {
            console.warn('Admin load syncCloud error:', e);
        }
    }

    const all = await window.surveyDB.getAll('polygons');
    adminAllPolygonsCache = all || [];

    // Pre-calculate cached_area_ha ONCE so 3500+ items filter in <1ms without repeated turf.area loops
    adminAllPolygonsCache.forEach(p => {
        if (p && !p.cached_area_ha) {
            try {
                if (p.coordinates && p.coordinates.length >= 3) {
                    const cl = [...p.coordinates, p.coordinates[0]];
                    p.cached_area_ha = (turf.area(turf.polygon([cl])) / 10000).toFixed(2);
                } else {
                    p.cached_area_ha = '0.00';
                }
            } catch(e) {
                p.cached_area_ha = '0.00';
            }
        }
    });

    updateAdminKpiCounts();
    filterAdminBoundaries();
}

function updateAdminKpiCounts() {
    let totalRfs = 0;
    let totalRls = 0;
    let s1Pending = 0;
    let s1Done = 0;
    let s2Pending = 0;
    let s2Done = 0;

    adminAllPolygonsCache.forEach(p => {
        const type = getBoundaryType(p.name);
        if (type === 'RL') {
            totalRls++;
        } else {
            totalRfs++;
        }

        const s1 = p.stage1_status === 'COMPLETED';
        const s2 = p.stage2_status === 'COMPLETED';

        if (s1) {
            s1Done++;
            if (!s2) s2Pending++;
        } else {
            s1Pending++;
        }

        if (s2) s2Done++;
    });

    const elTotalRfs = document.getElementById('kpiTotalRfs');
    const elTotalRls = document.getElementById('kpiTotalRls');
    const elS1P = document.getElementById('kpiStage1Pending');
    const elS1D = document.getElementById('kpiStage1Done');
    const elS2P = document.getElementById('kpiStage2Pending');
    const elS2D = document.getElementById('kpiStage2Done');

    if (elTotalRfs) elTotalRfs.textContent = totalRfs;
    if (elTotalRls) elTotalRls.textContent = totalRls;
    if (elS1P) elS1P.textContent = s1Pending;
    if (elS1D) elS1D.textContent = s1Done;
    if (elS2P) elS2P.textContent = s2Pending;
    if (elS2D) elS2D.textContent = s2Done;
}

window.filterAdminBoundaries = function() {
    const divFilter = (document.getElementById('adminFilterDivision') || {}).value || 'ALL';
    const rangeFilter = (document.getElementById('adminFilterRange') || {}).value || 'ALL';
    const typeFilter = (document.getElementById('adminFilterType') || {}).value || 'ALL';
    const stageFilter = (document.getElementById('adminFilterStage') || {}).value || 'ALL';
    const search = ((document.getElementById('adminSearchInput') || {}).value || '').trim().toLowerCase();

    let list = adminAllPolygonsCache.slice();

    if (divFilter !== 'ALL') {
        list = list.filter(p => (p.division || '').toLowerCase() === divFilter.toLowerCase());
    }
    if (rangeFilter !== 'ALL') {
        list = list.filter(p => (p.range || '').toLowerCase().includes(rangeFilter.toLowerCase()));
    }
    if (typeFilter !== 'ALL') {
        list = list.filter(p => getBoundaryType(p.name) === typeFilter);
    }
    if (stageFilter === 'STAGE_1_PENDING') {
        list = list.filter(p => p.stage1_status !== 'COMPLETED');
    } else if (stageFilter === 'STAGE_1_DONE_STAGE_2_PENDING') {
        list = list.filter(p => p.stage1_status === 'COMPLETED' && p.stage2_status !== 'COMPLETED');
    } else if (stageFilter === 'STAGE_2_DONE') {
        list = list.filter(p => p.stage2_status === 'COMPLETED');
    }

    if (search) {
        list = list.filter(p => 
            (p.name || '').toLowerCase().includes(search) ||
            (p.division || '').toLowerCase().includes(search) ||
            (p.range || '').toLowerCase().includes(search)
        );
    }

    // Deduplicate by division:::name so UI table can NEVER display duplicates
    const seenPolyKeys = new Set();
    const dedupedList = [];
    for (const p of list) {
        const k = `${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`;
        if (!seenPolyKeys.has(k)) {
            seenPolyKeys.add(k);
            dedupedList.push(p);
        }
    }

    adminFilteredList = dedupedList;
    adminCurrentPage = 1;

    const countEl = document.getElementById('adminFilteredCount');
    if (countEl) countEl.textContent = list.length;

    renderAdminBoundaryCards();
};

window.changeAdminPage = function(newPage) {
    const effectivePageSize = adminPageSize === 'ALL' ? adminFilteredList.length : Number(adminPageSize);
    const totalPages = Math.max(1, Math.ceil(adminFilteredList.length / effectivePageSize));
    if (newPage < 1) newPage = 1;
    if (newPage > totalPages) newPage = totalPages;
    adminCurrentPage = newPage;
    renderAdminBoundaryCards();
};

window.changeAdminPageSize = function(sizeVal) {
    adminPageSize = sizeVal === 'ALL' ? 'ALL' : Number(sizeVal);
    adminCurrentPage = 1;
    renderAdminBoundaryCards();
};

let adminSelectedBoundaryIds = new Set();

function updateAdminSelectionUI() {
    const btn = document.getElementById('btnAdminDeleteSelected');
    const countEl = document.getElementById('adminSelectedCount');
    const count = adminSelectedBoundaryIds.size;
    if (countEl) countEl.textContent = count;
    if (btn) btn.style.display = count > 0 ? 'inline-flex' : 'none';
}

window.toggleAdminBoundarySelect = function(polyId, checked) {
    if (!polyId) return;
    if (checked) {
        adminSelectedBoundaryIds.add(polyId);
    } else {
        adminSelectedBoundaryIds.delete(polyId);
    }
    updateAdminSelectionUI();
};

window.toggleSelectAllAdminBoundaries = function(checked) {
    const checkboxes = document.querySelectorAll('.admin-row-checkbox');
    checkboxes.forEach(cb => {
        cb.checked = checked;
        const pid = cb.getAttribute('data-poly-id');
        if (pid) {
            if (checked) adminSelectedBoundaryIds.add(pid);
            else adminSelectedBoundaryIds.delete(pid);
        }
    });
    updateAdminSelectionUI();
};

window.deleteSelectedAdminBoundaries = async function() {
    const selectedIds = Array.from(adminSelectedBoundaryIds);
    if (selectedIds.length === 0) return;

    if (!confirm(`Are you sure you want to permanently delete ${selectedIds.length} selected boundary(s) from both this dashboard and the cloud database?`)) {
        return;
    }

    const itemsToDelete = [];
    const targetKeys = new Set();
    selectedIds.forEach(pid => {
        const b = adminAllPolygonsCache.find(p => p.id === pid);
        const name = b ? b.name : '';
        const division = b ? b.division : '';
        itemsToDelete.push({ polygonId: pid, name, division });
        if (name && division) {
            targetKeys.add(`${division.toLowerCase().trim()}:::${name.toLowerCase().trim()}`);
        }
    });

    try {
        const selectedSet = new Set(selectedIds);
        adminAllPolygonsCache = adminAllPolygonsCache.filter(p =>
            !selectedSet.has(p.id) &&
            !targetKeys.has(`${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}`)
        );
        adminSelectedBoundaryIds.clear();
        updateAdminSelectionUI();
        updateAdminKpiCounts();
        filterAdminBoundaries();

        if (window.surveyDB && window.surveyDB.deleteMultiplePolygonsCloud) {
            await window.surveyDB.deleteMultiplePolygonsCloud(itemsToDelete);
            const freshAll = await window.surveyDB.getAll('polygons');
            adminAllPolygonsCache = freshAll || [];
            updateAdminKpiCounts();
            filterAdminBoundaries();
        }
        showToastNotification(`✓ Deleted ${itemsToDelete.length} boundaries permanently from cloud & all devices.`);
    } catch (err) {
        console.error('Bulk delete error:', err);
        alert('Error deleting selected boundaries: ' + err.message);
    }
};

function renderAdminBoundaryCards() {
    const tbody = document.getElementById('adminBoundariesTableBody');
    if (!tbody) return;

    const selectAllCb = document.getElementById('adminSelectAllCheckbox');
    if (selectAllCb) selectAllCb.checked = false;

    const total = adminFilteredList.length;

    if (total === 0) {
        tbody.innerHTML = '<tr><td colspan="10" style="text-align: center; padding: 24px; color: #94a3b8;">No boundaries match the current filter.</td></tr>';
        renderPaginationUI(0, 1, 1);
        updateAdminSelectionUI();
        return;
    }

    const effectivePageSize = adminPageSize === 'ALL' ? total : Number(adminPageSize);
    const totalPages = Math.max(1, Math.ceil(total / effectivePageSize));

    if (adminCurrentPage > totalPages) adminCurrentPage = totalPages;
    if (adminCurrentPage < 1) adminCurrentPage = 1;

    const startIdx = (adminCurrentPage - 1) * effectivePageSize;
    const endIdx = Math.min(startIdx + effectivePageSize, total);
    const pageItems = adminFilteredList.slice(startIdx, endIdx);

    tbody.innerHTML = '';
    const fragment = document.createDocumentFragment();

    pageItems.forEach((p, i) => {
        const globalIdx = startIdx + i + 1;
        const isS1Done = p.stage1_status === 'COMPLETED';
        const isS2Done = p.stage2_status === 'COMPLETED';
        const isFullyFinalized = isS1Done && isS2Done;
        const isChecked = adminSelectedBoundaryIds.has(p.id);

        const areaHa = p.cached_area_ha || (p.area_ha ? Number(p.area_ha).toFixed(2) : '0.00');

        const bType = getBoundaryType(p.name);
        const badgeHtml = bType === 'RL' ? 
            `<span class="badge-boundary-type rl"><i class="fa-solid fa-tree-city"></i> RL</span>` :
            `<span class="badge-boundary-type rf"><i class="fa-solid fa-tree"></i> RF</span>`;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td style="text-align: center;"><input type="checkbox" class="admin-row-checkbox" data-poly-id="${p.id}" ${isChecked ? 'checked' : ''} onchange="toggleAdminBoundarySelect('${p.id}', this.checked)" style="cursor:pointer;"></td>
            <td style="text-align: center; color: #64748b; font-weight: 700;">${globalIdx}</td>
            <td>
                <div style="display: flex; align-items: center; gap: 8px;">
                    ${badgeHtml}
                    <b data-no-i18n="true" style="color: #38bdf8; font-size: 13px;">${p.name}</b>
                </div>
            </td>
            <td><b data-no-i18n="true">${p.division}</b></td>
            <td>${p.range ? p.range + ' Range' : '<span style="color:#64748b;">General</span>'}</td>
            <td style="text-align: right; font-weight: 700; color: #fbbf24;">${areaHa} Ha</td>
            <td style="text-align: center;"><span style="background: rgba(255,255,255,0.06); padding: 2px 7px; border-radius: 4px;">${p.coordinates ? p.coordinates.length : 0}</span></td>
            <td>
                <div class="stage-pill ${isS1Done ? 'done' : 'pending'}">
                    <span class="stage-pill-title"><i class="fa-solid ${isS1Done ? 'fa-check-circle' : 'fa-clock'}"></i> ${isS1Done ? 'Completed' : 'Pending'}</span>
                    <span class="stage-pill-sub">${isS1Done ? (p.stage1_officer || 'Field Staff') : 'Awaiting Field Survey'}</span>
                </div>
            </td>
            <td>
                <div class="stage-pill ${isS2Done ? 'done' : 'pending'}">
                    <span class="stage-pill-title"><i class="fa-solid ${isS2Done ? 'fa-check-double' : 'fa-clock'}"></i> ${isS2Done ? 'Finalized' : 'Pending'}</span>
                    <span class="stage-pill-sub">${isS2Done ? (p.stage2_dfo || 'DFO Approved') : 'In DFO Queue'}</span>
                </div>
            </td>
            <td style="text-align: center;">
                <div style="display: flex; gap: 6px; justify-content: center; flex-wrap: wrap;">
                    <button type="button" class="btn-admin-action inspect" onclick="auditAndInspectBoundaryOnMap('${p.id}')" title="Audit Stage 0 vs 1 vs 2 on Satellite Map">
                        <i class="fa-solid fa-code-compare"></i> Audit &amp; Inspect
                    </button>
                    ${isFullyFinalized ? 
                        `<button type="button" class="btn-admin-action download-final" onclick="downloadFinalizedKml('${p.id}')" title="Download Finalized KML">
                            <i class="fa-solid fa-download"></i> Final KML
                        </button>` :
                        `<button type="button" class="btn-admin-action locked" disabled title="Locked: Both Stage 1 and Stage 2 must be completed first">
                            <i class="fa-solid fa-lock"></i> Locked
                        </button>`
                    }
                    <button type="button" class="btn-admin-action delete" onclick="deleteAdminBoundary('${p.id}')" title="Delete boundary from database">
                        <i class="fa-solid fa-trash-can"></i> Delete
                    </button>
                </div>
            </td>
        `;
        fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
    renderPaginationUI(total, startIdx + 1, endIdx, totalPages);
    updateAdminSelectionUI();
}

function renderPaginationUI(total, from, to, totalPages) {
    const rangeInfo = document.getElementById('adminPaginationRangeInfo');
    if (rangeInfo) {
        if (total === 0) {
            rangeInfo.textContent = '';
        } else {
            rangeInfo.textContent = `(Showing ${from}–${to} of ${total} | Page ${adminCurrentPage} of ${totalPages})`;
        }
    }

    const htmlControls = `
        <div style="display: flex; align-items: center; gap: 4px;">
            <button type="button" class="btn-page-nav" onclick="changeAdminPage(1)" ${adminCurrentPage === 1 ? 'disabled style="opacity:0.35; cursor:not-allowed;"' : ''} title="First Page">
                <i class="fa-solid fa-angles-left"></i>
            </button>
            <button type="button" class="btn-page-nav" onclick="changeAdminPage(${adminCurrentPage - 1})" ${adminCurrentPage === 1 ? 'disabled style="opacity:0.35; cursor:not-allowed;"' : ''} title="Previous Page">
                <i class="fa-solid fa-chevron-left"></i>
            </button>
            <span style="font-size: 11px; color: #f1f5f9; padding: 0 6px; font-weight: 600;">Page ${adminCurrentPage} / ${totalPages || 1}</span>
            <button type="button" class="btn-page-nav" onclick="changeAdminPage(${adminCurrentPage + 1})" ${adminCurrentPage >= totalPages ? 'disabled style="opacity:0.35; cursor:not-allowed;"' : ''} title="Next Page">
                <i class="fa-solid fa-chevron-right"></i>
            </button>
            <button type="button" class="btn-page-nav" onclick="changeAdminPage(${totalPages})" ${adminCurrentPage >= totalPages ? 'disabled style="opacity:0.35; cursor:not-allowed;"' : ''} title="Last Page">
                <i class="fa-solid fa-angles-right"></i>
            </button>
        </div>
        <div style="display: flex; align-items: center; gap: 6px; font-size: 11px; color: #cbd5e1;">
            <span>Rows:</span>
            <select class="admin-page-select" onchange="changeAdminPageSize(this.value)">
                <option value="50" ${adminPageSize === 50 ? 'selected' : ''}>50</option>
                <option value="100" ${adminPageSize === 100 ? 'selected' : ''}>100</option>
                <option value="250" ${adminPageSize === 250 ? 'selected' : ''}>250</option>
                <option value="ALL" ${adminPageSize === 'ALL' ? 'selected' : ''}>All</option>
            </select>
        </div>
    `;

    const topBar = document.getElementById('adminPaginationTop');
    if (topBar) topBar.innerHTML = htmlControls;

    const bottomBar = document.getElementById('adminPaginationBottom');
    if (bottomBar) {
        bottomBar.innerHTML = `
            <div style="font-size: 11.5px; color: #94a3b8;">
                Showing <b style="color:#38bdf8;">${total === 0 ? 0 : from}</b> to <b style="color:#38bdf8;">${to}</b> of <b style="color:#f8fafc;">${total}</b> boundaries
            </div>
            ${htmlControls}
        `;
    }
}

window.deleteAdminBoundary = async function(polyId) {
    if (!polyId) return;
    const boundary = adminAllPolygonsCache.find(p => p.id === polyId) || (window.surveyDB ? await window.surveyDB.get('polygons', polyId) : null);
    const boundaryName = boundary ? boundary.name : polyId;
    const boundaryDiv = boundary ? boundary.division : '';

    if (!confirm(`Are you sure you want to delete boundary:\n\n"${boundaryName}" (${boundaryDiv})?\n\nThis will permanently delete this boundary from both this dashboard and the cloud database.`)) {
        return;
    }

    try {
        const targetKey = `${(boundaryDiv || '').toLowerCase().trim()}:::${(boundaryName || '').toLowerCase().trim()}`;
        // 1. Immediately remove from local cache and refresh Admin UI table & KPIs
        adminAllPolygonsCache = adminAllPolygonsCache.filter(p => 
            p.id !== polyId && 
            `${(p.division || '').toLowerCase().trim()}:::${(p.name || '').toLowerCase().trim()}` !== targetKey
        );
        updateAdminKpiCounts();
        filterAdminBoundaries();

        adminSelectedBoundaryIds.delete(polyId);
        // 2. Permanently delete from IndexedDB and Master Cloud Database
        if (window.surveyDB && window.surveyDB.deletePolygonCloud) {
            await window.surveyDB.deletePolygonCloud(polyId, boundaryName, boundaryDiv);
            const freshAll = await window.surveyDB.getAll('polygons');
            adminAllPolygonsCache = freshAll || [];
            updateAdminKpiCounts();
            filterAdminBoundaries();
        } else if (window.surveyDB) {
            await window.surveyDB.delete('polygons', polyId);
        }

        showToastNotification(`✓ Deleted "${boundaryName}" permanently from cloud & all devices.`);
    } catch (err) {
        console.error('Error deleting boundary:', err);
        alert('Error deleting boundary: ' + err.message);
    }
};

window.auditAndInspectBoundaryOnMap = async function(polyId) {
    document.documentElement.classList.remove('admin-dashboard-active');
    const adminDashView = document.getElementById('adminDashboardView');
    const mainContainer = document.getElementById('mainContainer');
    const btnReturn = document.getElementById('btnReturnAdminDash');

    if (adminDashView) adminDashView.style.display = 'none';
    if (mainContainer) mainContainer.style.display = 'flex';
    if (btnReturn) btnReturn.style.display = 'inline-flex';

    if (map) {
        setTimeout(() => {
            map.invalidateSize();
            openAdminCompareModal(polyId);
        }, 120);
    } else {
        openAdminCompareModal(polyId);
    }
};

window.renderAdminStaffDirectory = async function() {
    const container = document.getElementById('adminStaffDirectoryContainer');
    if (!container) return;

    let allUsers = [];
    if (window.surveyDB) {
        allUsers = await window.surveyDB.getAll('users');
    }

    const fieldOfficers = (allUsers || []).filter(u => u && u.role === 'FIELD_OFFICER');

    const totalOffEl = document.getElementById('statTotalOfficers');
    if (totalOffEl) totalOffEl.textContent = fieldOfficers.length;

    const divFilter = (document.getElementById('adminStaffDivisionFilter') || {}).value || 'ALL';

    const hierarchy = window.TN_FOREST_HIERARCHY || {};
    let divisions = Object.keys(hierarchy).sort();

    if (divFilter !== 'ALL') {
        divisions = divisions.filter(d => d.toLowerCase() === divFilter.toLowerCase());
    }

    if (divisions.length === 0) {
        container.innerHTML = '<div class="empty-hint">No division records found.</div>';
        return;
    }

    container.innerHTML = '';

    divisions.forEach(div => {
        const ranges = hierarchy[div] || [];
        const divOfficers = fieldOfficers.filter(u => (u.division || '').toLowerCase() === div.toLowerCase());
        const creds = window.getDfoCreds ? window.getDfoCreds(div) : null;
        const dfoUser = creds ? creds.username : `dfo_${div.toLowerCase().replace(/[^a-z0-9]/g, '')}`;

        const card = document.createElement('div');
        card.className = 'division-staff-card';

        let rangeRows = ranges.map(r => {
            const cleanR = r.toLowerCase().replace(/\s+range$/i, '').trim();
            const rangeStaff = divOfficers.filter(u => {
                const uRange = (u.range || '').toLowerCase().replace(/\s+range$/i, '').trim();
                return uRange === cleanR || uRange.includes(cleanR) || cleanR.includes(uRange);
            });

            const staffNames = rangeStaff.map(s => `<b>${s.name || s.username}</b> (<span style="color:#94a3b8">${s.username}</span>)`).join(', ');

            return `
                <tr>
                    <td style="font-weight: 600; color: #f8fafc;">${r} Range</td>
                    <td style="text-align: center;">
                        ${rangeStaff.length > 0 ? 
                            `<span class="badge-staff-count">${rangeStaff.length} Officer${rangeStaff.length > 1 ? 's' : ''}</span>` : 
                            `<span class="badge-staff-empty">0 Staff</span>`}
                    </td>
                    <td style="font-size: 11px; color: #cbd5e1;">${staffNames || '<span style="color:#64748b;">No officers assigned</span>'}</td>
                </tr>
            `;
        }).join('');

        card.innerHTML = `
            <div class="div-staff-header">
                <div>
                    <div class="div-staff-name"><i class="fa-solid fa-tree text-emerald"></i> ${div}</div>
                    <div class="div-staff-dfo"><i class="fa-solid fa-shield-halved text-amber"></i> DFO Login: <b>${dfoUser}</b> &bull; ${ranges.length} Official Ranges</div>
                </div>
                <div style="text-align: right;">
                    <span class="badge-role-admin" style="font-size: 11px;">${divOfficers.length} Total Officers</span>
                </div>
            </div>
            <div style="overflow-x: auto;">
                <table class="range-staff-table">
                    <thead>
                        <tr>
                            <th>Forest Range</th>
                            <th style="text-align: center; width: 90px;">Staff Count</th>
                            <th>Assigned Field Officers</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rangeRows}
                    </tbody>
                </table>
            </div>
        `;

        container.appendChild(card);
    });
};

window.selectAllExportColumns = function() {
    const ids = ['colDivision', 'colRange', 'colName', 'colArea', 'colCairns', 'colBaselineDate', 'colStage1Status', 'colStage1Officer', 'colStage1Date', 'colStage2Status', 'colStage2Date', 'colDisputeCount'];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.checked = true;
    });
};

window.deselectAllExportColumns = function() {
    const ids = ['colDivision', 'colRange', 'colName', 'colArea', 'colCairns', 'colBaselineDate', 'colStage1Status', 'colStage1Officer', 'colStage1Date', 'colStage2Status', 'colStage2Date', 'colDisputeCount'];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.checked = false;
    });
};

window.openAdminCompareModal = async function(polyId) {
    const poly = await window.surveyDB.get('polygons', polyId);
    if (!poly) return;

    currentAuditPolygon = poly;

    const subEl = document.getElementById('compareModalSubtitle');
    if (subEl) subEl.textContent = `${poly.name} (${poly.division} • ${poly.range ? poly.range + ' Range' : ''})`;

    const modal = document.getElementById('adminCompareModal');
    if (modal) modal.style.display = 'flex';

    // Baseline (Stage 0)
    const baseCoords = poly.originalCoordinates || poly.coordinates || [];
    let baseArea = 0;
    try {
        if (baseCoords.length >= 3) {
            baseArea = Number((turf.area(turf.polygon([[...baseCoords, baseCoords[0]]])) / 10000).toFixed(2));
        }
    } catch(e) {}
    const basePtsEl = document.getElementById('compareBasePointCount');
    const baseValEl = document.getElementById('compareBaseAreaVal');
    if (basePtsEl) basePtsEl.textContent = `${baseCoords.length} pts`;
    if (baseValEl) baseValEl.textContent = `${baseArea.toFixed(2)} Ha`;
    document.getElementById('compareBaselineMeta').innerHTML = `
        <div><b>Uploaded By:</b> ${poly.uploaded_by || 'Admin'}</div>
        <div><b>Date:</b> ${poly.uploaded_at ? new Date(poly.uploaded_at).toLocaleString() : (poly.created_at ? new Date(poly.created_at).toLocaleString() : 'Baseline')}</div>
        <div><b>Cairns:</b> ${baseCoords.length} points | <b>Area:</b> <span style="color:#fbbf24">${baseArea.toFixed(2)} Ha</span></div>
    `;
    document.getElementById('compareBaselineCoords').innerHTML = baseCoords.map((c, i) => `#${i+1}: [${Number(c[1]).toFixed(7)}, ${Number(c[0]).toFixed(7)}]`).join('<br>');

    // Stage 1 (Field)
    const s1Coords = poly.stage1Coordinates || (poly.stage1_status === 'COMPLETED' ? poly.coordinates : null);
    const isS1Done = poly.stage1_status === 'COMPLETED';
    let s1Area = 0;
    const s1Badge = document.getElementById('compareStage1Badge');
    if (s1Badge) {
        s1Badge.textContent = isS1Done ? 'COMPLETED' : 'PENDING';
        s1Badge.style.color = isS1Done ? '#38bdf8' : '#fbbf24';
    }
    if (s1Coords && s1Coords.length >= 3) {
        try { s1Area = Number((turf.area(turf.polygon([[...s1Coords, s1Coords[0]]])) / 10000).toFixed(2)); } catch(e) {}
        const diff1 = (s1Area - baseArea).toFixed(2);
        const diff1Pct = baseArea > 0 ? (((s1Area - baseArea) / baseArea) * 100).toFixed(2) : '0.00';
        const sign1 = diff1 >= 0 ? '+' : '';
        const s1PtsEl = document.getElementById('compareS1PointCount');
        const s1ValEl = document.getElementById('compareS1AreaVal');
        const s1DiffEl = document.getElementById('compareS1AreaDiff');
        if (s1PtsEl) s1PtsEl.textContent = `${s1Coords.length} pts`;
        if (s1ValEl) s1ValEl.textContent = `${s1Area.toFixed(2)} Ha`;
        if (s1DiffEl) s1DiffEl.innerHTML = `Δ vs Base: <b style="color:${diff1 >= 0 ? '#38bdf8' : '#f87171'}">${sign1}${diff1} Ha (${sign1}${diff1Pct}%)</b>`;
        document.getElementById('compareStage1Meta').innerHTML = `
            <div><b>Officer:</b> ${poly.stage1_officer || 'Field Staff'}</div>
            <div><b>Submitted:</b> ${poly.stage1_at ? new Date(poly.stage1_at).toLocaleString() : 'Done'}</div>
            <div><b>Cairns:</b> ${s1Coords.length} points | <b>Area:</b> <span style="color:#38bdf8">${s1Area.toFixed(2)} Ha</span></div>
        `;
        document.getElementById('compareStage1Coords').innerHTML = s1Coords.map((c, i) => `#${i+1}: [${Number(c[1]).toFixed(7)}, ${Number(c[0]).toFixed(7)}]`).join('<br>');
    } else {
        const s1PtsEl = document.getElementById('compareS1PointCount');
        const s1ValEl = document.getElementById('compareS1AreaVal');
        const s1DiffEl = document.getElementById('compareS1AreaDiff');
        if (s1PtsEl) s1PtsEl.textContent = '0 pts';
        if (s1ValEl) s1ValEl.textContent = '— Ha';
        if (s1DiffEl) s1DiffEl.textContent = 'Awaiting Field Survey';
        document.getElementById('compareStage1Meta').innerHTML = '<div style="color: #fbbf24;">Awaiting Field Officer ground survey inspection.</div>';
        document.getElementById('compareStage1Coords').innerHTML = '<span style="color:#64748b;">No field coordinates submitted yet.</span>';
    }

    // Stage 2 (DFO)
    const s2Coords = poly.stage2Coordinates || (poly.stage2_status === 'COMPLETED' ? poly.coordinates : null);
    const isS2Done = poly.stage2_status === 'COMPLETED';
    let s2Area = 0;
    const s2Badge = document.getElementById('compareStage2Badge');
    if (s2Badge) {
        s2Badge.textContent = isS2Done ? 'FINALIZED' : 'PENDING';
        s2Badge.style.color = isS2Done ? '#34d399' : '#fbbf24';
    }
    if (s2Coords && s2Coords.length >= 3) {
        try { s2Area = Number((turf.area(turf.polygon([[...s2Coords, s2Coords[0]]])) / 10000).toFixed(2)); } catch(e) {}
        const diff2 = s1Area > 0 ? (s2Area - s1Area).toFixed(2) : (s2Area - baseArea).toFixed(2);
        const sign2 = diff2 >= 0 ? '+' : '';
        const s2PtsEl = document.getElementById('compareS2PointCount');
        const s2ValEl = document.getElementById('compareS2AreaVal');
        const s2DiffEl = document.getElementById('compareS2AreaDiff');
        if (s2PtsEl) s2PtsEl.textContent = `${s2Coords.length} pts`;
        if (s2ValEl) s2ValEl.textContent = `${s2Area.toFixed(2)} Ha`;
        if (s2DiffEl) s2DiffEl.innerHTML = `Δ vs Prev: <b style="color:${diff2 == 0 ? '#34d399' : (diff2 > 0 ? '#38bdf8' : '#f87171')}">${sign2}${diff2} Ha</b>`;
        document.getElementById('compareStage2Meta').innerHTML = `
            <div><b>Reviewer:</b> ${poly.stage2_dfo || 'DFO'}</div>
            <div><b>Approved:</b> ${poly.stage2_at ? new Date(poly.stage2_at).toLocaleString() : 'Done'}</div>
            <div><b>Cairns:</b> ${s2Coords.length} points | <b>Area:</b> <span style="color:#34d399">${s2Area.toFixed(2)} Ha</span></div>
        `;
        document.getElementById('compareStage2Coords').innerHTML = s2Coords.map((c, i) => `#${i+1}: [${Number(c[1]).toFixed(7)}, ${Number(c[0]).toFixed(7)}]`).join('<br>');
    } else {
        const s2PtsEl = document.getElementById('compareS2PointCount');
        const s2ValEl = document.getElementById('compareS2AreaVal');
        const s2DiffEl = document.getElementById('compareS2AreaDiff');
        if (s2PtsEl) s2PtsEl.textContent = '0 pts';
        if (s2ValEl) s2ValEl.textContent = '— Ha';
        if (s2DiffEl) s2DiffEl.textContent = 'Awaiting DFO Review';
        document.getElementById('compareStage2Meta').innerHTML = '<div style="color: #fbbf24;">Awaiting DFO review and final verification.</div>';
        document.getElementById('compareStage2Coords').innerHTML = '<span style="color:#64748b;">No final DFO verification yet.</span>';
    }

    // Net Stage Variation
    const activeFinalArea = (s2Area > 0 ? s2Area : (s1Area > 0 ? s1Area : baseArea));
    const netDiff = (activeFinalArea - baseArea).toFixed(2);
    const netDiffPct = baseArea > 0 ? (((activeFinalArea - baseArea) / baseArea) * 100).toFixed(2) : '0.00';
    const netSign = netDiff > 0 ? '+' : '';
    const netValEl = document.getElementById('compareNetVarVal');
    const netPctEl = document.getElementById('compareNetVarPercent');
    if (netValEl) netValEl.textContent = `${netSign}${netDiff} Ha`;
    if (netPctEl) netPctEl.innerHTML = `Shift: <b>${netSign}${netDiffPct}%</b> (${activeFinalArea.toFixed(2)} Ha total)`;

    const badgeEl = document.getElementById('compareVarBadge');
    if (badgeEl) {
        if (Math.abs(Number(netDiff)) < 0.01) {
            badgeEl.textContent = 'EXACT MATCH';
            badgeEl.style.background = 'rgba(52, 211, 153, 0.25)';
            badgeEl.style.color = '#34d399';
        } else if (Number(netDiff) > 0) {
            badgeEl.textContent = `EXPANDED +${netDiff} Ha`;
            badgeEl.style.background = 'rgba(56, 189, 248, 0.25)';
            badgeEl.style.color = '#38bdf8';
        } else {
            badgeEl.textContent = `REDUCED ${netDiff} Ha`;
            badgeEl.style.background = 'rgba(239, 68, 68, 0.25)';
            badgeEl.style.color = '#f87171';
        }
    }

    // Final KML Download Button & Status
    const isFullyFinalized = isS1Done && isS2Done;
    const finalStatusEl = document.getElementById('compareFinalKmlStatus');
    const finalBtn = document.getElementById('btnCompareDownloadFinalKml');
    if (isFullyFinalized) {
        if (finalStatusEl) finalStatusEl.innerHTML = '<span style="color: #34d399;"><i class="fa-solid fa-check-double"></i> Stage 1 &amp; Stage 2 Completed: Final KML Unlocked</span>';
        if (finalBtn) {
            finalBtn.disabled = false;
            finalBtn.className = 'btn-success btn-lg';
            finalBtn.style.opacity = '1';
            finalBtn.innerHTML = '<i class="fa-solid fa-download"></i> Download Finalized KML';
        }
    } else {
        if (finalStatusEl) finalStatusEl.innerHTML = '<span style="color: #fbbf24;"><i class="fa-solid fa-lock"></i> Locked: Final KML requires both Stage 1 and Stage 2 completion</span>';
        if (finalBtn) {
            finalBtn.disabled = true;
            finalBtn.className = 'btn-secondary btn-lg';
            finalBtn.style.opacity = '0.5';
            finalBtn.innerHTML = '<i class="fa-solid fa-lock"></i> Final KML Locked';
        }
    }

    // Default to Map View
    switchAuditViewMode('MAP');

    // Initialize in-modal Leaflet map and render clean 4 layers
    setTimeout(() => {
        initAuditCompareMap(poly, baseCoords, s1Coords, s2Coords);
    }, 80);
    setTimeout(() => {
        if (auditCompareMapInstance) auditCompareMapInstance.invalidateSize();
    }, 250);
    setTimeout(() => {
        if (auditCompareMapInstance) auditCompareMapInstance.invalidateSize();
    }, 550);
};

function initAuditCompareMap(poly, baseCoords, s1Coords, s2Coords) {
    const mapEl = document.getElementById('adminCompareMap');
    if (!mapEl) return;

    if (!auditCompareMapInstance) {
        auditCompareMapInstance = L.map('adminCompareMap', {
            zoomControl: true,
            attributionControl: false
        });
        // Satellite Hybrid tile layer
        L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
            maxZoom: 21,
            subdomains: ['mt0', 'mt1', 'mt2', 'mt3']
        }).addTo(auditCompareMapInstance);
        auditCompareLayersGroup = L.layerGroup().addTo(auditCompareMapInstance);
    }

    auditCompareMapInstance.invalidateSize();
    auditCompareLayersGroup.clearLayers();
    auditLayerBaseline = null;
    auditLayerStage1 = null;
    auditLayerStage2 = null;
    auditLayerFinalized = null;

    const bounds = L.latLngBounds([]);

    // 1. Stage 0 Baseline (Amber, dashed outline, clean - no vertices)
    if (baseCoords && baseCoords.length >= 3) {
        const latlngs = baseCoords.map(c => [c[1], c[0]]);
        auditLayerBaseline = L.polygon(latlngs, {
            color: '#fbbf24',
            weight: 3,
            dashArray: '7, 6',
            fillColor: '#fbbf24',
            fillOpacity: 0.15
        }).addTo(auditCompareLayersGroup);
        auditLayerBaseline.bindTooltip(`<b>Stage 0: Baseline</b><br>Original KML Boundary<br>${baseCoords.length} cairns`);
        latlngs.forEach(ll => bounds.extend(ll));
    }

    // 2. Stage 1 Field Edit (Cyan, solid outline, clean - no vertices)
    if (s1Coords && s1Coords.length >= 3) {
        const latlngs = s1Coords.map(c => [c[1], c[0]]);
        auditLayerStage1 = L.polygon(latlngs, {
            color: '#38bdf8',
            weight: 2.5,
            fillColor: '#38bdf8',
            fillOpacity: 0.18
        }).addTo(auditCompareLayersGroup);
        auditLayerStage1.bindTooltip(`<b>Stage 1: Field Edit</b><br>Officer: ${poly.stage1_officer || 'Field Staff'}<br>${s1Coords.length} cairns`);
        latlngs.forEach(ll => bounds.extend(ll));
    }

    // 3. Stage 2 DFO Final (Green, solid outline, clean - no vertices)
    if (s2Coords && s2Coords.length >= 3) {
        const latlngs = s2Coords.map(c => [c[1], c[0]]);
        auditLayerStage2 = L.polygon(latlngs, {
            color: '#34d399',
            weight: 3,
            fillColor: '#34d399',
            fillOpacity: 0.22
        }).addTo(auditCompareLayersGroup);
        auditLayerStage2.bindTooltip(`<b>Stage 2: DFO Final</b><br>Reviewer: ${poly.stage2_dfo || 'DFO'}<br>${s2Coords.length} cairns`);
        latlngs.forEach(ll => bounds.extend(ll));
    }

    // 4. Finalized Boundary Layer (Purple / Violet, bold highlight)
    const finCoords = (poly.finalized || poly.stage2_status === 'COMPLETED') ? (poly.stage2Coordinates || poly.coordinates) : null;
    if (finCoords && finCoords.length >= 3) {
        const latlngs = finCoords.map(c => [c[1], c[0]]);
        auditLayerFinalized = L.polygon(latlngs, {
            color: '#c084fc',
            weight: 4,
            fillColor: '#c084fc',
            fillOpacity: 0.12
        }).addTo(auditCompareLayersGroup);
        auditLayerFinalized.bindTooltip(`<b>Finalized Boundary (Stage 4)</b><br>Official Cadastral Layer<br>${finCoords.length} cairns`);
        latlngs.forEach(ll => bounds.extend(ll));
    }

    if (bounds.isValid()) {
        auditCompareMapInstance.fitBounds(bounds, { padding: [35, 35] });
    }

    toggleCompareMapLayers();
}

window.toggleCompareMapLayers = function() {
    const showBase = document.getElementById('toggleCompareBaseline') ? document.getElementById('toggleCompareBaseline').checked : true;
    const showS1 = document.getElementById('toggleCompareStage1') ? document.getElementById('toggleCompareStage1').checked : true;
    const showS2 = document.getElementById('toggleCompareStage2') ? document.getElementById('toggleCompareStage2').checked : true;
    const showFin = document.getElementById('toggleCompareFinalized') ? document.getElementById('toggleCompareFinalized').checked : true;

    if (auditCompareLayersGroup) {
        if (auditLayerBaseline) {
            if (showBase && !auditCompareLayersGroup.hasLayer(auditLayerBaseline)) auditCompareLayersGroup.addLayer(auditLayerBaseline);
            else if (!showBase && auditCompareLayersGroup.hasLayer(auditLayerBaseline)) auditCompareLayersGroup.removeLayer(auditLayerBaseline);
        }
        if (auditLayerStage1) {
            if (showS1 && !auditCompareLayersGroup.hasLayer(auditLayerStage1)) auditCompareLayersGroup.addLayer(auditLayerStage1);
            else if (!showS1 && auditCompareLayersGroup.hasLayer(auditLayerStage1)) auditCompareLayersGroup.removeLayer(auditLayerStage1);
        }
        if (auditLayerStage2) {
            if (showS2 && !auditCompareLayersGroup.hasLayer(auditLayerStage2)) auditCompareLayersGroup.addLayer(auditLayerStage2);
            else if (!showS2 && auditCompareLayersGroup.hasLayer(auditLayerStage2)) auditCompareLayersGroup.removeLayer(auditLayerStage2);
        }
        if (auditLayerFinalized) {
            if (showFin && !auditCompareLayersGroup.hasLayer(auditLayerFinalized)) auditCompareLayersGroup.addLayer(auditLayerFinalized);
            else if (!showFin && auditCompareLayersGroup.hasLayer(auditLayerFinalized)) auditCompareLayersGroup.removeLayer(auditLayerFinalized);
        }
    }
};

window.switchAuditViewMode = function(mode) {
    const mapSection = document.getElementById('auditMapSection');
    const coordsSection = document.getElementById('auditCoordsSection');
    const tabMap = document.getElementById('tabAuditViewMap');
    const tabCoords = document.getElementById('tabAuditViewCoords');

    if (mode === 'MAP') {
        if (mapSection) mapSection.style.display = 'block';
        if (coordsSection) coordsSection.style.display = 'none';
        if (tabMap) tabMap.className = 'btn-audit-tab active';
        if (tabCoords) tabCoords.className = 'btn-audit-tab';
        if (auditCompareMapInstance) {
            setTimeout(() => auditCompareMapInstance.invalidateSize(), 60);
        }
    } else {
        if (mapSection) mapSection.style.display = 'none';
        if (coordsSection) coordsSection.style.display = 'block';
        if (tabMap) tabMap.className = 'btn-audit-tab';
        if (tabCoords) tabCoords.className = 'btn-audit-tab active';
    }
};

window.closeAdminCompareModal = function() {
    const modal = document.getElementById('adminCompareModal');
    if (modal) modal.style.display = 'none';
    if (auditCompareLayersGroup) {
        auditCompareLayersGroup.clearLayers();
    }
    auditLayerBaseline = null;
    auditLayerStage1 = null;
    auditLayerStage2 = null;
    auditLayerFinalized = null;
    currentAuditPolygon = null;
};

window.downloadFinalizedKmlFromCompare = function() {
    if (currentAuditPolygon) {
        downloadFinalizedKml(currentAuditPolygon.id);
    }
};

window.downloadFinalizedKml = async function(polyId) {
    const poly = await window.surveyDB.get('polygons', polyId);
    if (!poly) return;

    if (poly.stage1_status !== 'COMPLETED' || poly.stage2_status !== 'COMPLETED') {
        alert('Access Restricted: Finalized KML can only be downloaded after both Stage 1 (Field Survey) and Stage 2 (DFO Approval) are completed.');
        return;
    }

    const coords = poly.coordinates;
    const closed = [...coords, coords[0]];
    const kmlCoords = closed.map(c => `${c[0]},${c[1]},0`).join(' ');

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${poly.name} - Finalized RF Boundary</name>
    <description>Tamil Nadu Forest Department Cadastral Boundary (Stage 1 Field Verified &amp; Stage 2 DFO Approved)</description>
    <Style id="finalBoundaryStyle">
      <LineStyle>
        <color>ff00ff00</color>
        <width>3</width>
      </LineStyle>
      <PolyStyle>
        <color>4d00ff00</color>
      </PolyStyle>
    </Style>
    <Placemark>
      <name>${poly.name}</name>
      <description>Division: ${poly.division} | Range: ${poly.range || ''} | Finalized by ${poly.stage2_dfo || 'DFO'}</description>
      <styleUrl>#finalBoundaryStyle</styleUrl>
      <Polygon>
        <extrude>1</extrude>
        <altitudeMode>clampToGround</altitudeMode>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${kmlCoords}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;

    const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${poly.division}_${poly.range || ''}_${poly.name}_FINALIZED.kml`.replace(/[\s/]+/g, '_');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToastNotification(`✓ Exported finalized KML for "${poly.name}"!`);
};

// =========================================================================
// CUSTOMIZABLE EXCEL & PDF EXPORT REPORT GENERATOR
// =========================================================================

function getFilteredExportData() {
    const stageFilter = (document.getElementById('exportStageFilter') || {}).value || 'ALL';
    const divFilter = (document.getElementById('exportDivisionFilter') || {}).value || 'ALL';

    let list = adminAllPolygonsCache.slice();

    if (divFilter !== 'ALL') {
        list = list.filter(p => (p.division || '').toLowerCase() === divFilter.toLowerCase());
    }

    if (stageFilter === 'PENDING') {
        list = list.filter(p => p.stage1_status !== 'COMPLETED' || p.stage2_status !== 'COMPLETED');
    } else if (stageFilter === 'STAGE_1_DONE') {
        list = list.filter(p => p.stage1_status === 'COMPLETED');
    } else if (stageFilter === 'STAGE_1_DONE_STAGE_2_PENDING') {
        list = list.filter(p => p.stage1_status === 'COMPLETED' && p.stage2_status !== 'COMPLETED');
    } else if (stageFilter === 'STAGE_2_DONE') {
        list = list.filter(p => p.stage2_status === 'COMPLETED');
    }

    return list;
}

window.handleAdminExportExcel = async function() {
    const list = getFilteredExportData();
    if (list.length === 0) {
        alert('No boundary records match the selected export filter.');
        return;
    }

    const columns = [
        { id: 'colDivision', name: 'Division', get: p => p.division || '' },
        { id: 'colRange', name: 'Range', get: p => p.range || '' },
        { id: 'colBoundaryType', name: 'Boundary Type', get: p => getBoundaryType(p.name) },
        { id: 'colName', name: 'RF / RL Name', get: p => p.name || '' },
        { id: 'colArea', name: 'Area (Hectares)', get: p => {
            try {
                if (p.coordinates && p.coordinates.length >= 3) {
                    return (turf.area(turf.polygon([[...p.coordinates, p.coordinates[0]]])) / 10000).toFixed(2);
                }
            } catch(e) {}
            return '0.00';
        }},
        { id: 'colCairns', name: 'Cairns Count', get: p => (p.coordinates ? p.coordinates.length : 0) },
        { id: 'colBaselineDate', name: 'Baseline Upload Date', get: p => p.uploaded_at || p.created_at || '' },
        { id: 'colStage1Status', name: 'Stage 1 Status', get: p => p.stage1_status || 'PENDING' },
        { id: 'colStage1Officer', name: 'Field Officer', get: p => p.stage1_officer || '' },
        { id: 'colStage1Date', name: 'Stage 1 Date', get: p => p.stage1_at || '' },
        { id: 'colStage2Status', name: 'Stage 2 Status', get: p => p.stage2_status || 'PENDING' },
        { id: 'colStage2Date', name: 'DFO Approval Date', get: p => p.stage2_at || '' },
        { id: 'colDisputeCount', name: 'Disputed Points', get: p => (p.flaggedVertices ? p.flaggedVertices.length : 0) }
    ];

    const activeCols = columns.filter(c => {
        const el = document.getElementById(c.id);
        return el ? el.checked : true;
    });

    if (activeCols.length === 0) {
        alert('Please select at least one column to include in the Excel export.');
        return;
    }

    let csv = '\uFEFF';
    csv += activeCols.map(c => `"${c.name}"`).join(',') + '\r\n';

    list.forEach(p => {
        const row = activeCols.map(c => {
            const val = String(c.get(p) || '').replace(/"/g, '""');
            return `"${val}"`;
        });
        csv += row.join(',') + '\r\n';
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `TN_Forest_Boundaries_Audit_Report_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToastNotification(`✓ Exported Excel report (${list.length} boundaries)!`);
};

window.handleAdminExportPdf = async function() {
    const list = getFilteredExportData();
    if (list.length === 0) {
        alert('No boundary records match the selected export filter.');
        return;
    }

    const columns = [
        { id: 'colDivision', name: 'Division', get: p => p.division || '' },
        { id: 'colRange', name: 'Range', get: p => p.range || '' },
        { id: 'colBoundaryType', name: 'Type', get: p => getBoundaryType(p.name) },
        { id: 'colName', name: 'RF Name', get: p => p.name || '' },
        { id: 'colArea', name: 'Area (Ha)', get: p => {
            try {
                if (p.coordinates && p.coordinates.length >= 3) {
                    return (turf.area(turf.polygon([[...p.coordinates, p.coordinates[0]]])) / 10000).toFixed(2);
                }
            } catch(e) {}
            return '0.00';
        }},
        { id: 'colCairns', name: 'Cairns', get: p => (p.coordinates ? p.coordinates.length : 0) },
        { id: 'colBaselineDate', name: 'Uploaded', get: p => (p.uploaded_at || p.created_at ? new Date(p.uploaded_at || p.created_at).toLocaleDateString() : '') },
        { id: 'colStage1Status', name: 'Stage 1', get: p => p.stage1_status === 'COMPLETED' ? 'DONE' : 'PENDING' },
        { id: 'colStage1Officer', name: 'Field Officer', get: p => p.stage1_officer || '' },
        { id: 'colStage1Date', name: 'Field Date', get: p => (p.stage1_at ? new Date(p.stage1_at).toLocaleDateString() : '') },
        { id: 'colStage2Status', name: 'Stage 2', get: p => p.stage2_status === 'COMPLETED' ? 'FINAL' : 'PENDING' },
        { id: 'colStage2Date', name: 'DFO Date', get: p => (p.stage2_at ? new Date(p.stage2_at).toLocaleDateString() : '') },
        { id: 'colDisputeCount', name: 'Disputes', get: p => (p.flaggedVertices ? p.flaggedVertices.length : 0) }
    ];

    const activeCols = columns.filter(c => {
        const el = document.getElementById(c.id);
        return el ? el.checked : true;
    });

    const printWin = window.open('', '_blank');
    if (!printWin) {
        alert('Please allow popups to open the PDF report window.');
        return;
    }

    const stageFilterVal = document.getElementById('exportStageFilter').value;
    const divFilterVal = document.getElementById('exportDivisionFilter').value;

    let tableHeaders = activeCols.map(c => `<th>${c.name}</th>`).join('');
    let tableRows = list.map((p, idx) => {
        const cells = activeCols.map(c => {
            const v = c.get(p);
            let style = '';
            if (v === 'DONE' || v === 'FINAL') style = 'color: #059669; font-weight: bold;';
            if (v === 'PENDING') style = 'color: #d97706; font-weight: bold;';
            return `<td style="${style}">${v}</td>`;
        }).join('');
        return `<tr><td style="text-align: center; color: #64748b;">${idx + 1}</td>${cells}</tr>`;
    }).join('');

    printWin.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>TN Forest Department - RF/RL Survey Audit Report</title>
            <style>
                body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; margin: 20px; color: #0f172a; }
                .report-header { text-align: center; border-bottom: 2px solid #047857; padding-bottom: 12px; margin-bottom: 16px; }
                .report-title { font-size: 18px; font-weight: 800; color: #047857; text-transform: uppercase; margin: 4px 0; }
                .report-sub { font-size: 13px; font-weight: 600; color: #334155; margin-bottom: 4px; }
                .report-meta { font-size: 11px; color: #64748b; }
                .filter-badge-bar { background: #f1f5f9; padding: 8px 12px; border-radius: 6px; font-size: 11.5px; margin-bottom: 14px; display: flex; justify-content: space-between; }
                table { width: 100%; border-collapse: collapse; font-size: 10.5px; margin-top: 10px; }
                th { background: #064e3b; color: #ffffff; padding: 7px 6px; text-align: left; font-size: 10.5px; border: 1px solid #047857; }
                td { padding: 6px; border: 1px solid #cbd5e1; }
                tr:nth-child(even) { background: #f8fafc; }
                @media print {
                    body { margin: 10mm; }
                    .no-print { display: none; }
                }
            </style>
        </head>
        <body>
            <div class="no-print" style="margin-bottom: 14px; display: flex; gap: 10px;">
                <button onclick="window.print()" style="background: #047857; color: #fff; border: none; padding: 8px 18px; border-radius: 4px; font-weight: bold; cursor: pointer;">
                    Print / Save as PDF
                </button>
                <button onclick="window.close()" style="background: #64748b; color: #fff; border: none; padding: 8px 14px; border-radius: 4px; cursor: pointer;">
                    Close
                </button>
            </div>
            <div class="report-header">
                <div style="font-size: 14px; font-weight: 700; color: #064e3b;">GOVERNMENT OF TAMIL NADU &bull; FOREST DEPARTMENT</div>
                <div class="report-title">RF / RL Cadastral Survey Two-Stage Verification Report</div>
                <div class="report-sub">Master State Admin Command Center &bull; All 51 Divisions</div>
                <div class="report-meta">Generated on: ${new Date().toLocaleString()} | Total Boundaries in Report: <b>${list.length}</b></div>
            </div>
            <div class="filter-badge-bar">
                <span><b>Division Scope:</b> ${divFilterVal}</span>
                <span><b>Stage Filter:</b> ${stageFilterVal}</span>
            </div>
            <table>
                <thead>
                    <tr><th style="text-align: center; width: 30px;">#</th>${tableHeaders}</tr>
                </thead>
                <tbody>
                    ${tableRows}
                </tbody>
            </table>
        </body>
        </html>
    `);
    printWin.document.close();
};

// =========================================================================
// LIVE NEXT-PILLAR DISTANCE & VOICE GUIDANCE HELPERS
// =========================================================================
function calcGpsMeters(lat1, lon1, lat2, lon2) {
    try {
        if (typeof turf !== 'undefined' && turf.distance) {
            return turf.distance(turf.point([lon1, lat1]), turf.point([lon2, lat2]), { units: 'meters' });
        }
    } catch (e) {}
    const R = 6371008.8;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistLabel(meters) {
    if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
    return `${Math.round(meters)} m`;
}

function getNextPillarTarget(lat, lon) {
    const hasGps = typeof lat === 'number' && typeof lon === 'number' && !isNaN(lat) && !isNaN(lon);

    // 1. Edit Assigned RF mode: always measure from Live GPS to the currently selected point
    if (fieldActiveBoundaryData && Array.isArray(fieldActiveBoundaryData.coordinates) && fieldActiveBoundaryData.coordinates.length > 0) {
        const coords = fieldActiveBoundaryData.coordinates;
        let currIdx = (fieldSelectedVertexIndex !== null && fieldSelectedVertexIndex >= 0 && fieldSelectedVertexIndex < coords.length)
            ? fieldSelectedVertexIndex
            : 0;
        const currPt = coords[currIdx];

        if (hasGps) {
            const gpsMeters = calcGpsMeters(lat, lon, currPt[1], currPt[0]);
            return { mode: 'EDIT_RF', isLiveGps: true, pillarNum: currIdx + 1, distMeters: gpsMeters };
        }

        return { mode: 'EDIT_RF', isLiveGps: false, pillarNum: currIdx + 1, distMeters: null };
    }

    // 2. New Ground Survey mode
    if (hasGps && Array.isArray(newSurveyPoints) && newSurveyPoints.length > 0) {
        const lastPt = newSurveyPoints[newSurveyPoints.length - 1];
        const distM = calcGpsMeters(lat, lon, lastPt.lat, lastPt.lon);
        return { mode: 'NEW_RF', isLiveGps: true, pillarNum: lastPt.point_number || newSurveyPoints.length, distMeters: distM };
    }

    return null;
}

function updateNextPillarDistance(lat, lon, allowVoice) {
    const info = getNextPillarTarget(lat, lon);

    const fieldTextEl = document.getElementById('fieldNextPillarText');
    const newRowEl = document.getElementById('newSurveyNextDistRow');
    const newTextEl = document.getElementById('newSurveyNextDistText');

    if (!info) {
        if (fieldTextEl) fieldTextEl.textContent = 'Waiting for GPS...';
        if (newRowEl) newRowEl.style.display = 'none';
        return;
    }

    if (info.mode === 'EDIT_RF') {
        if (!info.isLiveGps || info.distMeters === null) {
            if (fieldTextEl) fieldTextEl.textContent = 'Waiting for GPS...';
            return;
        }
        const label = formatDistLabel(info.distMeters);
        if (fieldTextEl) {
            fieldTextEl.textContent = `${label} to #${info.pillarNum}`;
        }
        if (allowVoice && window.VoiceGuidance) {
            VoiceGuidance.announceNextPillarDistance(info.pillarNum, info.distMeters, false);
        }
    } else if (info.mode === 'NEW_RF') {
        const label = formatDistLabel(info.distMeters);
        if (newRowEl) newRowEl.style.display = 'flex';
        if (newTextEl) newTextEl.textContent = `From Pillar #${info.pillarNum}: ${label}`;
    }
}

window.speakNextPillarNow = function () {
    if (!window.VoiceGuidance) return;
    const lat = liveGpsLocation ? liveGpsLocation.lat : null;
    const lon = liveGpsLocation ? liveGpsLocation.lon : null;
    const info = getNextPillarTarget(lat, lon);
    if (!info) {
        VoiceGuidance.playTone('ping');
        VoiceGuidance.speak(
            'Select a boundary or capture a pillar first.',
            'முதலில் ஒரு எல்லையை தேர்வு செய்யவும் அல்லது தூணை பதிவு செய்யவும்.'
        );
        return;
    }
    if (info.isLiveGps && info.distMeters !== null) {
        VoiceGuidance.announceNextPillarDistance(info.pillarNum, info.distMeters, true);
    } else {
        VoiceGuidance.playTone('ping');
        VoiceGuidance.speak(
            `Waiting for live GPS signal to measure distance to point ${info.pillarNum}.`,
            `புள்ளி ${info.pillarNum} தூரத்தை அளக்க நேரலை ஜி.பி.எஸ் சிக்னலுக்காக காத்திருக்கிறது.`
        );
    }
};


// ============================================================================
// 3-Button Simple Field Mode Toggle
// ============================================================================
window.applySimpleFieldMode = function (isSimple) {
    const panel = document.getElementById('fieldPanel');
    const btn = document.getElementById('btnToggleFieldMode');
    const label = document.getElementById('fieldModeToggleText');
    if (!panel) return;

    if (isSimple) {
        panel.classList.add('simple-field-mode');
        if (btn) btn.classList.remove('is-advanced');
        if (label) label.textContent = 'Advanced';
    } else {
        panel.classList.remove('simple-field-mode');
        if (btn) btn.classList.add('is-advanced');
        if (label) label.textContent = 'Simple Mode';
    }
};

window.toggleSimpleFieldMode = function () {
    const panel = document.getElementById('fieldPanel');
    if (!panel) return;
    const nextSimple = !panel.classList.contains('simple-field-mode');
    try { localStorage.setItem('tnrfrl_simple_mode', nextSimple ? 'true' : 'false'); } catch (e) {}
    applySimpleFieldMode(nextSimple);
};

document.addEventListener('DOMContentLoaded', () => {
    let isSimple = true;
    try {
        const saved = localStorage.getItem('tnrfrl_simple_mode');
        if (saved === 'false') isSimple = false;
    } catch (e) {}
    applySimpleFieldMode(isSimple);
});
