"""AWS Lambda entry point: Lambda function URL -> FastAPI, plus the Cognito email trigger."""

from mangum import Mangum

from .main import app

_http = Mangum(app, lifespan="off")


def handler(event, context):
    if isinstance(event, dict) and str(event.get("triggerSource", "")).startswith("CustomMessage_"):
        from .cognito import custom_message

        return custom_message(event)
    return _http(event, context)
