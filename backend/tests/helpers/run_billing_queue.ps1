#Requires -Version 7.4
# Cold-start an isolated Linux queue for one billing recovery test. No host ports or .env.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$context = docker context show
$endpoint = docker context inspect $context --format '{{.Endpoints.docker.Host}}'
if ($env:DOCKER_HOST -or -not $endpoint.StartsWith('npipe:')) {
    throw 'A local Docker Desktop engine is required.'
}
$workerImage = 'paperassist-edge-numerical:1214'
$brokerImage = 'paperassist-infra-broker:2da24a2'
$databaseImage = 'postgres:18'
foreach ($image in @($workerImage, $brokerImage, $databaseImage)) {
    docker image inspect --format '{{.Id}}' $image | Out-Null
}
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$inputs = @('backend/app', 'backend/tests', 'backend/scripts', 'backend/alembic', 'backend/pytest.ini',
    'backend/alembic.ini', 'backend/requirements.txt', 'SKILLS')
$id = [guid]::NewGuid().ToString('N')
$prefix = "pa-billing-queue-$id"
$worker = "$prefix-worker"
$brokerName = "$prefix-broker"
$password = [guid]::NewGuid().ToString('N')
$testStatus = 1
try {
    # Keep host lookup local too. An unresolvable random hostname can otherwise
    # exhaust the AMQP handshake deadline on an intentionally disconnected network.
    $pg = docker run --pull never --rm --name $prefix --network none --hostname localhost --dns 127.0.0.1 --detach `
        --memory 768m --memory-swap 768m --cpus 1 --shm-size 96m `
        --tmpfs /var/lib/postgresql:rw,size=512m --volume /pa-check `
        -e POSTGRES_DB=paperassist_system_test -e POSTGRES_HOST_AUTH_METHOD=trust `
        $databaseImage -c max_locks_per_transaction=256 -c max_wal_size=128MB `
        -c shared_buffers=48MB -c fsync=off -c synchronous_commit=off
    if ($pg -notmatch '^[a-f0-9]{64}$') { throw 'Temporary PostgreSQL did not start.' }
    $broker = docker run --pull never --rm --name $brokerName --network "container:$pg" --detach `
        --memory 512m --memory-swap 512m --cpus 1 --tmpfs /var/lib/rabbitmq:rw,size=128m `
        -e RABBITMQ_NODENAME=rabbit@localhost -e 'RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS=+S 2:2 +A 4' `
        -e 'RABBITMQ_CTL_ERL_ARGS=+S 1:1 +A 2' -e RABBITMQ_DEFAULT_USER=fixture `
        -e "RABBITMQ_DEFAULT_PASS=$password" -e "RABBITMQ_DEFAULT_VHOST=$id" $brokerImage
    if ($broker -notmatch '^[a-f0-9]{64}$') { throw 'Temporary RabbitMQ did not start.' }
    $databaseReady = @'
mkdir -p /pa-check/source
for i in $(seq 1 60); do
    if pg_isready -q -h 127.0.0.1 -U postgres -d paperassist_system_test; then exit 0; fi
    sleep 0.5
done
exit 1
'@
    docker exec $pg sh -ec ($databaseReady.Replace("`r", ''))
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
    if ($share -notmatch '^[a-f0-9]{64}$') { throw 'No disposable source volume.' }
    tar.exe -C $repo --exclude '__pycache__' --exclude '.env*' --exclude '.pytest_cache' `
        --exclude '*.pem' --exclude '*.pfx' --exclude '*.key' -cf - @inputs |
        docker exec -i $pg tar -C /pa-check/source -xf -
    # Do not start an Erlang CLI while the broker initializes its empty data directory.
    # This private network namespace contains just these fixtures. 1628 = AMQP port
    # 5672 in hex and 0A = LISTEN. The test then requires broker publisher confirms.
    $brokerReady = @'
for i in $(seq 1 100); do
    if awk '$2 ~ /:1628$/ && $4 == "0A" {ready=1} END {exit !ready}' /proc/net/tcp /proc/net/tcp6; then exit 0; fi
    sleep 1
done
exit 1
'@
    docker exec $broker sh -ec ($brokerReady.Replace("`r", ''))
    # Use the same sparse tmpfs limit as run_billing_offline.ps1 so the real 10 GiB
    # free-space check runs. Only written pages consume the worker's 1450 MiB cap.
    $PSNativeCommandUseErrorActionPreference = $false
    docker run --pull never --rm --name $worker --network "container:$pg" --read-only `
        --workdir /pa-check/source/backend --memory 1450m --memory-swap 1450m --cpus 2 `
        --tmpfs /tmp:rw,size=16g,mode=1777 --tmpfs /data:rw,size=64m,mode=1777 `
        --mount "type=volume,source=$share,destination=/pa-check,readonly" `
        -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONUNBUFFERED=1 -e PYTHONPATH=/pa-check/source/backend `
        -e HOME=/tmp -e OPENBLAS_NUM_THREADS=1 -e OMP_NUM_THREADS=1 -e PAPERASSIST_ENV=test `
        -e PAPERASSIST_TEST_SCHEMA_TEMPLATE=0 -e PAPERASSIST_RUN_BILLING_QUEUE=1 `
        -e PAPERASSIST_QUEUE_TEST_ALLOWED=1 -e "PAPERASSIST_TASK_QUEUE=paperassist.test.$id" `
        -e "PAPERASSIST_BROKER_URL=amqp://fixture:$password@127.0.0.1:5672/$id" `
        -e PAPERASSIST_TEST_DATABASE_URL=postgresql+psycopg://test_app@127.0.0.1/paperassist_system_test `
        -e PAPERASSIST_TEST_MIGRATION_DATABASE_URL=postgresql+psycopg://test_migration@127.0.0.1/paperassist_system_test `
        --entrypoint python $workerImage -m pytest -p no:cacheprovider -q --tb=short --show-capture=no `
        tests/queue/test_billing_recovery.py
    $testStatus = $LASTEXITCODE
} finally {
    $PSNativeCommandUseErrorActionPreference = $false
    foreach ($name in @($worker, $brokerName, $prefix)) {
        if ((docker container ls --filter "name=^/$name`$" --format '{{.Names}}') -eq $name) {
            docker stop --time 8 $name | Out-Null
        }
    }
}
exit $testStatus
