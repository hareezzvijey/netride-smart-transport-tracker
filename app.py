import time
import threading
import random
import math
import os
from contextlib import asynccontextmanager

import requests as http_requests
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse, FileResponse
from pydantic import BaseModel

from utils import haversine
from prediction import (
    advance_along_route, get_current_position,
    get_heading, apply_confidence_decay,
    compute_eta, build_paths, remaining_distance
)

# ── ROUTES & STOPS ────────────────────────
ROUTES_CONFIG = {
    "A1": {
        "name": "A1 - Adyar → T.Nagar",
        "sparse": [
            [12.9516, 80.2573], # Adyar
            [12.9554, 80.2513], # LB Road
            [12.9645, 80.2312], # Velachery
            [12.9701, 80.2134], # Ashok Nagar
            [12.9716, 80.2040], # T.Nagar
        ],
        "stops": ["Adyar", "LB Road", "Velachery", "Ashok Nagar", "T.Nagar"],
    },
    "B2": {
        "name": "B2 - Velachery → Guindy",
        "sparse": [
            [12.9774, 80.2215], # Velachery
            [12.9830, 80.2210], # Checkpost
            [12.9904, 80.2185], # Raj Bhavan
            [13.0039, 80.2140], # Guindy
        ],
        "stops": ["Velachery", "Checkpost", "Raj Bhavan", "Guindy"],
    }
}

BASE_SPEED_KMH = 30.0

NETWORK_PARAMS = {
    "strong":  {"interval": 1.5,  "drop": 0.00, "speed_factor": 1.0},
    "weak":    {"interval": 7.0,  "drop": 0.30, "speed_factor": 1.0},
    "offline": {"interval": None, "drop": 1.00, "speed_factor": 1.0},
    "traffic": {"interval": 1.5,  "drop": 0.00, "speed_factor": 0.4},
    "battery": {"interval": 15.0, "drop": 0.10, "speed_factor": 1.0},
}

def fetch_osrm_route(waypoints: list):
    coord_str = ";".join(f"{lng},{lat}" for lat, lng in waypoints)
    url = (f"http://router.project-osrm.org/route/v1/driving/{coord_str}"
           "?overview=full&geometries=geojson")
    try:
        headers = {"User-Agent": "NetRideTracker/1.0 (Student Hackathon Project)"}
        resp = http_requests.get(url, headers=headers, timeout=10)
        data = resp.json()
        if data.get("code") == "Ok" and data.get("routes"):
            coords = data["routes"][0]["geometry"]["coordinates"]
            return [[lat, lng] for lng, lat in coords]
    except:
        pass
    return waypoints

def find_nearest_idx(point: list, route: list) -> int:
    best_i, best_d = 0, float('inf')
    for i, p in enumerate(route):
        d = haversine(point[0], point[1], p[0], p[1])
        if d < best_d:
            best_d, best_i = d, i
    return best_i

# Store fully hydrated routes here
ROUTES = {}

# ─────────────────────────────────────────────────────────────
# SHARED STATE FOR BOTH BUSES
# ─────────────────────────────────────────────────────────────
lock  = threading.Lock()
buses_state = {}

def init_bus_state(bus_id: str):
    rt = ROUTES[bus_id]["route"]
    buses_state[bus_id] = {
        # Core public
        "lat": rt[0][0], "lng": rt[0][1],
        "speed": BASE_SPEED_KMH, "heading": 0.0,
        "mode": "live", "network": "strong", "confidence": 100.0,
        "eta_sec": 0, "delay_min": 0, "status_text": "Live Tracking",
        "boarding_countdown": 0, "boarding_stop": "",
        "insight": "Starting route...",
        "completed_path": [list(rt[0])], "remaining_path": [list(r) for r in rt],
        "predicted_path": [],
        "alerts": [],
        "next_stops": [], "walk_info": {"stop": "", "mins": 0},
        "stops_data": [],
        
        # Internal tracking
        "_seg_idx": 0, "_seg_progress": 0.0,
        "_last_tick_t": time.time(), "_last_update_t": time.time(),
        "_offline_buffer": [], "_pending_alerts": [],
        "_boarding_until": 0.0, "_last_stop_idx_visited": 0,
        "_accumulated_delay_sec": 0.0,   # delay memory for badge display
        "_current_speed_factor": 1.0,    # smoothly lerps toward target speed factor
    }

