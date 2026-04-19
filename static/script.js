/**
 * script.js — NetRide: Smart Bus Tracker
 */
'use strict';

let currentBus = 'A1';

const MAP_CENTER = [12.9620, 80.2307];
const MAP_ZOOM   = 14;
const POLL_MS    = 1500;
const LERP_MS    = 1400;

const map = L.map('map', { zoomControl: false }).setView(MAP_CENTER, MAP_ZOOM);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
}).addTo(map);
L.control.zoom({ position: 'topright' }).addTo(map);

// ── Map paths (bolder route, prominent) ──
const completedPolyline = L.polyline([], { color:'#3d6b5e', weight:5, opacity:0.4, dashArray:'6 6', lineCap:'round' }).addTo(map);
const remainingPolyline = L.polyline([], { color:'#3d6b5e', weight:5, opacity:1, lineCap:'round' }).addTo(map);
const predictedPolyline = L.polyline([], { color:'#a05c00', weight:4, opacity:.7, dashArray:'4 6', lineCap:'round' }).addTo(map);

// ── Bus marker with uncertainty ripple ──
function buildBusIcon(uncertain, isTraffic) {
  const ucClass = uncertain ? ' uncertain' : '';
  const trClass = isTraffic ? ' traffic-slow' : '';
  return L.divIcon({
    html: `
      <div class="bus-marker${ucClass}${trClass}">
        <div class="bus-ripple"></div>
        <div class="bus-label">${currentBus}</div>
        <div class="bus-window w1"></div><div class="bus-window w2"></div>
        <div class="bus-wheel wh1"></div><div class="bus-wheel wh2"></div>
      </div>
    `,
    className: '', iconSize: [40, 20], iconAnchor: [20, 10],
  });
}
let currentUncertain = false;
const busMarker = L.marker(MAP_CENTER, { icon: buildBusIcon(false), zIndexOffset: 9999 }).addTo(map);

const stopMarkersGroup = L.layerGroup().addTo(map);
let currentStopsDataStr = '';

let displayPos = { lat: MAP_CENTER[0], lng: MAP_CENTER[1] };
let fromPos = null, toPos = null, lerpStart = null;
let etaSecondsInternal = 0;
let etaSecondsTarget   = 0;   // server-side ETA we lerp toward
let etaLerpRate        = 30;  // seconds per second we allow ETA to move (smooth)
let lastEtaTick = performance.now();

// ── ETA formatter (Google Maps Style) ──
function formatETA(sec) {
  if (sec <= 0) return { text: 'Arrived', type: 'arrived' };
  const m = Math.max(1, Math.round(sec / 60));
  return { text: `${m}`, type: 'minutes' };
}

function updateCountdown() {
  // We simply update the static clock formatting
  const el = document.getElementById('live-countdown');
  if (window.currentBoardingCountdown > 0) {
     el.innerHTML = `<span class="hour">⏸</span>`;
  } else {
     const fmt = formatETA(etaSecondsInternal);
     if (fmt.type === 'arrived') {
       el.innerHTML = fmt.text;
     } else {
       el.innerHTML = `<span class="hour">${fmt.text}</span><span class="eta-unit">min</span>`;
     }
  }
}

function animLoop(ts) {
  if (lerpStart !== null && fromPos && toPos) {
    const t = Math.min(1, (ts - lerpStart) / LERP_MS);
    displayPos.lat = fromPos.lat + (toPos.lat - fromPos.lat) * t;
    displayPos.lng = fromPos.lng + (toPos.lng - fromPos.lng) * t;
    busMarker.setLatLng([displayPos.lat, displayPos.lng]);
    if (t >= 1) lerpStart = null;
  }
  requestAnimationFrame(animLoop);
}
requestAnimationFrame(animLoop);

async function poll() {
  try {
    const r = await fetch(`/api/state?bus=${currentBus}`);
    if (r.ok) handleState(await r.json());
  } catch (_) {}
  setTimeout(poll, POLL_MS);
}
setTimeout(poll, 150);

