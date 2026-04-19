// ═══════════════════════════════════════════════════
//  NETRIDE  —  app.js
//  Single-Vehicle Focus Edition
// ═══════════════════════════════════════════════════

// Chennai city centre
const MAP_CENTER = [13.0827, 80.2707];

// ─── THEME ──────────────────────────────────────────
const TILES = {
    dark:  'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    light: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png'
};
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

let currentTheme = localStorage.getItem('netride-theme') || 'dark';
document.body.classList.toggle('light', currentTheme === 'light');

// ─── MAP ────────────────────────────────────────────
const map = L.map('map', { zoomControl: false }).setView(MAP_CENTER, 12);

let tileLayer = L.tileLayer(TILES[currentTheme], {
    attribution: TILE_ATTR, subdomains: 'abcd', maxZoom: 20
}).addTo(map);

L.control.zoom({ position: 'bottomright' }).addTo(map);

// ─── THEME TOGGLE ───────────────────────────────────
document.getElementById('theme-toggle').addEventListener('click', () => {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('netride-theme', currentTheme);
    document.body.classList.toggle('light', currentTheme === 'light');
    map.removeLayer(tileLayer);
    tileLayer = L.tileLayer(TILES[currentTheme], {
        attribution: TILE_ATTR, subdomains: 'abcd', maxZoom: 20
    }).addTo(map);
    // re-raise all active polylines above new tile layer
    Object.values(completedLayers).forEach(l => l && l.bringToFront());
    Object.values(remainingLayers).forEach(l => l && l.bringToFront());
    document.getElementById('theme-toggle').textContent = currentTheme === 'dark' ? '🌙' : '☀️';
});
document.getElementById('theme-toggle').textContent = currentTheme === 'dark' ? '🌙' : '☀️';

// ═══════════════════════════════════════════════════
//  STATE
// ═══════════════════════════════════════════════════
let selectedVehicleId = null;
let vehiclesState    = {};   // { id: { ...serverData } }
let markerLayers     = {};   // Leaflet markers
let completedLayers  = {};   // Gray polyline — already-driven path
let remainingLayers  = {};   // Blue dashed — upcoming path
let trackingLabel    = null; // DivOverlay label near selected marker

let simulationMode  = 'auto';
let simulationState = { network: 'strong', traffic: 'low', battery_low: false };

// ─── UI REFS ────────────────────────────────────────
const uiGlobalStatus = document.querySelector('#global-status-text strong');
const uiExpBar       = document.getElementById('explanation-bar');
const uiVehicleList  = document.getElementById('vehicle-list');
const uiFloatingInfo = document.getElementById('floating-info');

// ═══════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════
function formatETA(seconds) {
    if (seconds <= 0) return 'Arrived';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/** Return label text based on next meaningful stop index */
function nextStopLabel(v) {
    const pts = v.route_pts;
    if (!pts || pts.length === 0) return '—';
    // Approximate: show progress as a named checkpoint
    const pct = v.current_index / Math.max(1, pts.length - 1);
    if (pct < 0.25)  return 'Stop 1 (Quarter)';
    if (pct < 0.50)  return 'Stop 2 (Midway)';
    if (pct < 0.75)  return 'Stop 3 (Three-quarter)';
    return 'Terminal';
}

// ═══════════════════════════════════════════════════
//  SIMULATION CONTROLS
// ═══════════════════════════════════════════════════
async function pushSimulationState() {
    try {
        await fetch('/api/simulation/toggle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(simulationState)
        });
        updateSimUI();
    } catch (e) { console.error(e); }
}

document.getElementById('btn-auto').addEventListener('click', () => {
    simulationState.mode = 'auto';
    simulationMode = 'auto';
    document.getElementById('manual-controls').style.display = 'none';
    document.getElementById('btn-auto').classList.add('active');
    document.getElementById('btn-manual').classList.remove('active');
    pushSimulationState();
});

document.getElementById('btn-manual').addEventListener('click', () => {
    simulationState.mode = 'manual';
    simulationMode = 'manual';
    document.getElementById('manual-controls').style.display = 'block';
    document.getElementById('btn-manual').classList.add('active');
    document.getElementById('btn-auto').classList.remove('active');
    pushSimulationState();
});

