"""
backend/handler.py — AWS Lambda Adapter for FastAPI via Mangum
Enables serverless execution of Move Better Clinic API on AWS Lambda & API Gateway.
"""

from mangum import Mangum
from backend.main import app

# Handler called by AWS Lambda
handler = Mangum(app, lifespan="off")