def get_trust_reasons(network: str, no_gps_s: float):
    # Simplified USER-LANGUAGE trust indicators
    if network == "offline":
        return ["No GPS data", "Predicting offline"]
    elif network == "weak" or network == "battery":
        return ["Weak signal", "Estimating between gaps"]
    else:
        return ["Recent GPS update", "Good signal"]

def _get_public_state(bus_id: str) -> dict:
    if bus_id not in buses_state:
        bus_id = "A1"
    
    st = buses_state[bus_id]
    
    # Drain any internal alerts into the public payload
    if st["_pending_alerts"]:
        st["alerts"] = list(st["_pending_alerts"])
        st["_pending_alerts"].clear()
    else:
        st["alerts"] = []
        
    pub = {k: v for k, v in st.items() if not k.startswith("_")}
    
    now = time.time()
    no_gps_s = now - st["_last_update_t"]
    pub["no_gps_s"] = int(no_gps_s) if st["network"] != "offline" else int(no_gps_s)
    
    params = NETWORK_PARAMS[st["network"]]
    pub["update_interval"] = params["interval"]
    
    # Accuracy mapping
    if st["network"] == "strong": pub["accuracy_m"] = 5
    elif st["network"] == "weak": pub["accuracy_m"] = 50
    elif st["network"] == "traffic": pub["accuracy_m"] = 10
    elif st["network"] == "battery": pub["accuracy_m"] = 25
    else: pub["accuracy_m"] = 100 + int(no_gps_s * 2) # Offline grows over time

    pub["trust_reasons"] = get_trust_reasons(st["network"], no_gps_s)
    
    if st["confidence"] >= 80:
        pub["conf_text"] = "Reliable"
    elif st["confidence"] >= 40:
        pub["conf_text"] = "Estimated"
    else:
        pub["conf_text"] = "Low Accuracy"

    return pub

