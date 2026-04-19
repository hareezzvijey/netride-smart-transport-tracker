"""
utils.py — Pure math helpers. No Flask/FastAPI imports.
Provides: haversine, bearing, project_point, remaining_distance
"""
import math


def haversine(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance in km between two GPS points."""
    R = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi   = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def bearing(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return compass bearing in degrees from point 1 → point 2 (0 = north, clockwise)."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlambda = math.radians(lon2 - lon1)
    x = math.sin(dlambda) * math.cos(phi2)
    y = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlambda)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


def project_point(lat: float, lng: float, heading_deg: float, dist_km: float):
    """
    Spherical projection: given an origin (lat, lng), heading, and distance,
    return (new_lat, new_lng). Used for dead-reckoning when no waypoints are available.
    """
    R = 6371.0
    d = dist_km / R
    hdg = math.radians(heading_deg)
    lat1 = math.radians(lat)
    lon1 = math.radians(lng)
    lat2 = math.asin(
        math.sin(lat1) * math.cos(d) +
        math.cos(lat1) * math.sin(d) * math.cos(hdg)
    )
    lon2 = lon1 + math.atan2(
        math.sin(hdg) * math.sin(d) * math.cos(lat1),
        math.cos(d) - math.sin(lat1) * math.sin(lat2)
    )
    return math.degrees(lat2), math.degrees(lon2)


def remaining_distance(seg_idx: int, seg_progress: float, route: list) -> float:
    """
    Return total remaining route distance in km from the current bus position
    (defined by segment index + fractional progress within that segment).
    """
    if seg_idx >= len(route) - 1:
        return 0.0

    # Distance left inside the current segment
    seg_len = haversine(
        route[seg_idx][0], route[seg_idx][1],
        route[seg_idx + 1][0], route[seg_idx + 1][1]
    )
    total = seg_len * (1.0 - seg_progress)

    # Sum remaining full segments
    for i in range(seg_idx + 1, len(route) - 1):
        total += haversine(
            route[i][0], route[i][1],
            route[i + 1][0], route[i + 1][1]
        )
    return total
