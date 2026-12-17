from functools import lru_cache
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .config import settings


@lru_cache
def s3():
    cfg = settings()
    if cfg.desktop_dir:
        from .local_storage import LocalObjects

        return LocalObjects(cfg.desktop_dir)
    return boto3.client(
        "s3",
        endpoint_url=cfg.s3_endpoint,
        aws_access_key_id=cfg.s3_access_key.get_secret_value(),
        aws_secret_access_key=cfg.s3_secret_key.get_secret_value(),
        region_name="us-east-1",
        config=Config(
            s3={"addressing_style": "path"},
            connect_timeout=5,
            read_timeout=30,
            retries={"total_max_attempts": 2},
        ),
    )


def ensure_bucket():
    bucket = settings().s3_bucket
    try:
        s3().head_bucket(Bucket=bucket)
    except ClientError as exc:
        if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
            raise
        s3().create_bucket(Bucket=bucket)


def upload(key: str, source: Path, content_type: str = "application/octet-stream"):
    with source.open("rb") as file:
        s3().put_object(Bucket=settings().s3_bucket, Key=key, Body=file, ContentType=content_type)


def download(key: str, target: Path):
    s3().download_file(settings().s3_bucket, key, str(target))


def delete(key: str):
    s3().delete_object(Bucket=settings().s3_bucket, Key=key)


if __name__ == "__main__":
    ensure_bucket()