# ─────────────────────────────────────────────────────────────
# SIMULATION TICK (RUNS FOR BOTH BUSES)
# ─────────────────────────────────────────────────────────────
def _simulation_tick() -> None:
    now = time.time()
    
    for bus_id in buses_state:
        st = buses_state[bus_id]
        dt = now - st["_last_tick_t"]
        st["_last_tick_t"] = now

        network = st["network"]
        params  = NETWORK_PARAMS[network]
        target_speed_factor = params["speed_factor"]

        # ── SMOOTH SPEED TRANSITION ──────────────────────────────
        lerp_rate = 0.30 * dt   # 30% of gap closed each second
        st["_current_speed_factor"] += (target_speed_factor - st["_current_speed_factor"]) * lerp_rate
        if abs(st["_current_speed_factor"] - target_speed_factor) < 0.005:
            st["_current_speed_factor"] = target_speed_factor

        traffic_factor  = st["_current_speed_factor"]
        effective_speed = BASE_SPEED_KMH * traffic_factor

        # Advance bus
        dist_km = (effective_speed / 3600.0) * dt
        route_pts = ROUTES[bus_id]["route"]
        stop_indices = ROUTES[bus_id]["stop_indices"]
        stop_names = ROUTES_CONFIG[bus_id]["stops"]

        # Boarding logic (Stop delay)
        is_boarding = False
        if now < st["_boarding_until"]:
            dist_km = 0
            effective_speed = 0
            is_boarding = True
            st["boarding_countdown"] = int(math.ceil(st["_boarding_until"] - now))
            st["mode"] = "live"
        else:
            st["boarding_countdown"] = 0
            st["boarding_stop"] = ""

        # Optional route loop reset check
        if st["_seg_idx"] == 0 and st["_seg_progress"] == 0:
            st["_last_stop_idx_visited"] = 0
        
        seg_idx, seg_progress, looped = advance_along_route(
            st["_seg_idx"], st["_seg_progress"], route_pts, dist_km
        )
        
        if looped:
            st["_last_stop_idx_visited"] = 0
            
        st["_seg_idx"] = seg_idx
        st["_seg_progress"] = seg_progress

        cur_lat, cur_lng = get_current_position(seg_idx, seg_progress, route_pts)
        hdg = get_heading(seg_idx, route_pts)

        # Check if approaching unvisited stop
        next_stop_i = None
        for i, s_idx in enumerate(stop_indices):
            if s_idx > seg_idx and i > st["_last_stop_idx_visited"]:
                next_stop_i = i
                break

        if next_stop_i is not None and not is_boarding:
            stop_lat, stop_lng = route_pts[stop_indices[next_stop_i]]
            d_to_stop = haversine(cur_lat, cur_lng, stop_lat, stop_lng)
            if d_to_stop <= 0.035: # < 35 meters
                st["_last_stop_idx_visited"] = next_stop_i
                st["_boarding_until"] = now + 5.0 # 5 second pause
                dist_km = 0 # stop moving
                is_boarding = True
                st["boarding_countdown"] = 5
                st["boarding_stop"] = stop_names[next_stop_i]

        # Buffer when offline
        if network == "offline":
            st["_offline_buffer"].append([cur_lat, cur_lng])

        # GPS updates
        should_update = False
        interval = params["interval"]
        drop_rate = params["drop"]

        if network != "offline" and interval is not None:
            elapsed = now - st["_last_update_t"]
            if elapsed >= interval and random.random() >= drop_rate:
                should_update = True

        # Confidence logic based on network targets
        target_conf = 100.0
        if network == "weak": target_conf = random.uniform(65, 75)
        elif network == "offline": target_conf = random.uniform(35, 45)
        elif network == "traffic": target_conf = random.uniform(90, 95)
        elif network == "battery": target_conf = random.uniform(60, 70)
        
        st["confidence"] += (target_conf - st["confidence"]) * 0.1

        if should_update:
            st["_last_update_t"] = now
            if st["_offline_buffer"]:
                packet_count = len(st["_offline_buffer"])
                st["_offline_buffer"] = []
                st["_pending_alerts"].append(f"Store-and-Forward Sync: Successfully restored {packet_count} buffered GPS packets to backend!")
            st["mode"] = "live" if network in ("strong", "traffic") else "delayed"
        else:
            elapsed = now - st["_last_update_t"]
            if network == "offline":
                st["mode"] = "predicting"
            elif network in ("weak", "battery"):
                st["mode"] = "predicting" if elapsed > interval * 1.5 else "delayed"
            else:
                st["mode"] = "live"

        # Apply status text + smart insight for USER
        if is_boarding:
            st["status_text"] = "Boarding..."
            st["insight"] = f"Stopped at {st['boarding_stop']} — boarding passengers"
        elif st["mode"] == "predicting":
            st["status_text"] = "Predicting movement"
            st["insight"] = "No GPS signal — predicting using last known speed and direction"
        elif st["mode"] == "delayed":
            st["status_text"] = "Estimating movement"
            st["insight"] = "Signal unstable — estimating between sparse GPS updates"
        elif target_speed_factor < 1.0:
            delay_m = int(max(1, round(st["_accumulated_delay_sec"] / 60.0)))
            kmh = round(effective_speed)
            st["status_text"] = "In Traffic"
            st["insight"] = f"+{delay_m} min delay • localized congestion ({kmh} km/h)"
        elif st["_accumulated_delay_sec"] > 30 and traffic_factor >= 1.0:
            delay_m = int(st['_accumulated_delay_sec'] // 60) + 1
            st["status_text"] = "Recovering"
            st["insight"] = f"Traffic cleared — running ~{delay_m} min behind, recovering at full speed"
        else:
            st["status_text"] = "Live Tracking"
            st["insight"] = "Running on time based on current speed"

        st["lat"] = cur_lat
        st["lng"] = cur_lng
        st["speed"] = effective_speed
        st["speed_factor"] = round(traffic_factor, 3)
        st["is_traffic"] = (target_speed_factor < 1.0)
        st["heading"] = hdg

        completed, remaining = build_paths(seg_idx, seg_progress, route_pts, cur_lat, cur_lng)
        st["completed_path"] = completed
        st["remaining_path"] = remaining

        # Show next 30 points as predicting if offline
        if st["mode"] == "predicting" and seg_idx < len(route_pts) - 1:
            end = min(seg_idx + 30, len(route_pts))
            st["predicted_path"] = route_pts[seg_idx:end]
        else:
            st["predicted_path"] = []

        # ── ETA PREDICTION (LOCALIZED TRAFFIC MODEL) ────────────
        calc_speed_kmh = max(1.0, BASE_SPEED_KMH * traffic_factor)
        dist_rem_total = remaining_distance(seg_idx, seg_progress, route_pts)

        # Traffic is a local problem: it only affects the next 1.5 km
        affected_dist = min(1.5, dist_rem_total)
        unaffected_dist = dist_rem_total - affected_dist
        
        time_affected = (affected_dist / calc_speed_kmh) * 3600.0
        time_unaffected = (unaffected_dist / BASE_SPEED_KMH) * 3600.0
        total_eta_sec = time_affected + time_unaffected

        # ── ACCUMULATED DELAY — badge / insight purposes only ───
        # Counts real seconds lost vs the normal 30 km/h baseline.
        if target_speed_factor < 1.0 and not is_boarding:
            # seconds of extra travel time accrued this tick
            penalty = ((1.0 / target_speed_factor) - 1.0) * dt
            st["_accumulated_delay_sec"] += penalty

        # Slow exponential recovery once traffic clears
        if target_speed_factor >= 1.0 and not is_boarding:
            st["_accumulated_delay_sec"] = max(
                0.0, st["_accumulated_delay_sec"] - st["_accumulated_delay_sec"] * 0.015 * dt
            )

        st["eta_sec"]  = int(max(0, total_eta_sec))
        # Show badge as soon as any delay has built up (>= 10 s)
        st["delay_min"] = round(st["_accumulated_delay_sec"] / 60.0) if st["_accumulated_delay_sec"] >= 10 else 0

        # Reset on route loop
        if looped:
            st["_accumulated_delay_sec"] = 0.0
            st["_current_speed_factor"]  = 1.0

        # ── NEXT STOPS ──
        upcoming_stops = []
        next_real_stop_idx = None
        for i, r_idx in enumerate(stop_indices):
            if r_idx > seg_idx or (r_idx == seg_idx and seg_progress < 0.05):
                if next_real_stop_idx is None:
                    next_real_stop_idx = i
                
                dist_to_stop_km = remaining_distance(seg_idx, seg_progress, route_pts[:r_idx+1])
                dist_m = dist_to_stop_km * 1000.0
                
                # ETA to stop based on localized traffic model
                stop_affected = min(dist_to_stop_km, 1.5)
                stop_unaffected = dist_to_stop_km - stop_affected
                eta_to_stop_sec = (stop_affected / calc_speed_kmh) * 3600.0 + (stop_unaffected / BASE_SPEED_KMH) * 3600.0
                
                # Proximity-based status
                if is_boarding and i == next_real_stop_idx:
                    stop_status = "BOARDING"
                    eta_to_stop_sec = 0
                elif dist_m < 50:
                    stop_status = "ARRIVING"
                    eta_to_stop_sec = min(eta_to_stop_sec, 30.0)
                elif dist_m < 200:
                    stop_status = "APPROACHING"
                elif network == "offline":
                    stop_status = "PREDICTING"
                elif network in ("weak", "battery"):
                    stop_status = "DELAYED"
                else:
                    stop_status = "LIVE"
                
                # Clamp: next stop can never exceed total route ETA
                eta_to_stop_sec = min(eta_to_stop_sec, total_eta_sec)
                
                # Show seconds when under 1 minute, otherwise minutes
                raw_sec = int(max(0, eta_to_stop_sec))
                if raw_sec < 60:
                    eta_display = raw_sec  # will be interpreted as seconds in frontend
                    eta_unit = "sec"
                else:
                    eta_display = int(eta_to_stop_sec / 60.0)
                    eta_unit = "min"
                
                upcoming_stops.append({
                    "name": stop_names[i], 
                    "eta": eta_display,
                    "eta_sec": raw_sec,
                    "eta_unit": eta_unit,
                    "status": stop_status,
                    "dist_m": int(dist_m)
                })
                if len(upcoming_stops) == 3: break
        
        st["next_stops"] = upcoming_stops

        # Format Stops Data for Map
        stops_data = []
        for i, r_idx in enumerate(stop_indices):
            p = route_pts[r_idx]
            
            s_status = "LIVE"
            s_eta = None
            for ups in upcoming_stops:
                if ups["name"] == stop_names[i]:
                    s_status = ups["status"]
                    s_eta = ups["eta"]
                    
            stops_data.append({
                "name": stop_names[i],
                "lat": p[0], "lng": p[1],
                "is_next": (i == next_real_stop_idx),
                "is_boarding": (is_boarding and i == next_real_stop_idx),
                "status": s_status,
                "eta": s_eta
            })
        st["stops_data"] = stops_data

        # one-shot alerts logic
        one_shot = list(st["_pending_alerts"])
        st["_pending_alerts"] = []
        st["alerts"] = one_shot


def simulation_loop() -> None:
    while True:
        with lock:
            try:
                _simulation_tick()
            except Exception as exc:
                print(f"[sim error] {exc}")
        time.sleep(0.1)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Fetch maps for all routes
    for b_id, cfg in ROUTES_CONFIG.items():
        rt = fetch_osrm_route(cfg["sparse"])
        s_indices = [find_nearest_idx(wp, rt) for wp in cfg["sparse"]]
        ROUTES[b_id] = {"route": rt, "stop_indices": s_indices}
        print(f"[NetRide] Loaded route {b_id} ({len(rt)} pts)")

    with lock:
        init_bus_state("A1")
        init_bus_state("B2")

    threading.Thread(target=simulation_loop, daemon=True).start()
    yield


app = FastAPI(title="NetRide", lifespan=lifespan)

class NetworkRequest(BaseModel):
    mode: str
    bus: str = "A1"

@app.get("/")
def get_index():
    return FileResponse(os.path.join(os.path.dirname(__file__), "static", "index.html"))

@app.get("/api/state")
def get_state(bus: str = "A1"):
    with lock:
        return JSONResponse(_get_public_state(bus))

@app.post("/api/network")
def set_network(req: NetworkRequest):
    if req.mode not in NETWORK_PARAMS:
        return JSONResponse({"status": "error"}, status_code=400)
    with lock:
        if req.bus in buses_state:
            buses_state[req.bus]["network"] = req.mode
            if req.mode != "offline":
                buses_state[req.bus]["_last_update_t"] = 0
                
            if req.mode == "offline":
                buses_state[req.bus]["_pending_alerts"].append("No data, predicting movement")
            elif req.mode == "weak":
                buses_state[req.bus]["_pending_alerts"].append("Signal dropped, estimating position")
            elif req.mode == "strong":
                buses_state[req.bus]["_pending_alerts"].append("Synced with real GPS")
                
    return {"status": "ok"}

app.mount("/", StaticFiles(directory=os.path.join(os.path.dirname(__file__), "static"), html=True), name="static")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
