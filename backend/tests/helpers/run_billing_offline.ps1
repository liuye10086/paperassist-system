#Requires -Version 7.4
# From backend, run .\tests\helpers\run_billing_offline.ps1 tests/integration/test_billing_usage.py
# No external network, published port, .env, real database, host data directory or container reuse.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (-not $args.Count) { throw 'Specify test files or directories for pytest.' }
$context = docker context show
$endpoint = docker context inspect $context --format '{{.Endpoints.docker.Host}}'
if ($env:DOCKER_HOST -or -not $endpoint.StartsWith('npipe:')) { throw 'A local Docker Desktop engine is required.' }
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$workerImage = 'paperassist-edge-numerical:1214'
$inputs = @('backend/app', 'backend/tests', 'backend/scripts', 'backend/alembic', 'backend/pytest.ini',
    'backend/alembic.ini', 'backend/requirements.txt', 'SKILLS', 'README.md',
    'backend/analysis-recommendation-policy.example.json', 'backend/explanation-policy.example.json',
    'backend/plot-policy.example.json', 'backend/reader-report-policy.example.json',
    'backend/requirements-bio.lock.txt', 'backend/requirements-bio-insights.lock.txt',
    'script/dev/worker_stack.py', 'script/release/backup_research.py',
    'frontend/src/shared/i18n/errorMessages.ts')
# Optional read-only mounts for the existing PDF and figure regression suites.
# Restrict mounts to the files and SHA-256 values in the renderer manifest.
$fontMounts = @()
if ($env:PAPERASSIST_PDF_FONTS_DIR) {
    $fonts = (Resolve-Path -LiteralPath $env:PAPERASSIST_PDF_FONTS_DIR).Path
    $manifest = Get-Content -LiteralPath (Join-Path $repo 'backend/app/adapters/pdf_renderer_lock.json') -Raw | ConvertFrom-Json
    foreach ($font in $manifest.fonts.psobject.Properties) {
        $file = Join-Path $fonts $font.Name
        if ($font.Name -notmatch '^[a-zA-Z0-9_-]+\.(?:ttf|ttc|otf)$' -or (Get-FileHash -LiteralPath $file).Hash -ne $font.Value) {
            throw "Missing or mismatched renderer font $($font.Name)."
        }
        $fontMounts += @('--mount', "type=bind,source=$file,target=/usr/local/share/fonts/paperassist/$($font.Name),readonly")
    }
}
$prefix = 'pa-usage-local-' + [Guid]::NewGuid().ToString('N')
$worker = $prefix + '-worker'
$renderer = $prefix + '-renderer'
$rendererEnvironment = @()
$realLayout = $env:PAPERASSIST_SCHOOL_LAYOUT_TEST_REAL -eq '1'
if ($realLayout -and (-not $fontMounts.Count -or -not $env:PAPERASSIST_TEST_PDF_RENDERER_IMAGE)) {
    throw 'Real layout requires PAPERASSIST_PDF_FONTS_DIR and PAPERASSIST_TEST_PDF_RENDERER_IMAGE.'
}
$pg = docker run --pull never --rm --name $prefix --network none --detach `
    --tmpfs /var/lib/postgresql:rw,size=1536m --shm-size=128m --volume /pa-check `
    -e POSTGRES_DB=paperassist_system_test -e POSTGRES_HOST_AUTH_METHOD=trust `
    postgres:18 -c max_locks_per_transaction=256 -c max_wal_size=128MB -c fsync=off -c synchronous_commit=off
if ($pg -notmatch '^[a-f0-9]{64}$') { throw 'Temporary PostgreSQL did not start.' }
try {
    # The image supplies psql and pg_dump for test schema copies. Keep its native
    # loader and libraries separate from the worker, which runs another glibc.
    $clients = @'
mkdir -p /pa-check/lib /pa-check/bin /pa-check/source
for tool in psql pg_dump; do
    binary=/usr/lib/postgresql/18/bin/$tool
    cp "$binary" /pa-check/lib/
    ldd "$binary" | awk '$2=="=>" {print $3} $1 ~ /^\// {print $1}' | xargs -r cp -Lf -t /pa-check/lib
    printf '%s\n' '#!/bin/sh' "exec /pa-check/lib/ld-linux-x86-64.so.2 --library-path /pa-check/lib /pa-check/lib/$tool \"\$@\"" > /pa-check/bin/$tool
    chmod +x /pa-check/bin/$tool
    /pa-check/bin/$tool --version
done
for i in $(seq 1 60); do
    if pg_isready -q -h 127.0.0.1 -U postgres -d paperassist_system_test; then exit 0; fi
    sleep 0.25
done
exit 1
'@
    docker exec $pg sh -eu -c ($clients.Replace("`r", ''))
    $schemaRoles = @'
