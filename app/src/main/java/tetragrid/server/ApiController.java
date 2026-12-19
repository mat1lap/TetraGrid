package tetragrid.server;

import jakarta.servlet.http.HttpServletRequest;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tetragrid.domain.Rules;

@RestController
@RequestMapping("/api/v1")
public class ApiController {
    private static final Set<String> MODES = Set.of("SPRINT40", "BLITZ", "SAND");
    private static final Set<String> TIME_MODES = Set.of("SPRINT40");
    private static final int MAX_RATE_KEYS = 4096;

    private final Map<String, long[]> rateBuckets = new LinkedHashMap<>(256, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, long[]> eldest) {
            return size() > MAX_RATE_KEYS;
        }
    };

    private final JdbcClient sql;
    private final RoomManager rooms;

    public ApiController(JdbcClient sql, RoomManager rooms) {
        this.sql = sql;
        this.rooms = rooms;
        initSchema();
    }

    private void initSchema() {
        sql.sql("""
                CREATE TABLE IF NOT EXISTS scores (
                    id UUID PRIMARY KEY,
                    mode VARCHAR(16) NOT NULL CONSTRAINT scores_mode_check CHECK (
                        CASE mode
                            WHEN 'SPRINT40' THEN TRUE
                            WHEN 'BLITZ' THEN TRUE
                            WHEN 'SAND' THEN TRUE
                            ELSE FALSE
                        END
                    ),
                    player_nick VARCHAR(24) NOT NULL,
                    time_ms BIGINT NOT NULL CHECK (time_ms >= 0),
                    score INTEGER NOT NULL CHECK (score >= 0),
                    lines INTEGER NOT NULL CHECK (lines >= 0),
                    pieces INTEGER NOT NULL CHECK (pieces >= 0),
                    pps DOUBLE PRECISION NOT NULL CHECK (pps >= 0),
                    apm DOUBLE PRECISION NOT NULL CHECK (apm >= 0),
                    max_combo INTEGER NOT NULL CHECK (max_combo >= 0),
                    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
                """).update();
        sql.sql("ALTER TABLE scores DROP COLUMN IF EXISTS b2b_max").update();
        sql.sql("CREATE INDEX IF NOT EXISTS idx_scores_sprint ON scores (mode, time_ms ASC, created_at ASC)").update();
        sql.sql("CREATE INDEX IF NOT EXISTS idx_scores_score ON scores (mode, score DESC, created_at ASC)").update();
    }

    private void checkRate(HttpServletRequest request, String action, int limitPerMinute) {
        String key = action + "|" + (request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr());
        long minute = System.currentTimeMillis() / 60_000L;
        synchronized (rateBuckets) {
            long[] bucket = rateBuckets.get(key);
            if (bucket == null || bucket[0] != minute) {
                rateBuckets.put(key, new long[] { minute, 1 });
                return;
            }
            if (bucket[1] >= limitPerMinute) {
                throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", "Слишком много запросов. Повторите через минуту.");
            }
            bucket[1]++;
        }
    }

    public record ScoreSubmission(
            String mode,
            String nick,
            long timeMs,
            int score,
            int lines,
            int pieces,
            double pps,
            double apm,
            int maxCombo
    ) {}

    public record ScoreEntry(
            UUID id,
            String mode,
            String nick,
            long timeMs,
            int score,
            int lines,
            int pieces,
            double pps,
            double apm,
            int maxCombo,
            OffsetDateTime createdAt
    ) {}

    public record CreateRoomRequest(String name, Rules rules) {}

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "rooms", rooms.listPublic().size());
    }

    @GetMapping("/leaderboards/{mode}")
    public List<ScoreEntry> leaderboard(@PathVariable String mode) {
        String normalized = mode.toUpperCase(Locale.ROOT);
        if (!MODES.contains(normalized)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_MODE", "Неизвестный режим.");
        }
        String order = TIME_MODES.contains(normalized) ? "time_ms ASC, created_at ASC" : "score DESC, created_at ASC";
        return sql.sql("""
                SELECT id, mode, player_nick, time_ms, score, lines, pieces, pps, apm, max_combo, created_at
                FROM scores WHERE mode = ? ORDER BY %s LIMIT 50
                """.formatted(order))
                .param(normalized)
                .query((row, i) -> new ScoreEntry(
                        row.getObject("id", UUID.class),
                        row.getString("mode"),
                        row.getString("player_nick"),
                        row.getLong("time_ms"),
                        row.getInt("score"),
                        row.getInt("lines"),
                        row.getInt("pieces"),
                        row.getDouble("pps"),
                        row.getDouble("apm"),
                        row.getInt("max_combo"),
                        row.getObject("created_at", OffsetDateTime.class)
                )).list();
    }

    @PostMapping("/scores")
    public ResponseEntity<ScoreEntry> submitScore(@RequestBody ScoreSubmission body, HttpServletRequest request) {
        checkRate(request, "scores", 30);
        String mode = body.mode() == null ? "" : body.mode().toUpperCase(Locale.ROOT);
        if (!MODES.contains(mode)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_MODE", "Неизвестный режим.");
        }
        String nick = body.nick() == null ? "" : body.nick().replaceAll("[\\p{Cntrl}]", "").strip();
        if (nick.isEmpty() || nick.length() > 20) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_NICK", "Укажите ник от 1 до 20 символов.");
        }
        if (body.timeMs() < 0 || body.score() < 0 || body.lines() < 0 || body.pieces() < 0
                || !Double.isFinite(body.pps()) || body.pps() < 0 || body.pps() > 20
                || !Double.isFinite(body.apm()) || body.apm() < 0 || body.apm() > 1000
                || body.maxCombo() < 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_SCORE", "Некорректные показатели результата.");
        }
        if ("SPRINT40".equals(mode) && body.lines() < 40) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_SCORE", "Забег не завершён.");
        }
        if (TIME_MODES.contains(mode) && body.timeMs() < 3_000) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_SCORE", "Время нереалистично.");
        }
        UUID id = UUID.randomUUID();
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        sql.sql("""
                INSERT INTO scores (id, mode, player_nick, time_ms, score, lines, pieces, pps, apm, max_combo, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """).params(id, mode, nick, body.timeMs(), body.score(), body.lines(), body.pieces(),
                        body.pps(), body.apm(), body.maxCombo(), now)
                .update();
        return ResponseEntity.status(HttpStatus.CREATED).body(new ScoreEntry(
                id, mode, nick, body.timeMs(), body.score(), body.lines(), body.pieces(),
                body.pps(), body.apm(), body.maxCombo(), now));
    }

    @GetMapping("/rooms")
    public List<RoomManager.RoomSummary> listRooms() {
        return rooms.listPublic();
    }

    @PostMapping("/rooms")
    public ResponseEntity<RoomManager.RoomSummary> createRoom(@RequestBody CreateRoomRequest body, HttpServletRequest request) {
        checkRate(request, "rooms", 20);
        try {
            return ResponseEntity.status(HttpStatus.CREATED).body(rooms.createRoom(body.name(), body.rules()));
        } catch (IllegalArgumentException invalid) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_RULES", invalid.getMessage());
        } catch (IllegalStateException full) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "ROOMS_FULL", full.getMessage());
        }
    }

    @GetMapping("/rooms/{code}")
    public RoomManager.RoomSummary getRoom(@PathVariable String code) {
        RoomManager.RoomSummary summary = rooms.getSummary(code);
        if (summary == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ROOM_NOT_FOUND", "Комната не найдена.");
        }
        return summary;
    }

    @ExceptionHandler(ApiException.class)
    public ProblemDetail handleApiError(ApiException error) {
        ProblemDetail detail = ProblemDetail.forStatusAndDetail(error.status, error.getMessage());
        detail.setProperty("code", error.code);
        return detail;
    }

    static final class ApiException extends RuntimeException {
        final HttpStatus status;
        final String code;

        ApiException(HttpStatus status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }
}
