# 🚌 Network-Aware Bus Tracking with Real-Time & Predictive Simulation

NetRide is a high-fidelity, interactive bus tracking simulation application designed to showcase real-time prediction capabilities, realistic traffic handling, and intelligent UI behaviors. It vividly demonstrates how modern transportation navigation handles complex edge cases like GPS dead zones, weak signals, localized traffic congestion, and station boarding.

![NetRide Live Tracker Demo](./screenshot.jpeg)

---

## 🎯 The Problem
Standard public transit trackers rely on simple polling: *“Where was the bus 30 seconds ago?”* 
When a bus enters a tunnel, hits unexpected traffic, or loses connection, traditional apps break. They freeze, glitch backward, or show grossly inaccurate 60+ minute ETA spikes, destroying commuter trust.

## 💡 Our Solution
NetRide introduces a **Resilient Tracking Engine** that gracefully degrades when data vanishes and mathematically localizes traffic physics giving commuters trustworthy, explainable ETAs.

---

## 🚀 What Makes NetRide Different?

Unlike traditional trackers, NetRide focuses on **explainability and resilience**:

- Shows *why* ETA changes (not just numbers)
- Simulates real-world uncertainty (weak GPS, offline zones)
- Applies localized traffic impact instead of global delays
- Maintains smooth, believable movement at all times

This makes the system feel closer to real-world navigation tools.

---

## ✨ Features (Hackathon Highlights)

### 1. 🧠 Intelligent Predictive Tracking (Dead-Reckoning)
* **Offline/Dead Zone Mode**: Automatically switches to prediction mode when GPS signal is lost. Uses last-known speed and trajectory to physically simulate bus movement along the route geometry.
* **Store-and-Forward Buffering**: *(Track B Requirement)* Stores position updates during signal loss and syncs them once the network is restored, displaying exactly how many missing packets were recovered in a dynamic UI toast.
* **Weak Signal Smoothing**: Intelligently handles delayed/lagging GPS pings instead of aggressively snapping locations, creating a smooth experience.

### 2. 🚦 Realistic Traffic Simulation
Traffic doesn't just statically add 30 minutes to transit time. NetRide applies a **localized congestion model based on segment-wise speed adjustment**. 
* **Dynamic Geofencing**: Computes delayed speeds *only* for the next 1.5km "affected segment," allowing the system to show realistic `2–4 minute` ETA shifts rather than system-wide global penalties.
* **Smart Insights**: Gives granular context to users (`+2 min delay • localized congestion (12km/h)` instead of just saying "Late").

### 3. 🤖 Machine Learning Integration (Non-Linear ETA)
* **Random Forest Regressor**: Standard linear regression is mathematically unsuited for predicting `ETA = dist/speed` physics. The system uses a `RandomForestRegressor` (`ml_model.py`) for non-linear ETA estimation, dynamically handling real-world traffic delays and stochastic anomalies without distorting bounds.

### 4. 🗺️ Map-Engine Road Snapping
* Connects dynamically to the open-source **OSRM router** to physically snap sparse GPS coordinates into highly dense, curving streets so the bus marker natively follows exact road geometries just like Google Maps.

### 5. ⏱️ Dynamic Stop Boarding
* Buses seamlessly recognize when they reach geographical markers and "lock" into a station boarding sequence, pausing ETA progressions completely and displaying a `"Boarding passengers..."` phase until clearing the stop.

### 6. 🎭 Automated Demo Mode
* Built specifically for hackathon judging. Clicking **"Run Demo sequence"** acts as an autopilot, shifting the backend global state through every complex edge case (Weak Signal -> Traffic -> Offline -> Recovery) while cleanly ensuring UI popups never overlap.

---

## 🌍 Real-World Application

NetRide can be used in:

- College campus transport systems
- Smart city bus tracking
- Low-network rural transit tracking
- Fleet monitoring systems

It ensures reliable tracking even under poor network conditions.

---

## 🛠 Tech Stack

* **Frontend**: Vanilla Javascript + CSS3 (No bulky frameworks, completely responsive notification logic to prevent DOM stacking)
* **Map Engine**: Leaflet.js + OSRM (With custom muted cartography to heavily emphasize UX data layers and road-snapping)
* **Backend**: Python + FastAPI 
* **Simulation Engine**: Real-time background simulation thread updating movement and ETA at exactly 10 ticks/sec on a shared global route state.
* **ML Integration**: Scikit-Learn (Random Forest) for non-linear scale prediction processing.

---

## 🚀 How to Run (Local Setup)

This project requires zero complex database dependencies. You can run it instantly:

```bash
# 1. Clone the repository
git clone https://github.com/hareezzvijey/netride-smart-transport-tracker.git
cd netride-smart-transport-tracker

# 2. Install minimal backend requirements (FastAPI, Uvicorn, scikit-learn)
pip install -r requirements.txt

# 3. Launch the Backend Simulation loop
uvicorn app:app --reload

# 4. Open your browser!
http://127.0.0.1:8000
```

---

## 🎬 Demo Flow (Recommended for Judging)

1. Start in **Live Mode**
2. Switch to **Weak Signal** → observe smoothing
3. Trigger **Traffic** → ETA increases slightly
4. Switch to **Offline** → prediction takes over
5. Return to **Live** → system resyncs smoothly and visibly restores buffered packets!

This demonstrates system resilience under real-world conditions.
