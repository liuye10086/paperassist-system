import pytest

from app.auth import config


@pytest.mark.parametrize('environment, idle', [
    ('development', 86400), ('production', 86400), ('test', 86400),
])
def test_login_expiry_defaults_and_overrides(monkeypatch, environment, idle):
    values = {'PAPERASSIST_ENV': environment, 'PAPERASSIST_AUTH_TRUSTED_ORIGINS': 'https://example.test'}
    monkeypatch.setattr(config, 'local_config', lambda: values)
    assert config.settings().idle_seconds == idle
    assert config.settings().absolute_seconds == 30 * 86400
    values.update(PAPERASSIST_AUTH_IDLE_SECONDS='600', PAPERASSIST_AUTH_ABSOLUTE_SECONDS='3600')
    assert config.settings().idle_seconds == 600
    assert config.settings().absolute_seconds == 3600
