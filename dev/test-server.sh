#!/bin/bash
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
export PAPERLESS_PORT=8011 PAPERLESS_BIND=127.0.0.1
URL=http://localhost:$PAPERLESS_PORT

project=waraq-test
files=(--file "$HERE/compose.yaml")
if [[ ${PAPERLESS_TEST_OIDC:-0} == 1 ]]; then
  project=waraq-oidc-test
  files+=(--file "$HERE/compose.oidc.yaml")
fi

compose() {
  docker compose --env-file /dev/null --project-name "$project" "${files[@]}" "$@"
}

if [[ ${1:-} == oidc-* && ${PAPERLESS_TEST_OIDC:-0} != 1 ]]; then
  echo "enable the OIDC fixture with PAPERLESS_TEST_OIDC=1" >&2
  exit 2
fi

case ${1:-} in
  up)
    compose up --detach
    echo "waiting for $URL"
    for _ in $(seq 1 120); do
      if curl -sf -u admin:waraq-dev-password "$URL/api/" > /dev/null; then
        echo "ready"
        exit 0
      fi
      sleep 2
    done
    echo "the test server did not answer within 4 minutes" >&2
    exit 1
    ;;
  down)
    compose down --volumes
    ;;
  oidc-add-app)
    compose exec -T paperless python3 manage.py shell --no-startup -c '
from importlib.metadata import version
from json import load
from urllib.request import urlopen

from allauth.socialaccount.models import SocialApp
from django.conf import settings
from django.db import transaction

assert version("django-allauth") == "65.20.1"
assert settings.SETTINGS_MODULE == "paperless.settings"
assert settings.HEADLESS_TOKEN_STRATEGY == "paperless.adapter.DrfTokenStrategy"
assert not settings.SOCIALACCOUNT_AUTO_SIGNUP
assert not settings.SOCIALACCOUNT_ALLOW_SIGNUPS

native_discovery = "http://dex:5556/dex/.well-known/openid-configuration"
issuer_mismatch_discovery = "http://dex-issuer-mismatch:5556/.well-known/openid-configuration"
with urlopen(native_discovery, timeout=5) as response:
    native_metadata = load(response)
with urlopen(issuer_mismatch_discovery, timeout=5) as response:
    issuer_mismatch_metadata = load(response)
assert native_metadata["jwks_uri"] == issuer_mismatch_metadata["jwks_uri"]
assert native_metadata["issuer"] != issuer_mismatch_metadata["issuer"]

with transaction.atomic():
    for provider_id, name, server_url in (
        ("dex-native", "Dex native test provider", native_discovery),
        ("dex-issuer-mismatch", "Dex issuer mismatch", issuer_mismatch_discovery),
    ):
        SocialApp.objects.create(
            provider="openid_connect", provider_id=provider_id, name=name,
            client_id="waraq-native-fixture", secret="", settings={"server_url": server_url, "hidden": True},
        )
'
    ;;
  oidc-remove-app)
    compose exec -T paperless python3 manage.py shell --no-startup -c '
from allauth.socialaccount.models import SocialApp

SocialApp.objects.filter(
    provider="openid_connect", provider_id__in=("dex-native", "dex-issuer-mismatch"),
    client_id="waraq-native-fixture",
).delete()
'
    ;;
  oidc-link-fixture)
    compose exec -T -e WARAQ_FIXTURE_PROVIDER="$2" -e WARAQ_FIXTURE_SUBJECT="$3" \
      -e WARAQ_FIXTURE_USER="$4" paperless python3 manage.py shell --no-startup -c '
from os import environ

from allauth.socialaccount.models import SocialAccount
from django.contrib.auth.models import User

provider = environ["WARAQ_FIXTURE_PROVIDER"]
assert provider in {"dex", "dex-native"}
user = User.objects.get(pk=environ["WARAQ_FIXTURE_USER"], username="waraq-oidc")
account, _ = SocialAccount.objects.get_or_create(
    provider=provider, uid=environ["WARAQ_FIXTURE_SUBJECT"], defaults={"user": user},
)
assert account.user_id == user.pk
'
    ;;
  oidc-remove-token)
    compose exec -T -e WARAQ_FIXTURE_USER="$2" paperless python3 manage.py shell --no-startup -c '
from os import environ

from rest_framework.authtoken.models import Token

deleted, _ = Token.objects.filter(
    user_id=environ["WARAQ_FIXTURE_USER"], user__username="waraq-oidc",
).delete()
assert deleted == 1
'
    ;;
  oidc-paperless-process)
    container=$(compose ps -q paperless)
    docker inspect --format '{{.Id}} {{.State.StartedAt}}' "$container"
    ;;
  oidc-endpoint)
    # Reach Dex through the local Docker network without publishing a port.
    dex=$(compose ps -q dex)
    address=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$dex")
    printf 'http://%s:5556\n' "$address"
    ;;
  *)
    echo "usage: $0 up|down|oidc-endpoint|oidc-paperless-process|oidc-add-app|oidc-remove-app|oidc-link-fixture|oidc-remove-token" >&2
    exit 2
    ;;
esac
