#!/usr/bin/env bash
set -euo pipefail
test "$(psql -X -Atc 'select current_database()')" = outbox_auth_fixture
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create schema if not exists auth;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
alter role postgres in database outbox_auth_fixture set search_path to auth,public;
SQL
docker run -d --name outbox-auth-fixture --network host \
  -e GOTRUE_API_HOST=127.0.0.1 -e GOTRUE_API_PORT=19999 \
  -e API_EXTERNAL_URL=http://127.0.0.1:19999 \
  -e GOTRUE_SITE_URL=http://127.0.0.1:19999 \
  -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_NAMESPACE=auth \
  -e GOTRUE_DB_DATABASE_URL=postgres://postgres:fixture_only@127.0.0.1:5432/outbox_auth_fixture \
  -e GOTRUE_JWT_SECRET="$FIXTURE_JWT_SECRET" -e GOTRUE_JWT_EXP=3600 \
  -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_JWT_ISSUER=http://127.0.0.1:19999 \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e GOTRUE_DISABLE_SIGNUP=false -e GOTRUE_MFA_TOTP_ENROLL_ENABLED=true -e GOTRUE_MFA_TOTP_VERIFY_ENABLED=true \
  supabase/gotrue:v2.199.0
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:19999/health >/dev/null; then
    found=$(psql -X -At -v ON_ERROR_STOP=1 <<'SQL'
select to_regclass('auth.identities') is not null
  and to_regclass('identities') is not null
  and to_regclass('auth.sessions') is not null;
SQL
)
    test "$found" = t
    echo "AUTH staging schema ready"
    exit 0
  fi
  sleep 2
done
exit 1
