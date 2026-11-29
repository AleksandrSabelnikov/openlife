import json
import logging

logger = logging.getLogger("openlife")
logger.setLevel(logging.INFO)
logger.addHandler(logging.StreamHandler())
logger.propagate = False


def log(event: str, **fields):
    logger.info(json.dumps({"event": event, **fields}, separators=(",", ":")))