document.getElementById('bus-select').addEventListener('change', (e) => {
  currentBus = e.target.value;
  document.getElementById('sidebar-route').textContent = e.target.options[e.target.selectedIndex].text.toUpperCase();
  
  completedPolyline.setLatLngs([]);
  remainingPolyline.setLatLngs([]);
  predictedPolyline.setLatLngs([]);
  stopMarkersGroup.clearLayers();
  currentStopsDataStr = '';
  
  busMarker.setIcon(buildBusIcon(false));
});

// ════════════════════════════════════════
// HANDLE STATE (core UI update loop)
// ════════════════════════════════════════
function handleState(d) {
  fromPos = { ...displayPos };
  toPos = { lat: d.lat, lng: d.lng };
  lerpStart = performance.now();

  // Snap ETA exactly like map recalculations
  etaSecondsInternal = d.eta_sec;
  window.currentBoardingCountdown = d.boarding_countdown || 0;
  
  // Call update to refresh UI immediately
  updateCountdown();

  // ── Bus marker uncertainty visual ──
  const isUncertain = d.network === 'weak' || d.network === 'offline' || d.network === 'battery';
  const isTraffic = d.is_traffic || false;
  if (isUncertain !== currentUncertain || isTraffic !== window.currentTrafficState) {
    currentUncertain = isUncertain;
    window.currentTrafficState = isTraffic;
    busMarker.setIcon(buildBusIcon(isUncertain, isTraffic));
  }

  // ── Route line style changes ──
  if (d.network === 'offline' || d.mode === 'predicting') {
    remainingPolyline.setStyle({ dashArray: '6 8', opacity: 0.5 });
  } else {
    remainingPolyline.setStyle({ dashArray: null, opacity: 1 });
  }

  // ── Delay / Traffic badge ──
  const dpil = document.getElementById('delay-badge');
  const ddot = document.getElementById('delay-dot');
  const dtxt = document.getElementById('delay-text');

  // Show "In Traffic" badge as soon as traffic mode is active
  if (d.is_traffic) {
    const kmh = Math.round(d.speed);
    dpil.style.background = 'var(--c-amber-bg)'; dtxt.style.color = 'var(--c-amber-accent)';
    ddot.style.background = 'var(--c-amber-accent)';
    dtxt.textContent = d.delay_min > 0 ? `🚦 +${d.delay_min} min · ${kmh} km/h` : `🚦 Traffic · ${kmh} km/h`;
  } else if (d.delay_min > 0) {
    dpil.style.background = 'var(--c-amber-bg)'; dtxt.style.color = 'var(--c-amber-accent)';
    ddot.style.background = 'var(--c-amber-accent)';
    dtxt.textContent = `+${d.delay_min} min late`;
  } else {
    dpil.style.background = 'var(--c-green-bg)'; dtxt.style.color = 'var(--c-green-text)';
    ddot.style.background = 'var(--c-green-accent)';
    dtxt.textContent = 'On time';
  }

  // ── Smart insight line ──
  const insightEl = document.getElementById('insight-line');
  const insightText = document.getElementById('insight-text');
  insightText.textContent = d.insight || 'Evaluating...';
  insightEl.className = 'insight-line';
  if (d.network === 'offline') insightEl.classList.add('insight-danger');
  else if (d.network === 'weak' || d.network === 'traffic') insightEl.classList.add('insight-warn');

  // ── Global status ──
  const conf = getStatusConfig(d.network, d.confidence);
  updateStatusComponent('top-status-bar', conf);
  updateStatusComponent('sidebar-status-box', conf);

  if (d.alerts && d.alerts.length > 0) {
     d.alerts.forEach(msg => showStatusToast(msg, conf));
  }

  // ── Confidence bar ──
  const confPct = Math.round(d.confidence);
  document.getElementById('conf-bar-pct').textContent = `${confPct}%`;
  const confFill = document.getElementById('conf-bar-fill');
  confFill.style.width = `${confPct}%`;
  confFill.className = 'conf-bar-fill';
  if (confPct < 50) confFill.classList.add('conf-danger');
  else if (confPct < 75) confFill.classList.add('conf-warn');

  // ── "Why this mode?" explainer ──
  const whyTitle = document.getElementById('why-title');
  const whyReasons = document.getElementById('why-reasons');
  
  let whyQ = 'Why live mode?';
  let reasons = ['GPS signal strong', 'Updates every ~1.5s', 'Position accurate to ±5m'];
  
  if (d.network === 'weak') {
    whyQ = 'Why hybrid mode?';
    reasons = ['GPS signal unstable', `Last update ${d.no_gps_s}s ago`, 'Predicting using past speed', `Accuracy reduced to ±${d.accuracy_m}m`];
  } else if (d.network === 'offline') {
    whyQ = 'Why prediction mode?';
    reasons = ['No GPS data available', 'Using last known speed + direction', 'Confidence decreasing over time', 'Position is approximate'];
  } else if (d.network === 'traffic') {
    whyQ = 'Why traffic mode?';
    const kmh = Math.round(d.speed);
    const delay = d.delay_min > 0 ? `, +${d.delay_min} min delay accrued` : ', no delay yet';
    reasons = ['Congestion detected on route', `Speed reduced to ${kmh} km/h`, 'ETA updating in real time' + delay, 'GPS still active and accurate'];
  } else if (d.network === 'battery') {
    whyQ = 'Why power mode?';
    reasons = ['Device battery low', 'Update frequency reduced', `Last GPS ${d.no_gps_s}s ago`, 'Estimating between updates'];
  }
  
  whyTitle.textContent = whyQ;
  whyReasons.innerHTML = reasons.map(r => `<li>${r}</li>`).join('');

  // ── Compact status grid ──
  document.getElementById('status-network').textContent = d.network.charAt(0).toUpperCase() + d.network.slice(1);
  document.getElementById('status-last-update').textContent = `${d.no_gps_s}s ago`;
  document.getElementById('status-accuracy').textContent = `±${d.accuracy_m}m`;
  document.getElementById('status-speed').textContent = `${Math.round(d.speed)} km/h`;

  // ── Next stop card ──
  const nextStops = d.next_stops || [];
  const nextStop = nextStops.length > 0 ? nextStops[0] : null;
  
  const nsName = document.getElementById('next-stop-name');
  const nsEta = document.getElementById('next-stop-eta');
  const nsPill = document.getElementById('next-stop-status');
  const nsCard = document.getElementById('next-stop-card');
  
  if (nextStop) {
    nsName.textContent = nextStop.name;
    nsPill.textContent = nextStop.status;
    
    const unit = nextStop.eta_unit || 'min';
    const etaText = unit === 'sec' ? `${nextStop.eta}s` : `${nextStop.eta} min`;
    
    nsPill.className = 'next-stop-status-pill';
    nsCard.classList.remove('boarding-active');
    
    if (nextStop.status === 'BOARDING') {
      nsPill.classList.add('pill-boarding');
      nsEta.textContent = `Boarding passengers (${d.boarding_countdown}s)`;
      nsCard.classList.add('boarding-active');
    } else if (nextStop.status === 'ARRIVING') {
      nsPill.classList.add('pill-arriving');
      nsEta.textContent = `${nextStop.eta_sec}s away`;
    } else if (nextStop.status === 'APPROACHING') {
      nsPill.classList.add('pill-approaching');
      nsEta.textContent = `${nextStop.dist_m}m · ${etaText}`;
    } else if (nextStop.status === 'PREDICTING') {
      nsPill.classList.add('pill-predicting');
      nsEta.textContent = `~${etaText} (estimated)`;
    } else if (nextStop.status === 'DELAYED') {
      nsPill.classList.add('pill-delayed');
      nsEta.textContent = `~${etaText}`;
    } else {
      nsPill.classList.add('pill-live');
      nsEta.textContent = etaText;
    }
  } else {
    nsName.textContent = 'End of route';
    nsEta.textContent = 'Route complete';
    nsPill.textContent = '✓';
    nsPill.className = 'next-stop-status-pill pill-live';
  }

  // ── Timeline (skip first stop = already in card) ──
  const nextList = document.getElementById('next-stops-list');
  const timelineSection = document.getElementById('timeline-section');
  const remaining = nextStops.slice(1); // skip first (shown in card)
  
  if (remaining.length === 0) {
    timelineSection.style.display = 'none';
  } else {
    timelineSection.style.display = '';
    nextList.innerHTML = '';
    
    remaining.forEach((s, i) => {
      const isLast = i === remaining.length - 1;
      
      const sUnit = s.eta_unit || 'min';
      let etaLabel;
      if (s.status === 'BOARDING') etaLabel = 'Now';
      else if (s.status === 'ARRIVING') etaLabel = `${s.eta_sec}s`;
      else if (sUnit === 'sec') etaLabel = `${s.eta}s`;
      else etaLabel = `${s.eta} min`;
      
      let li = `<li class="timeline-item">`;
      li += `<div class="t-dot t-dot-future"></div>`;
      if (!isLast) li += `<div class="t-line t-line-future"></div>`;
      li += `<div class="t-name faint">${s.name}</div>`;
      li += `<div class="t-pill t-pill-gray">${etaLabel}</div>`;
      li += `</li>`;
      nextList.insertAdjacentHTML('beforeend', li);
    });
  }

  updateStops(d.stops_data);
  updatePaths(d);
  autoPan(d.lat, d.lng);
}