document.querySelectorAll('#manual-controls .btn').forEach(btn => {
    btn.addEventListener('click', e => {
        if (e.target.id === 'btn-battery') {
            simulationState.battery_low = !simulationState.battery_low;
            e.target.classList.toggle('active', simulationState.battery_low);
        } else {
            const type = e.target.getAttribute('data-type');
            const val  = e.target.getAttribute('data-val');
            simulationState[type] = val;
            e.target.parentElement.querySelectorAll('.btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
        }
        pushSimulationState();
    });
});

function updateSimUI() {
    let text = '';
    uiExpBar.className = '';
    uiGlobalStatus.style.color = 'var(--accent-blue)';
    uiGlobalStatus.innerText   = 'LIVE';

    if (simulationState.network === 'offline') {
        text = 'Offline — prediction mode active';
        uiExpBar.className = 'offline';
        uiGlobalStatus.style.color = 'var(--accent-red)';
        uiGlobalStatus.innerText   = 'OFFLINE';
    } else if (simulationState.network === 'weak') {
        text = 'Weak network — ML predictive smoothing active';
        uiExpBar.className = 'weak';
        uiGlobalStatus.style.color = 'var(--accent-yellow)';
        uiGlobalStatus.innerText   = 'HYBRID';
    } else {
        text = 'Live tracking — receiving realtime GPS updates';
    }

    if (simulationState.traffic !== 'low') text += ' | Heavy Traffic';
    uiExpBar.innerText = text;
}

// ═══════════════════════════════════════════════════
//  ROUTE POLYLINES — split into completed & remaining
// ═══════════════════════════════════════════════════

/** Rebuild the two polyline segments for a vehicle */
function rebuildRouteLayers(id) {
    const v = vehiclesState[id];
    if (!v || !v.route_pts || v.route_pts.length < 2) return;

    const pts     = v.route_pts;
    const cutIdx  = Math.min(v.current_index, pts.length - 1);

    const completedPts = pts.slice(0, cutIdx + 1);   // driven so far
    const remainingPts = pts.slice(cutIdx);            // still to go

    // ── Completed (gray) ──
    if (completedLayers[id]) { map.removeLayer(completedLayers[id]); }
    completedLayers[id] = L.polyline(completedPts.length >= 2 ? completedPts : [pts[0], pts[0]], {
        color: '#555a66',
        weight: 4,
        opacity: 0,        // hidden by default, shown on selection
        lineCap: 'round'
    }).addTo(map);

    // ── Remaining (blue dashed with glow) ──
    if (remainingLayers[id]) { map.removeLayer(remainingLayers[id]); }
    remainingLayers[id] = L.polyline(remainingPts.length >= 2 ? remainingPts : [pts[pts.length - 1], pts[pts.length - 1]], {
        color: v.color,
        weight: 4,
        opacity: 0,        // hidden by default, shown on selection
        dashArray: '8 10',
        lineCap: 'round'
    }).addTo(map);
}

/** Update cut-point of existing layers without rebuilding (called every 100 ms) */
function updateRouteSplit(id) {
    const v = vehiclesState[id];
    if (!v || !v.route_pts) return;

    const pts    = v.route_pts;
    const cutIdx = Math.min(v.current_index, pts.length - 1);

    const completedPts = pts.slice(0, cutIdx + 1);
    const remainingPts = pts.slice(cutIdx);

    if (completedLayers[id] && completedPts.length >= 2) {
        completedLayers[id].setLatLngs(completedPts);
    }
    if (remainingLayers[id] && remainingPts.length >= 2) {
        remainingLayers[id].setLatLngs(remainingPts);
    }
}

// ═══════════════════════════════════════════════════
//  TRACKING LABEL (tooltip near selected marker)
// ═══════════════════════════════════════════════════
function removeTrackingLabel() {
    if (trackingLabel) { map.removeLayer(trackingLabel); trackingLabel = null; }
}

function updateTrackingLabel(v) {
    removeTrackingLabel();
    const labelHtml = `
      <div class="tracking-label">
        <span class="tl-tag">🚍 Tracking</span>
        <span class="tl-name">${v.name.split(' - ')[0]}</span>
        <span class="tl-stop">Next: ${nextStopLabel(v)}</span>
      </div>`;
    trackingLabel = L.marker([v.lat, v.lng], {
        icon: L.divIcon({
            html: labelHtml,
            className: '',
            iconSize: [160, 56],
            iconAnchor: [-18, 46]   // offset so it sits above-right of the bus dot
        }),
        zIndexOffset: 2000,
        interactive: false
    }).addTo(map);
}

// ═══════════════════════════════════════════════════
//  VEHICLE SYNC  (per-poll data from backend)
// ═══════════════════════════════════════════════════
function syncVehicle(serverV) {
    if (!vehiclesState[serverV.id]) {
        // First time we see this vehicle — init everything
        vehiclesState[serverV.id] = { ...serverV };

        // Build route split layers (hidden until selected)
        rebuildRouteLayers(serverV.id);

        // Create marker — small faded pill by default
        const iconHtml = buildMarkerHtml(serverV, false);
        const icon = L.divIcon({ html: iconHtml, className: '', iconSize: [24, 24], iconAnchor: [12, 12] });

        markerLayers[serverV.id] = L.marker([serverV.lat, serverV.lng], { icon })
            .addTo(map)
            .on('click', () => selectVehicle(serverV.id));

    } else {
        // Update data fields
        const v = vehiclesState[serverV.id];
        v.lat           = serverV.lat;
        v.lng           = serverV.lng;
        v.eta           = serverV.eta;
        v.confidence    = serverV.confidence;
        v.battery       = serverV.battery;
        v.mode          = serverV.mode;
        v.current_index = serverV.current_index;
        v.progress      = serverV.progress;
    }
}

function buildMarkerHtml(v, isSelected) {
    const size  = isSelected ? 36 : 20;
    const inner = isSelected ? 16 : 8;
    const pulse = isSelected ? 'bus-pulse' : '';
    return `<div class="bus-marker ${v.mode ? v.mode.toLowerCase() : 'live'} ${pulse}"
                 style="width:${size}px;height:${size}px;border-color:${v.color};${isSelected ? `box-shadow:0 0 18px ${v.color};` : 'opacity:0.45;border-width:2px;'}">
              <div class="bus-inner" style="width:${inner}px;height:${inner}px;background:${v.color}"></div>
            </div>`;
}

// ═══════════════════════════════════════════════════
//  SELECT / DESELECT
// ═══════════════════════════════════════════════════
function selectVehicle(id) {
    if (selectedVehicleId === id) {
        // ── Deselect ────────────────────────────────
        selectedVehicleId = null;
        removeTrackingLabel();

        // Hide all route layers
        Object.keys(completedLayers).forEach(k => {
            completedLayers[k] && completedLayers[k].setStyle({ opacity: 0 });
            remainingLayers[k] && remainingLayers[k].setStyle({ opacity: 0 });
        });

        // Reset all markers to small faded dots
        Object.values(vehiclesState).forEach(v => applyMarkerStyle(v, false));

        uiFloatingInfo.classList.remove('visible');

    } else {
        // ── Select ──────────────────────────────────
        const prev = selectedVehicleId;
        selectedVehicleId = id;

        // Deselect previous marker if any
        if (prev && vehiclesState[prev]) applyMarkerStyle(vehiclesState[prev], false);

        // Hide all route layers first
        Object.keys(completedLayers).forEach(k => {
            completedLayers[k] && completedLayers[k].setStyle({ opacity: 0 });
            remainingLayers[k] && remainingLayers[k].setStyle({ opacity: 0 });
        });

        // Show ONLY selected vehicle's routes
        if (completedLayers[id]) completedLayers[id].setStyle({ opacity: 0.55 });
        if (remainingLayers[id]) remainingLayers[id].setStyle({ opacity: 0.95 });

        // Enlarge selected marker, shrink all others
        Object.values(vehiclesState).forEach(v => applyMarkerStyle(v, v.id === id));

        // Auto-pan map to selected vehicle
        const v = vehiclesState[id];
        if (v) map.flyTo([v.lat, v.lng], 14, { animate: true, duration: 0.8 });

        // Show floating info card
        uiFloatingInfo.classList.add('visible');

        // Add tracking label on map
        if (v) updateTrackingLabel(v);
    }

    renderDashboard();
    updateSelectedVehicleUI();
}

/** Rebuild the marker icon for a vehicle to reflect selected/deselected state */
function applyMarkerStyle(v, isSelected) {
    const marker = markerLayers[v.id];
    if (!marker) return;
    const icon = L.divIcon({
        html: buildMarkerHtml(v, isSelected),
        className: '',
        iconSize:  isSelected ? [36, 36] : [24, 24],
        iconAnchor: isSelected ? [18, 18] : [12, 12]
    });
    marker.setIcon(icon);
}

// ═══════════════════════════════════════════════════
//  SELECTED-VEHICLE INFO CARD
// ═══════════════════════════════════════════════════
function updateSelectedVehicleUI() {
    if (!selectedVehicleId || !vehiclesState[selectedVehicleId]) return;
    const v = vehiclesState[selectedVehicleId];

    document.getElementById('fi-title').innerText   = v.name;
    document.getElementById('fi-eta').innerText     = formatETA(v.eta);
    document.getElementById('fi-conf').innerText    = v.confidence + '%';
    document.getElementById('fi-battery').innerText = Math.round(v.battery) + '%';
    document.getElementById('fi-mode').innerText    = v.mode;

    const confEl = document.getElementById('fi-conf');
    confEl.style.color = v.confidence < 60 ? 'var(--accent-red)'
                       : v.confidence < 85 ? 'var(--accent-yellow)'
                       : 'var(--accent-green)';
}

// ═══════════════════════════════════════════════════
//  DASHBOARD (right panel list)
// ═══════════════════════════════════════════════════
function renderDashboard() {
    uiVehicleList.innerHTML = '';
    let totalConf = 0;

    Object.values(vehiclesState).forEach(v => {
        totalConf += v.confidence;

        const card = document.createElement('div');
        card.className = `vehicle-card ${selectedVehicleId === v.id ? 'active' : ''}`;
        card.onclick   = () => selectVehicle(v.id); // panel click → map sync

        const modeColor = v.mode === 'PREDICTIVE' ? 'var(--accent-red)'
                        : v.mode === 'HYBRID'      ? 'var(--accent-yellow)'
                        :                            'var(--accent-blue)';

        const isTracked = selectedVehicleId === v.id;
        card.innerHTML = `
          <div class="v-header">
            <span class="v-name">
              <div style="display:inline-block;width:8px;height:8px;border-radius:50%;
                          background:${v.color};margin-right:6px;
                          ${isTracked ? `box-shadow:0 0 6px ${v.color}` : ''}"></div>
              ${v.name.split(' - ')[0]}
              ${isTracked ? '<span class="v-tracking-badge">TRACKING</span>' : ''}
            </span>
            <span class="v-eta" style="color:${modeColor}">${formatETA(v.eta)}</span>
          </div>
          <div class="v-stats">
            <span>Conf: ${v.confidence}%</span>
            <span>Bat: ${Math.round(v.battery)}%</span>
          </div>
          <div class="v-stats" style="margin-top:6px;">
            <span class="v-pill" style="color:${modeColor}">${v.mode}</span>
            ${isTracked ? `<span class="v-pill" style="color:var(--accent-green);">▶ FOCUS</span>` : ''}
          </div>`;
        uiVehicleList.appendChild(card);
    });

    const keys = Object.keys(vehiclesState);
    if (keys.length > 0) {
        document.getElementById('stat-confidence').innerText = (totalConf / keys.length).toFixed(1) + '%';
    }
    const modeName = simulationState.network === 'offline' ? 'PREDICTIVE'
                   : simulationState.network === 'weak'    ? 'HYBRID' : 'LIVE';
    document.getElementById('stat-mode').innerText = modeName;
}

// ═══════════════════════════════════════════════════
//  FETCH FROM BACKEND
// ═══════════════════════════════════════════════════
async function fetchVehicles() {
    try {
        const [vResp, sResp] = await Promise.all([
            fetch('/api/vehicles'),
            fetch('/api/simulation/state')
        ]);
        const data    = await vResp.json();
        const simData = await sResp.json();

        simulationState = simData;
        if (simulationState.mode === 'auto') updateSimUI();

        data.forEach(v => syncVehicle(v));

        renderDashboard();
        updateSelectedVehicleUI();

    } catch (e) {
        console.warn('Backend fetch error — predictive dead-reckoning active', e);
    }
}

// ═══════════════════════════════════════════════════
//  100 ms ANIMATION TICK
// ═══════════════════════════════════════════════════
setInterval(() => {
    Object.values(vehiclesState).forEach(v => {
        const marker = markerLayers[v.id];
        if (!marker) return;

        // Smoothly move the physical marker dot
        marker.setLatLng([v.lat, v.lng]);

        // Keep the tracking label glued to the selected vehicle
        if (v.id === selectedVehicleId && trackingLabel) {
            trackingLabel.setLatLng([v.lat, v.lng]);
        }

        // Update the completed/remaining split in real-time
        if (v.id === selectedVehicleId) {
            updateRouteSplit(v.id);
        }

        // Update mode-indicator border on the marker (mode can change mid-run)
        const el = marker.getElement();
        if (el) {
            const dot = el.querySelector('.bus-marker');
            if (dot) {
                const isSelected = v.id === selectedVehicleId;
                if (!isSelected) {
                    // Keep faded for non-selected
                    dot.className = `bus-marker ${(v.mode || 'live').toLowerCase()}`;
                }
            }
        }
    });
}, 100);

// ═══════════════════════════════════════════════════
//  ADAPTIVE POLLING LOOP
// ═══════════════════════════════════════════════════
async function pullLoop() {
    await fetchVehicles();
    const delay = simulationState.network === 'offline' ? 8000
                : simulationState.network === 'weak'    ? 2500
                : 1000;
    setTimeout(pullLoop, delay);
}

// ─── INIT ───────────────────────────────────────────
pullLoop();
