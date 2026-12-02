"""In-memory state and telemetry for the optional Chrome mouse crawler."""
from collections import deque
from threading import Lock

_lock = Lock()
_state = {"active": False, "job_id": None, "target_url": None, "started_at": None}
_events = deque(maxlen=2000)


def start(job_id: str, target_url: str):
    with _lock:
        _state.update(active=True, job_id=job_id, target_url=target_url)
        _events.clear()


def stop(job_id: str | None = None):
    with _lock:
        if job_id is None or _state.get("job_id") == job_id:
            _state["active"] = False


def state():
    with _lock:
        return dict(_state)


def add_event(event: dict):
    with _lock:
        if not _state["active"] or event.get("job_id") != _state.get("job_id"):
            return False
        _events.append(event)
        return True


def recent_events(limit: int = 100):
    with _lock:
        return list(_events)[-limit:]