function updateStops(stopsData) {
  if (!stopsData) return;
  const str = JSON.stringify(stopsData);
  if (str === currentStopsDataStr) return;
  currentStopsDataStr = str;
  stopMarkersGroup.clearLayers();

  stopsData.forEach(s => {
    let iconClass = s.is_next ? 'stop-marker-active' : 'stop-marker-passed';
    
    const icon = L.divIcon({
      html: `<div class="${iconClass}"><div class="stop-marker-dot"></div></div>`,
      className: '', iconSize: [12, 12], iconAnchor: [6, 6]
    });
    const m = L.marker([s.lat, s.lng], { icon: icon }).addTo(stopMarkersGroup);
    m.bindTooltip(s.name, { direction: 'top', offset: [0, -6] });
  });
}

function updatePaths(d) {
  if (d.completed_path?.length >= 2) {
    completedPolyline.setLatLngs(d.completed_path);
  } else {
    completedPolyline.setLatLngs([]);
  }
  
  if (d.remaining_path?.length >= 2) {
    remainingPolyline.setLatLngs(d.remaining_path);
  } else {
    remainingPolyline.setLatLngs([]);
  }
  
  if (d.predicted_path?.length >= 2 && d.mode === 'predicting') {
    predictedPolyline.setLatLngs(d.predicted_path);
  } else {
    predictedPolyline.setLatLngs([]);
  }
}

