# main.py — compatibility shim
# The full application is in app.py.
# This file lets "uvicorn main:app" work identically to "uvicorn app:app"
from app import app  # re-export the FastAPI instance
