from pathlib import Path
import os
from urllib.parse import urlsplit
from dotenv import load_dotenv
# ==========================
# Project
# ==========================

BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(BASE_DIR / ".env")

# ==========================
# Relational Database
# ==========================

DATABASE_URL = os.getenv("DATABASE_URL")

if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is not configured")
# ==========================
# Storage
# ==========================

STORAGE_DIR = BASE_DIR / "storage"

UPLOAD_DIR = Path(
    os.getenv(
        "CLOUDMENTOR_UPLOAD_DIR",
        STORAGE_DIR / "uploads",
    )
)

PROCESSED_DIR = STORAGE_DIR / "processed"

TEMP_DIR = STORAGE_DIR / "temp"

# ==========================
# Vector Database
# ==========================

CHROMA_DIR = Path(
    os.getenv(
        "CHROMA_DIR",
        BASE_DIR / "chroma_db",
    )
)

COLLECTION_NAME = "cloudmentor"

# ==========================
# Embedding
# ==========================

EMBEDDING_MODEL = "BAAI/bge-m3"

# ==========================
# Retrieval
# ==========================

TOP_K = 3

# The vector collection is pinned to cosine space, so Chroma returns
# cosine distance (0 = identical, 2 = opposite). Chunks below the
# configured similarity floor are discarded before Gemini is called.
MIN_COSINE_SIMILARITY = float(
    os.getenv("MIN_COSINE_SIMILARITY", "0.50")
)

# Maximum cosine distance accepted by the retriever. Kept as a named
# constant because evaluation scripts and older callers use it.
SIMILARITY_THRESHOLD = 1.0 - MIN_COSINE_SIMILARITY

VECTOR_SPACE = "cosine"

# ==========================
# Authentication
# ==========================

JWT_SECRET = os.getenv("JWT_SECRET", "")

JWT_ALGORITHM = "HS256"

ACCESS_TOKEN_EXPIRE_MINUTES = int(
    os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "30")
)

AUTH_COOKIE_NAME = os.getenv(
    "AUTH_COOKIE_NAME",
    "cloudmentor_access_token",
)

AUTH_COOKIE_SECURE = (
    os.getenv("AUTH_COOKIE_SECURE", "false").strip().lower()
    == "true"
)

AUTH_COOKIE_SAMESITE = os.getenv(
    "AUTH_COOKIE_SAMESITE",
    "lax",
).strip().lower()
if AUTH_COOKIE_SAMESITE not in {"lax", "strict", "none"}:
    raise ValueError("AUTH_COOKIE_SAMESITE must be lax, strict or none")
if AUTH_COOKIE_SAMESITE == "none" and not AUTH_COOKIE_SECURE:
    raise ValueError("AUTH_COOKIE_SAMESITE=none requires AUTH_COOKIE_SECURE=true")

# ==========================
# Observability
# ==========================

LOG_FORMAT = os.getenv("LOG_FORMAT", "json").strip().lower()

# ==========================
# Public demo controls
# ==========================

DEMO_MODE = (
    os.getenv("DEMO_MODE", "false").strip().lower()
    == "true"
)

CORS_ALLOWED_ORIGINS = tuple(
    origin.strip()
    for origin in os.getenv(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost:5173",
    ).split(",")
    if origin.strip()
)

if DEMO_MODE:
    if len(JWT_SECRET.encode("utf-8")) < 32:
        raise ValueError("JWT_SECRET must contain at least 32 bytes in demo mode")
    if not AUTH_COOKIE_SECURE:
        raise ValueError("AUTH_COOKIE_SECURE must be true in demo mode")
    if not CORS_ALLOWED_ORIGINS:
        raise ValueError("CORS_ALLOWED_ORIGINS must contain an HTTPS origin in demo mode")
    for origin in CORS_ALLOWED_ORIGINS:
        parsed = urlsplit(origin)
        if (
            parsed.scheme != "https"
            or not parsed.hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.path
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("CORS_ALLOWED_ORIGINS must list exact HTTPS origins in demo mode")

CHAT_RATE_LIMIT_PER_MINUTE = int(
    os.getenv("CHAT_RATE_LIMIT_PER_MINUTE", "12")
)

AUTH_RATE_LIMIT_PER_MINUTE = int(
    os.getenv("AUTH_RATE_LIMIT_PER_MINUTE", "10")
)

APP_TIMEZONE = os.getenv("APP_TIMEZONE", "Asia/Ho_Chi_Minh")

DEMO_SEED_TOKEN = os.getenv("DEMO_SEED_TOKEN", "")
DEMO_SEED_DIR = Path(os.getenv("DEMO_SEED_DIR", BASE_DIR / "demo-sources"))

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
TEMP_DIR.mkdir(parents=True, exist_ok=True)
CHROMA_DIR.mkdir(parents=True, exist_ok=True)