function autoPan(lat, lng) {
  const b = map.getBounds(), p = 0.008;
  if (!b.isValid()) return;
  if (lat < b.getSouth()+p || lat > b.getNorth()-p || lng < b.getWest()+p || lng > b.getEast()-p) {
    map.panTo([lat, lng], { animate: true, duration: 0.7 });
  }
}

// ════════════════════════════════════════
// SIMULATION CONTROLS
// ════════════════════════════════════════
const manualBtns = document.querySelectorAll('.manual-btn');
const autoBtn = document.getElementById('auto-sim-btn');

let isAutoMode = false;
let autoInterval = null;
let autoStepIndex = 0;
const autoSequence = [
   "strong", "traffic", "strong", "weak", "offline", "weak", "strong", "battery", "strong"
];

autoBtn.addEventListener('click', () => {
   isAutoMode = !isAutoMode;
   if (isAutoMode) {
      autoBtn.textContent = '■ Stop Demo';
      autoBtn.classList.add('auto-on');
      manualBtns.forEach(b => { b.disabled = true; b.classList.remove('active'); });
      
      autoStepIndex = 0;
      runAutoStep();
      autoInterval = setInterval(runAutoStep, 8000);
   } else {
      autoBtn.textContent = '▶ Demo';
      autoBtn.classList.remove('auto-on');
      manualBtns.forEach(b => b.disabled = false);
      clearInterval(autoInterval);
      manualBtns[0].click();
   }
});

