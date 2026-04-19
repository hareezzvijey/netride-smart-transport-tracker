# 🚌 NetRide — Intelligent Transit Tracking Simulation

NetRide is a high-fidelity, interactive bus tracking simulation application designed to showcase real-time prediction capabilities, hyper-realistic traffic handling, and intelligent UI behaviors. It vividly demonstrates how modern transportation navigation handles complex edge cases like GPS dead zones, weak signals, localized traffic congestion, and station boarding.

![NetRide User Interface](https://via.placeholder.com/1200x600.png?text=NetRide+Bus+Tracker)

---

## 🎯 The Problem
Standard public transit trackers rely on simple polling: *“Where was the bus 30 seconds ago?”* 
When a bus enters a tunnel, hits unexpected traffic, or loses connection, traditional apps break. They freeze, glitch backward, or show grossly inaccurate 60+ minute ETA spikes, destroying commuter trust.

## 💡 Our Solution
NetRide introduces a **Resilient Tracking Engine** that gracefully degrades when data vanishes and mathematically localizes traffic physics giving commuters trustworthy, explainable ETAs.

---

## ✨ Features (Hackathon Highlights)

### 1. 🧠 Intelligent Predictive Tracking (Dead-Reckoning)
* **Offline/Dead Zone Mode**: Automatically switches to prediction mode when GPS signal is lost. Uses last-known speed and trajectory to physically simulate bus movement along the route geometry.
* **Explainable UI**: Visually represents uncertainty. When offline, the bus marker blurs, an uncertainty radius expands, and the UI openly explains *“Predicting using past speed.”*
* **Weak Signal Smoothing**: Intelligently handles delayed/lagging GPS pings instead of aggressively snapping locations, creating a smooth experience.

### 2. 🚦 Hyper-Realistic Localized Traffic 
Traffic doesn't just statically add 30 minutes to transit time. NetRide applies a proprietary **Localized Congestion Model**. 
* **Dynamic Geofencing**: Computes delayed speeds *only* for the next 1.5km "affected segment," allowing the system to show realistic `2–4 minute` ETA shifts rather than system-wide global penalties.
* **Map Engine Parity**: Calculates ETA using rigid Google Maps-style jumping transitions to eliminate confusing frontend "spinning countdowns".
* **Smart Insights**: Gives granular context to users (`+2 min delay • localized congestion (12km/h)` instead of just saying "Late").

### 3. ⏱️ Dynamic Stop Boarding
Buses seamlessly recognize when they reach geographical markers and "lock" into a station boarding sequence, pausing ETA progressions completely and displaying a `"Boarding passengers..."` phase until clearing the stop.

### 4. 🎭 Automated Demo Mode
Built specifically for hackathon judging. Clicking **"Run Demo sequence"** acts as an autopilot, shifting the backend global state through every complex edge case (Weak Signal -> Traffic -> Offline -> Recovery) while narrating what the system is actively preventing.

---

## 🛠 Tech Stack

* **Frontend**: Vanilla Javascript + CSS3 (No bulky frontend frameworks, purely optimized for real-time DOM manipulation)
* **Map Engine**: Leaflet.js (With custom muted cartography to heavily emphasize UX data layers)
* **Backend**: Python + FastAPI 
* **Simulation Engine**: A dedicated multithreaded simulation loop running synchronously at 10 ticks/sec on a shared global route state.

---

## 🚀 How to Run (Local Setup)

This project requires zero complex database dependencies. You can run it instantly:

```bash
# 1. Clone the repository
git clone https://github.com/your-username/netride.git
cd netride

# 2. Install minimal backend requirements (FastAPI, Uvicorn, Requests)
pip install -r requirements.txt

# 3. Launch the Backend Simulation loop
uvicorn app:app --reload

# 4. Open your browser!
http://127.0.0.1:8000
```

---

## 🧪 How to Evaluate / Test (For Judges)

1. **Load the Dashboard**: Observe the clean, dashboard-like ETA UI rendering smoothly.
2. **Trigger Traffic**: Click the `Traffic` button in the simulation bar. Watch the ETA jump locally by a small margin, the UI warn the user of localized congestion, and the bus animation physically slow down on the map.
3. **Trigger Offline**: Watch the frontend `Confidence` bar naturally drain over time as the system shifts from "Live Tracking" to "Predicting Movement".
4. **Observe Smooth Recovery**: Switch back to `Live`. Observe how the UI handles being "late" and smartly informs the user it is trying to make up lost time.
