from collections import defaultdict, deque
from threading import Lock
from time import monotonic

from fastapi import HTTPException, Request, status

from app.core import config


class SlidingWindowRateLimiter:
    def __init__(
        self,
        limit: int,
        window_seconds: int = 60,
        max_keys: int = 10_000,
        cleanup_interval_seconds: int = 60,
    ):
        self.limit = limit
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self.cleanup_interval_seconds = cleanup_interval_seconds
        self._requests: dict[str, deque[float]] = defaultdict(deque)
        self._last_cleanup = monotonic()
        self._lock = Lock()

    def _prune_expired(
        self,
        now: float,
        cutoff: float,
        incoming_key: str,
    ) -> None:
        expired_keys = [
            existing_key
            for existing_key, timestamps in self._requests.items()
            if not timestamps or timestamps[-1] <= cutoff
        ]
        for existing_key in expired_keys:
            del self._requests[existing_key]

        # Bound memory if many unique keys arrive within a single window.
        target_len = (
            self.max_keys - 1
            if incoming_key not in self._requests
            else self.max_keys
        )
        while len(self._requests) > max(target_len, 0):
            oldest_key = next(iter(self._requests))
            del self._requests[oldest_key]

        self._last_cleanup = now

    def allow(self, key: str) -> bool:
        if self.limit <= 0:
            return True

        now = monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            if (
                now - self._last_cleanup >= self.cleanup_interval_seconds
                or (
                    key not in self._requests
                    and len(self._requests) >= self.max_keys
                )
            ):
                self._prune_expired(now, cutoff, key)

            timestamps = self._requests[key]

            while timestamps and timestamps[0] <= cutoff:
                timestamps.popleft()

            if len(timestamps) >= self.limit:
                return False

            timestamps.append(now)
            return True


chat_rate_limiter = SlidingWindowRateLimiter(
    limit=config.CHAT_RATE_LIMIT_PER_MINUTE,
)

auth_rate_limiter = SlidingWindowRateLimiter(
    limit=config.AUTH_RATE_LIMIT_PER_MINUTE,
)


def get_client_ip(request: Request) -> str:
    """Uvicorn resolves trusted proxy hops before the request reaches FastAPI."""
    if request.client is not None:
        return request.client.host

    return "unknown"


def enforce_chat_rate_limit(request: Request) -> None:
    if chat_rate_limiter.allow(get_client_ip(request)):
        return

    raise HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail="Chat rate limit exceeded. Please try again in a minute.",
        headers={"Retry-After": "60"},
    )


def enforce_auth_rate_limit(request: Request) -> None:
    if auth_rate_limiter.allow(get_client_ip(request)):
        return

    raise HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail="Too many login attempts. Please try again in a minute.",
        headers={"Retry-After": "60"},
    )