function runAutoStep() {
   if (!isAutoMode) return;
   const mode = autoSequence[autoStepIndex % autoSequence.length];
   autoStepIndex++;
   
   manualBtns.forEach(b => {
      if(b.dataset.mode === mode) b.classList.add('active');
      else b.classList.remove('active');
   });
   
   triggerSimulationMode(mode, true);
}

manualBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    if (isAutoMode) return;
    const mode = btn.dataset.mode;
    manualBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    triggerSimulationMode(mode, false);
  });
});

async function triggerSimulationMode(mode, isAuto) {
    const prefix = isAuto ? 'Demo: ' : '';
    const msgs = {
      strong:  `${prefix}Signal restored — switching to live tracking`,
      traffic: `${prefix}Heavy traffic detected — ETA recalculating`,
      offline: `${prefix}Network lost — entering predictive mode`,
      weak:    `${prefix}Entering weak coverage — estimating position`,
      battery: `${prefix}Low battery — reducing update frequency`
    };
    
    const msg = msgs[mode] || '';
    if (msg) showStatusToast(msg, getStatusConfig(mode, 100));
    
    try {
      await fetch('/api/network', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: mode, bus: currentBus }),
      });
    } catch (_) {}
}

// ════════════════════════════════════════
// STATUS CONFIG
// ════════════════════════════════════════
function getStatusConfig(network, confidence) {
  let conf = { theme: 'theme-live', icon: '<div class="pulse-circle"></div>', title: 'Live tracking', sub: 'Receiving real-time GPS updates', anim: 'anim-pulse' };
  if (network === 'weak') {
    conf = { theme: 'theme-weak', icon: '⚠️', title: 'Weak signal', sub: 'Estimating position between gaps', anim: 'anim-fade' };
  } else if (network === 'offline') {
    conf = { theme: 'theme-offline', icon: '⛔', title: 'No signal', sub: 'Predicting using last known data', anim: '' };
  } else if (network === 'traffic') {
    conf = { theme: 'theme-traffic', icon: '🚦', title: 'Traffic delay', sub: 'Speed reduced, ETA adjusted', anim: 'anim-shake' };
  } else if (network === 'battery') {
    conf = { theme: 'theme-battery', icon: '🔋', title: 'Power saving', sub: 'Reduced update frequency', anim: '' };
  }
  
  if (network !== 'offline' && confidence < 70 && network !== 'traffic' && network !== 'battery') {
     conf = { theme: 'theme-hybrid', icon: '🧠', title: 'Hybrid tracking', sub: 'Combining GPS + AI prediction', anim: '' };
  }
  return conf;
}

function updateStatusComponent(containerId, conf) {
   const el = document.getElementById(containerId);
   if(!el) return;
   el.className = `status-box ${conf.theme}`;
   
   const iconEl = el.querySelector('.status-icon');
   if(iconEl) {
     iconEl.innerHTML = conf.icon;
     iconEl.className = `status-icon ${conf.anim}`;
   }
   const titleEl = el.querySelector('.status-title');
   if(titleEl) titleEl.textContent = conf.title;
   const subEl = el.querySelector('.status-subtext');
   if(subEl) subEl.textContent = conf.sub;
}

function showStatusToast(message, conf) {
   const tc = document.getElementById('toast-container');
   if(!tc) return;
   
   // Clean existing toasts to ensure the UI looks exceptionally clean and single-focused
   tc.innerHTML = '';
   
   const wrap = document.createElement('div');
   wrap.className = 'toast-wrap';
   
   wrap.innerHTML = `
      <div class="status-box ${conf.theme}">
          <div class="status-icon ${conf.anim}">${conf.icon}</div>
          <div class="status-content">
             <div class="status-title">${conf.title}</div>
             <div class="status-subtext">${message}</div>
          </div>
      </div>
   `;
   
   tc.appendChild(wrap);
   void wrap.offsetWidth;
   wrap.classList.add('toast-show');
   
   setTimeout(() => {
      wrap.classList.remove('toast-show');
      wrap.classList.add('toast-hide');
      setTimeout(() => wrap.remove(), 400);
   }, 3500);
}
