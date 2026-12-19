#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${TETRAGRID_PORT:-8090}"
PROFILE="${TETRAGRID_PROFILE:-demo}"
LOCAL_URL="http://127.0.0.1:${PORT}"

if command -v cloudflared >/dev/null 2>&1; then
    CLOUDFLARED="$(command -v cloudflared)"
elif [[ -x "${HOME}/.local/bin/cloudflared" ]]; then
    CLOUDFLARED="${HOME}/.local/bin/cloudflared"
else
    echo "Не найден cloudflared. Установите его в PATH или ~/.local/bin/cloudflared." >&2
    exit 1
fi

find_jar() {
    find "${ROOT}/app/build/libs" -maxdepth 1 -type f -name 'app-*.jar' ! -name '*-plain.jar' | head -n 1
}

JAR="$(find_jar || true)"
if [[ -z "${JAR}" ]]; then
    echo "Собираем TetraGrid..."
    (cd "${ROOT}" && ./gradlew :app:bootJar --no-daemon)
    JAR="$(find_jar)"
fi

if [[ -z "${JAR}" || ! -f "${JAR}" ]]; then
    echo "Не удалось найти собранный JAR в app/build/libs." >&2
    exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/tetragrid-share.XXXXXX")"
SERVER_LOG="${TMP_DIR}/server.log"
TUNNEL_LOG="${TMP_DIR}/tunnel.log"
SERVER_PID=""
TUNNEL_PID=""

cleanup() {
    local code=$?
    if [[ -n "${TUNNEL_PID}" ]] && kill -0 "${TUNNEL_PID}" 2>/dev/null; then
        kill "${TUNNEL_PID}" 2>/dev/null || true
    fi
    if [[ -n "${SERVER_PID}" ]] && kill -0 "${SERVER_PID}" 2>/dev/null; then
        kill "${SERVER_PID}" 2>/dev/null || true
    fi
    wait 2>/dev/null || true
    rm -rf "${TMP_DIR}"
    exit "${code}"
}
trap cleanup INT TERM EXIT

if curl -fsS --max-time 2 "${LOCAL_URL}/api/v1/health" >/dev/null 2>&1; then
    echo "Внимание: на порту ${PORT} уже запущен сервер. Переиспользую ${LOCAL_URL}."
    echo "Убедитесь, что он запущен с TETRAGRID_FORWARD_HEADERS_STRATEGY=framework."
else
    echo "Запускаем TetraGrid на ${LOCAL_URL} (профиль ${PROFILE})..."
    (
        cd "${ROOT}"
        TETRAGRID_PORT="${PORT}" \
        TETRAGRID_FORWARD_HEADERS_STRATEGY=framework \
        exec java -jar "${JAR}" --spring.profiles.active="${PROFILE}" --server.address=127.0.0.1
    ) >"${SERVER_LOG}" 2>&1 &
    SERVER_PID=$!

    for _ in $(seq 1 60); do
        if ! kill -0 "${SERVER_PID}" 2>/dev/null; then
            echo "Сервер завершился с ошибкой:" >&2
            cat "${SERVER_LOG}" >&2
            exit 1
        fi
        if curl -fsS --max-time 2 "${LOCAL_URL}/api/v1/health" >/dev/null 2>&1; then
            break
        fi
        sleep 0.5
    done

    if ! curl -fsS --max-time 2 "${LOCAL_URL}/api/v1/health" >/dev/null 2>&1; then
        echo "Сервер не ответил на ${LOCAL_URL}/api/v1/health:" >&2
        cat "${SERVER_LOG}" >&2
        exit 1
    fi
fi

echo "Открываем публичный HTTPS-туннель..."
"${CLOUDFLARED}" tunnel --no-autoupdate --url "${LOCAL_URL}" >"${TUNNEL_LOG}" 2>&1 &
TUNNEL_PID=$!

PUBLIC_URL=""
REGISTERED=""
for _ in $(seq 1 60); do
    if ! kill -0 "${TUNNEL_PID}" 2>/dev/null; then
        echo "Туннель завершился с ошибкой:" >&2
        cat "${TUNNEL_LOG}" >&2
        exit 1
    fi
    if [[ -z "${PUBLIC_URL}" ]]; then
        PUBLIC_URL="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "${TUNNEL_LOG}" | head -n 1 || true)"
    fi
    if grep -q 'Registered tunnel connection' "${TUNNEL_LOG}"; then
        REGISTERED=1
    fi
    if [[ -n "${PUBLIC_URL}" && -n "${REGISTERED}" ]]; then
        break
    fi
    sleep 0.5
done

if [[ -z "${PUBLIC_URL}" ]]; then
    echo "Не удалось получить публичную ссылку:" >&2
    cat "${TUNNEL_LOG}" >&2
    exit 1
fi

echo
echo "========================================"
echo "  TetraGrid доступен по ссылке:"
echo "  ${PUBLIC_URL}"
echo "========================================"
echo "Любой человек может открыть ссылку в браузере (с ПК или телефона)."
echo "Внутри комнаты нажмите «Пригласить» — ссылка и QR уже будут вести на этот адрес."
echo "Нажмите Ctrl+C, чтобы остановить сервер и туннель."
echo

if command -v qrencode >/dev/null 2>&1; then
    qrencode -t ANSIUTF8 -m 2 "${PUBLIC_URL}" || true
fi

wait "${TUNNEL_PID}"