CREATE USER test_app;
CREATE USER test_migration;
REVOKE CREATE, TEMPORARY ON DATABASE paperassist_system_test FROM PUBLIC;
GRANT CREATE, TEMPORARY ON DATABASE paperassist_system_test TO test_migration;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
'@
    docker exec $pg psql -X -q -d paperassist_system_test -U postgres -v ON_ERROR_STOP=1 -c $schemaRoles
    $mounts = docker container inspect $pg --format '{{json .Mounts}}' | ConvertFrom-Json
    $share = ($mounts | Where-Object Destination -eq '/pa-check').Name
    if ($share -notmatch '^[a-f0-9]{64}$') { throw 'Temporary source volume unavailable.' }
    # Snapshot only the source allowlist, without importing Windows bytecode.
    tar.exe -C $repo --exclude '__pycache__' --exclude '.env*' --exclude '.pytest_cache' `
        --exclude '*.pem' --exclude '*.pfx' --exclude '*.key' -cf - @inputs |
        docker exec -i $pg tar -C /pa-check/source -xf -
    docker exec $pg mkdir -p /pa-check/source/script/.runtime
    if ($realLayout) {
        # Both services share only the private loopback of this run. No published HTTP port.
        docker run --pull never --rm --detach --name $renderer --network "container:$pg" `
            --init --read-only --security-opt no-new-privileges:true --cap-drop ALL `
            --memory 2g --pids-limit 128 --tmpfs /tmp:rw,size=512m,mode=1777 `
            @fontMounts $env:PAPERASSIST_TEST_PDF_RENDERER_IMAGE | Out-Null
        $ready = @'
import time, urllib.request
for attempt in range(60):
    try:
        with urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=2) as r:
            if r.status == 200:
                break
    except OSError:
        time.sleep(.5)
else:
    raise SystemExit('Layout renderer is not ready.')
'@
        docker exec $renderer python -c $ready
        $rendererEnvironment = @('-e', 'PAPERASSIST_PDF_RENDERER_URL=http://127.0.0.1:8080')
    }
    $entry = 'python -m pytest'
    if ($env:PAPERASSIST_TEST_BIO_LIBS -eq '1') {
        # Resolve missing optional scientific packages after the worker's own dependencies.
        # The R stack and its matching crypto libraries must load before pytest imports SSL.
        $entry = 'python -c "from app.adapters.single_cell_r.bootstrap import preload_runtime_libraries; ' +
            'preload_runtime_libraries(); import sys; sys.path.append(''/opt/paperassist-bio/lib/python3.11/site-packages''); ' +
            'import pytest; raise SystemExit(pytest.main())"'
    }
    $setup = 'export PATH=/pa-check/bin:$PATH; pg_dump --version; psql --version; ' +
        'mkdir -p ../script/.runtime/stage06-batch01 ../script/.runtime/client-requirements-b05-sub4; ' +
        'exec ' + $entry + ' -p no:cacheprovider -q --tb=short --show-capture=no "$@"'
    $PSNativeCommandUseErrorActionPreference = $false
    docker run --pull never --rm --name $worker --network "container:$pg" --read-only @fontMounts `
        --workdir /pa-check/source/backend --tmpfs /tmp:rw,size=16g,mode=1777 `
        --tmpfs /pa-check/source/script/.runtime:rw,size=128m,mode=1777 `
        --mount "type=volume,source=$share,destination=/pa-check,readonly" `
        -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONUNBUFFERED=1 -e PYTHONPATH=/pa-check/source/backend -e HOME=/tmp -e PAPERASSIST_ENV=test `
        -e PAPERASSIST_SCHOOL_LAYOUT_TEST_REAL @rendererEnvironment `
        -e OPENBLAS_NUM_THREADS=1 -e OMP_NUM_THREADS=1 -e MKL_NUM_THREADS=1 `
        -e PAPERASSIST_TEST_DATABASE_URL=postgresql+psycopg://test_app@127.0.0.1/paperassist_system_test `
        -e PAPERASSIST_TEST_MIGRATION_DATABASE_URL=postgresql+psycopg://test_migration@127.0.0.1/paperassist_system_test `
        --entrypoint /bin/sh $workerImage -ec $setup pytest @args
    $testStatus = $LASTEXITCODE
} finally {
    if ((docker container ls --filter "name=^/$worker`$" --format '{{.Names}}') -eq $worker) {
        docker stop --time 4 $worker | Out-Null
    }
    if ($realLayout -and (docker container ls --filter "name=^/$renderer`$" --format '{{.Names}}') -eq $renderer) {
        docker stop --time 4 $renderer | Out-Null
    }
    docker stop --time 8 $pg | Out-Null
}
exit $testStatus
