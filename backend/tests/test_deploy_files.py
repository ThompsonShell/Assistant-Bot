"""The deployment files must agree with the app and must not hold secrets."""
import os
import re
from pathlib import Path

import pytest

from app.config import Settings

ROOT = Path(__file__).resolve().parents[2]
COMPOSE = (ROOT / "docker-compose.prod.yml").read_text()
ENV_EXAMPLE = (ROOT / "deploy" / "server.env.example").read_text()
DOCKERFILE = (ROOT / "backend" / "Dockerfile").read_text()
DOCKERIGNORE = (ROOT / "backend" / ".dockerignore").read_text()
SETTING_NAMES = {name.upper() for name in Settings.model_fields}
# Read directly from the environment (not through Settings).
EXTRA_ENV = {"RUNTIME_STATE_FILE"}


def compose_environment() -> dict[str, str]:
    """KEY: value pairs of the app service's `environment:` block."""
    block = COMPOSE.split("    environment:\n", 1)[1].split("\n    volumes:", 1)[0]
    out = {}
    for line in block.splitlines():
        m = re.match(r"^\s{6}([A-Z_]+):\s*(.*?)\s*(?:#.*)?$", line)
        if m:
            out[m.group(1)] = m.group(2).strip('"')
    return out


def env_example_keys() -> dict[str, str]:
    out = {}
    for line in ENV_EXAMPLE.splitlines():
        m = re.match(r"^([A-Z_]+)=(.*)$", line)
        if m:
            out[m.group(1)] = m.group(2)
    return out


def test_every_compose_variable_is_a_real_setting():
    unknown = set(compose_environment()) - SETTING_NAMES - EXTRA_ENV
    assert not unknown, f"typo or removed setting: {unknown}"


def test_every_server_env_variable_is_a_real_setting():
    unknown = set(env_example_keys()) - SETTING_NAMES
    assert not unknown, f"typo or removed setting: {unknown}"


def test_everything_that_must_survive_lives_in_the_data_volume():
    env = compose_environment()
    for key in ("RUNTIME_STATE_FILE", "CHANNEL_STATE_FILE", "DIARY_PHOTO_DIR"):
        assert env[key].startswith("/data/"), key
    assert env["DATABASE_URL"].startswith("sqlite+pysqlite:////data/")        # four slashes = absolute path
    assert "- botdata:/data" in COMPOSE and re.search(r"^volumes:\n  botdata:", COMPOSE, re.M)


def test_nothing_is_open_to_the_internet():
    ports = re.findall(r'^\s+- "([^"]+:\d+:\d+)"', COMPOSE, re.M)
    assert ports == ["127.0.0.1:8000:8000"]                                    # only the server's own localhost
    assert "0.0.0.0" not in COMPOSE


def test_one_copy_of_the_bot_and_it_restarts():
    assert COMPOSE.count("image: assistant-bot:latest") == 1
    assert "restart: unless-stopped" in COMPOSE
    assert "replicas" not in COMPOSE


def test_no_secret_is_committed_in_the_deploy_files():
    secret_shapes = [r"ATATT\w+", r"sk-ant-[\w-]+", r"ghp_\w+", r"github_pat_\w+", r"\d{8,}:[A-Za-z0-9_-]{30,}"]
    for text in (COMPOSE, ENV_EXAMPLE, DOCKERFILE):
        for shape in secret_shapes:
            assert not re.search(shape, text), shape
    secret_keys = {"APP_SECRET_KEY", "ADMIN_PASSWORD", "TELEGRAM_BOT_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN",
                   "GITHUB_TOKEN", "JIRA_API_TOKEN"}
    values = env_example_keys()
    assert secret_keys <= set(values)
    assert all(values[k] == "" for k in secret_keys)                           # placeholders stay empty
    assert not (secret_keys & set(compose_environment()))                      # secrets come from .env only


def test_dockerfile_runs_as_a_non_root_user_that_can_write_the_data_folder():
    assert re.search(r"mkdir -p /data", DOCKERFILE) and re.search(r"chown -R appuser:appuser /app /data", DOCKERFILE)
    assert DOCKERFILE.index("chown -R appuser") < DOCKERFILE.index("USER appuser")
    assert "HEALTHCHECK" in DOCKERFILE and "/health" in DOCKERFILE


def test_claude_cli_is_installed_with_a_pinned_version():
    assert 'ARG INSTALL_CLAUDE_CLI=1' in DOCKERFILE
    assert re.search(r"ARG CLAUDE_VERSION=\d+\.\d+\.\d+\n", DOCKERFILE)         # a number, never "latest"
    assert '@anthropic-ai/claude-code@${CLAUDE_VERSION}' in DOCKERFILE


def test_the_image_never_contains_secrets_or_local_data():
    lines = {l.strip() for l in DOCKERIGNORE.splitlines()}
    for must in (".env", ".venv", "*.db", "data", "channel_state.json", "claude_runtime.json"):
        assert must in lines, must


def test_git_ignores_server_secrets_and_private_data():
    ignore = (ROOT / ".gitignore").read_text().splitlines()
    for must in (".env", "data/", "*.db", "channel_state.json"):
        assert must in ignore, must


@pytest.mark.parametrize("script", ["setup-ubuntu.sh", "backup.sh"])
def test_scripts_are_safe_and_runnable(script):
    path = ROOT / "deploy" / script
    text = path.read_text()
    assert text.startswith("#!/usr/bin/env bash") and "set -euo pipefail" in text
    assert os.access(path, os.X_OK)


def test_backups_are_private_and_rotated():
    text = (ROOT / "deploy" / "backup.sh").read_text()
    assert "umask 077" in text
    assert "lifeos.snapshot.db" in text and ".backup(" in text.replace("src.backup(dst)", ".backup(")   # consistent SQLite copy
    assert "tail -n +" in text and 'KEEP="${KEEP:-7}"' in text


def test_the_setup_script_refuses_root_and_never_opens_ports():
    text = (ROOT / "deploy" / "setup-ubuntu.sh").read_text()
    assert '"$(id -u)" = "0"' in text
    assert "ufw" not in text and "iptables" not in text                         # no firewall changes that could lock you out


def test_the_guide_only_mentions_files_that_exist():
    guide = (ROOT / "docs" / "DEPLOY.md").read_text()
    for path in set(re.findall(r"\./(deploy/[\w.-]+)", guide)) | {"docker-compose.prod.yml", "deploy/server.env.example"}:
        assert (ROOT / path).exists(), path
    assert "docker-compose.prod.yml" in guide
    # Every command that names the compose file uses the production one, never the development one.
    assert not re.search(r"docker compose (?!-f docker-compose\.prod\.yml)(up|down|ps|logs|exec|stop|run|restart)", guide)
    # What the guide tells you to look for in the logs is really logged.
    main_py = (ROOT / "backend" / "app" / "main.py").read_text()
    for phrase in ("telegram bot thread started", "scheduler started"):
        assert phrase in guide and phrase in main_py
