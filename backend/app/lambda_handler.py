"""AWS Lambda entry point: Lambda function URL -> FastAPI, plus the Cognito email trigger
and Amazon SES delivery events (through SNS)."""

from mangum import Mangum

from .main import app

_http = Mangum(app, lifespan="off")


def handler(event, context):
    if isinstance(event, dict) and str(event.get("triggerSource", "")).startswith("CustomMessage_"):
        from .cognito import custom_message

        return custom_message(event)
    if isinstance(event, dict) and (event.get("Records") or [{}])[0].get("EventSource") == "aws:sns":
        from .billing.mailer import handle_events

        return handle_events(event["Records"])
    return _http(event, context)
