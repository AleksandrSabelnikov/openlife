import pytest
from pydantic import ValidationError

from openlife.config import Settings
from openlife.remote_asr import asr_url


def test_community_can_pin_own_asr_without_tailnet_or_license_credentials():
    url = "http://192.168.10.20:8091/v1/transcriptions"
    cfg = Settings(
        _env_file=None,
        deployment_mode="community",
        test_auth=False,
        remote_asr_url=url,
        private_provider_ips=["192.168.10.20"],
    )
    assert str(asr_url(url, cfg.private_provider_ips)) == url
    with pytest.raises(ValueError):
        asr_url(url.replace("10.20", "10.21"), cfg.private_provider_ips)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, private_provider_ips=["169.254.169.254"])


def test_cloud_has_no_test_otp_bypass_even_on_loopback():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, deployment_mode="cloud", public_url="http://127.0.0.1", test_auth=True)
