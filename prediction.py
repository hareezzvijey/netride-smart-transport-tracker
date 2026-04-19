"""
prediction.py — Simulation algorithms: dead-reckoning, ETA, confidence decay,
route advance, position interpolation. No FastAPI imports.
"""
import math
from utils import haversine, bearing, remaining_distance


def advance_along_route(seg_idx: int, seg_progress: float, route: list, dist_km: float):
    """
    Advance the bus along the route waypoints by dist_km.
    When it reaches the terminal stop (route[-1]) it loops back to Stop 0.

    Returns: (new_seg_idx, new_seg_progress, looped: bool)
    """
    looped = False
    while dist_km > 0 and seg_idx < len(route) - 1:
        seg_len = haversine(
            route[seg_idx][0], route[seg_idx][1],
            route[seg_idx + 1][0], route[seg_idx + 1][1]
        )
        remaining_in_seg = seg_len * (1.0 - seg_progress)

        if seg_len == 0:
            # Degenerate segment — skip it
            seg_idx += 1
            seg_progress = 0.0
            continue

        if dist_km < remaining_in_seg:
            seg_progress += dist_km / seg_len
            dist_km = 0
        else:
            dist_km -= remaining_in_seg
            seg_idx += 1
            seg_progress = 0.0
            if seg_idx >= len(route) - 1:
                # Loop back to start
                seg_idx = 0
                seg_progress = 0.0
                looped = True

    return seg_idx, min(seg_progress, 1.0), looped


def get_current_position(seg_idx: int, seg_progress: float, route: list):
    """
    Linearly interpolate GPS position from segment index + fractional progress.
    Returns (lat, lng).
    """
    if seg_idx >= len(route) - 1:
        return route[-1][0], route[-1][1]
    p1 = route[seg_idx]
    p2 = route[seg_idx + 1]
    lat = p1[0] + (p2[0] - p1[0]) * seg_progress
    lng = p1[1] + (p2[1] - p1[1]) * seg_progress
    return lat, lng


def get_heading(seg_idx: int, route: list) -> float:
    """Return compass heading (degrees) for the current route segment."""
    idx = min(seg_idx, len(route) - 2)
    return bearing(
        route[idx][0], route[idx][1],
        route[idx + 1][0], route[idx + 1][1]
    )


def apply_confidence_decay(confidence: float, network_mode: str, dt_sec: float) -> float:
    """
    Decay confidence based on network mode.
      Offline  → -5.0 %/s
      Battery  → -10.0 %/s
      Others   → no decay (real sync resets to 100.0 externally)
    """
    if network_mode == "offline":
        return max(0.0, confidence - 5.0 * dt_sec)
    elif network_mode == "battery":
        return max(0.0, confidence - 10.0 * dt_sec)
    return confidence  # strong / weak / traffic: no decay between syncs


def compute_eta(seg_idx: int, seg_progress: float, route: list,
                speed_kmh: float, traffic_factor: float, confidence: float) -> str:
    """
    ETA formula:
      eta_minutes = (dist_remaining_km / (speed_kmh × traffic_factor)) × 60
    If confidence < 40 %, append uncertainty suffix.
    """
    dist_km = remaining_distance(seg_idx, seg_progress, route)
    effective_speed = speed_kmh * traffic_factor
    if effective_speed <= 0:
        return "N/A"
    eta_min = (dist_km / effective_speed) * 60.0
    if confidence < 40.0:
        return f"{eta_min:.1f} min ± 2 min"
    return f"{eta_min:.1f} min"


def build_paths(seg_idx: int, seg_progress: float, route: list, cur_lat: float, cur_lng: float):
    """
    Build completed (driven) and remaining (upcoming) path arrays for the frontend.
      completed_path → gray solid polyline (history)
      remaining_path → blue dashed polyline (future)
    Both arrays are lists of [lat, lng] pairs.
    """
    # Completed: all waypoints up to and including current position
    completed = [list(route[i]) for i in range(seg_idx + 1)]
    completed.append([cur_lat, cur_lng])

    # Remaining: current position + all future waypoints
    remaining = [[cur_lat, cur_lng]]
    for i in range(seg_idx + 1, len(route)):
        remaining.append(list(route[i]))

    return completed, remaining
