package tetragrid.server;

import jakarta.annotation.PreDestroy;
import jakarta.websocket.Session;
import java.io.IOException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tetragrid.domain.Rules;
import tools.jackson.databind.json.JsonMapper;

@Service
public class RoomManager {
    private static final String CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final int MAX_PLAYERS_PER_ROOM = 32;
    private static final int MAX_ACTIVE_PLAYERS = 8;
    private static final int MAX_CHAT_HISTORY = 40;
    private static final int MAX_ROOMS = 500;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final JsonMapper json;
    private final ConcurrentHashMap<String, Room> rooms = new ConcurrentHashMap<>();
    private final ScheduledExecutorService timers = Executors.newScheduledThreadPool(2, runnable -> {
        Thread thread = new Thread(runnable, "tetragrid-room-timer");
        thread.setDaemon(true);
        return thread;
    });

    public RoomManager(JsonMapper json) {
        this.json = json;
    }

    @PreDestroy
    void shutdown() {
        timers.shutdownNow();
    }

    public record RoomSummary(
            String code,
            String name,
            String state,
            int players,
            int spectators,
            Rules rules,
            long createdAt
    ) {}

    public record PlayerView(
            String id,
            String nick,
            boolean host,
            boolean spectator,
            boolean alive,
            int wins,
            int kos,
            String lastAttackerId,
            double pps,
            double apm,
            int lines,
            int score,
            int combo,
            int garbage,
            String board,
            int activeId,
            int activeX,
            int activeY,
            int activeRot,
            int holdId,
            List<Integer> nextIds,
            String callout,
            String preview
    ) {}

    public record ChatMessage(String id, String from, String text, long at, boolean system) {}

    public record RoomSnapshot(
            String type,
            String code,
            String name,
            String state,
            int round,
            long seed,
            long countdownEndsAt,
            Rules rules,
            List<PlayerView> players,
            List<ChatMessage> chat,
            String lastWinnerId,
            String lastWinnerNick,
            boolean matchFinished,
            long serverTime
    ) {}

    public synchronized RoomSummary createRoom(String rawName, Rules rawRules) {
        if (rooms.size() >= MAX_ROOMS) {
            throw new IllegalStateException("Достигнут лимит активных комнат.");
        }
        String name = sanitizeName(rawName, "Комната TetraGrid", 40);
        Rules rules = (rawRules == null ? Rules.defaults() : rawRules).validated();
        String code = generateCode();
        Room room = new Room(code, name, rules);
        rooms.put(room.code, room);
        return room.summary();
    }

    public List<RoomSummary> listPublic() {
        return rooms.values().stream()
                .filter(room -> room.rules.publicRoom())
                .map(Room::summary)
                .sorted(Comparator.comparingInt(RoomSummary::players).reversed()
                        .thenComparingLong(RoomSummary::createdAt).reversed())
                .limit(50)
                .toList();
    }

    public RoomSummary getSummary(String rawCode) {
        Room room = findRoom(rawCode);
        return room == null ? null : room.summary();
    }

    public Room findRoom(String rawCode) {
        if (rawCode == null) return null;
        return rooms.get(rawCode.trim().toUpperCase(Locale.ROOT));
    }

    public String join(String rawCode, String rawNick, boolean spectator, Session session) {
        Room room = findRoom(rawCode);
        if (room == null) {
            sendJson(session, Map.of("type", "error", "code", "ROOM_NOT_FOUND", "message", "Комната не найдена."));
            return null;
        }
        String nick = sanitizeName(rawNick, "Игрок", 20);
        String playerId;
        synchronized (room) {
            if (rooms.get(room.code) != room) {
                sendJson(session, Map.of("type", "error", "code", "ROOM_NOT_FOUND", "message", "Комната не найдена."));
                return null;
            }
            if (room.members.size() >= MAX_PLAYERS_PER_ROOM) {
                sendJson(session, Map.of("type", "error", "code", "ROOM_FULL", "message", "Комната заполнена."));
                return null;
            }
            boolean asSpectator = spectator || !room.hasOpenSeat()
                    || (!"LOBBY".equals(room.state) && !"FINISHED".equals(room.state));
            playerId = UUID.randomUUID().toString();
            Member member = new Member(playerId, nick, asSpectator, session);
            if (!room.members.containsKey(room.hostId)) {
                room.hostId = playerId;
            }
            room.members.put(playerId, member);
            room.lastActivity = Instant.now().toEpochMilli();
            room.addSystem(nick + (asSpectator ? " наблюдает за игрой." : " вошёл в комнату."));
            sendJson(session, Map.of("type", "welcome", "playerId", playerId, "code", room.code, "spectator", asSpectator));
            broadcastLocked(room, room.snapshotLocked());
        }
        return playerId;
    }

    public void leave(String rawCode, String playerId) {
        Room room = findRoom(rawCode);
        if (room == null || playerId == null) return;
        synchronized (room) {
            Member removed = room.members.remove(playerId);
            if (removed == null) return;
            room.lastActivity = Instant.now().toEpochMilli();
            if (room.members.isEmpty()) {
                room.roundGen.incrementAndGet();
                rooms.remove(room.code, room);
                return;
            }
            room.addSystem(removed.nick + " покинул комнату.");
            if (playerId.equals(room.hostId)) {
                // LinkedHashMap preserves exact join order.
                Member nextHost = room.members.values().iterator().next();
                room.hostId = nextHost.id;
                room.addSystem("Новый ведущий: " + nextHost.nick + ".");
            }
            if ("PLAYING".equals(room.state) || "COUNTDOWN".equals(room.state)) {
                checkRoundEndLocked(room);
            }
            broadcastLocked(room, room.snapshotLocked());
        }
    }

    public void handleMessage(String rawCode, String playerId, Map<String, Object> msg) {
        Room room = findRoom(rawCode);
        if (room == null || playerId == null || msg == null) return;
        Object rawType = msg.get("type");
        if (!(rawType instanceof String type)) return;

        synchronized (room) {
            Member member = room.members.get(playerId);
            if (member == null) return;
            room.lastActivity = Instant.now().toEpochMilli();

            switch (type) {
                case "ping" -> sendJson(member.session, Map.of("type", "pong", "t", Instant.now().toEpochMilli()));
                case "spectate" -> {
                    if (!"LOBBY".equals(room.state) && !"FINISHED".equals(room.state)) {
                        sendJson(member.session, Map.of("type", "error", "message", "Переключить режим наблюдателя можно между раундами."));
                        return;
                    }
                    boolean want = Boolean.TRUE.equals(msg.get("spectator"));
                    if (!want && member.spectator && !room.hasOpenSeat()) {
                        sendJson(member.session, Map.of("type", "error", "message", "Свободных мест за игровым столом нет."));
                        return;
                    }
                    member.spectator = want;
                    room.addSystem(member.nick + (want ? " перешёл в наблюдатели." : " вернулся в игру."));
                    broadcastLocked(room, room.snapshotLocked());
                }
                case "chat" -> {
                    String text = sanitizeName(stringField(msg, "text", ""), "", 180);
                    if (!text.isEmpty()) {
                        ChatMessage chat = new ChatMessage(
                                UUID.randomUUID().toString(), member.nick, text, Instant.now().toEpochMilli(), false);
                        room.addChat(chat);
                        broadcastLocked(room, Map.of("type", "chat", "message", chat));
                    }
                }
                case "rules" -> {
                    if (!playerId.equals(room.hostId)) {
                        sendJson(member.session, Map.of("type", "error", "message", "Настройки комнаты может менять только ведущий."));
                        return;
                    }
                    if (!"LOBBY".equals(room.state) && !"FINISHED".equals(room.state)) {
                        sendJson(member.session, Map.of("type", "error", "message", "Менять настройки можно между раундами."));
                        return;
                    }
                    try {
                        Rules updated = json.convertValue(msg.get("rules"), Rules.class).validated();
                        String prevMode = room.rules.mode();
                        room.rules = updated;
                        String updatedName = stringField(msg, "name", null);
                        if (updatedName != null) {
                            room.name = sanitizeName(updatedName, room.name, 40);
                        }
                        if (!prevMode.equals(updated.mode())) {
                            room.addSystem("Режим комнаты изменён: " + updated.mode() + ".");
                        } else {
                            room.addSystem("Ведущий обновил настройки комнаты.");
                        }
                        broadcastLocked(room, room.snapshotLocked());
                    } catch (RuntimeException invalid) {
                        sendJson(member.session, Map.of("type", "error", "message", "Некорректные настройки комнаты."));
                    }
                }
                case "kick" -> {
                    if (!playerId.equals(room.hostId)) return;
                    String targetId = stringField(msg, "playerId", null);
                    if (targetId == null || targetId.equals(playerId)) return;
                    Member target = room.members.remove(targetId);
                    if (target != null) {
                        sendJson(target.session, Map.of("type", "kicked", "message", "Ведущий исключил вас из комнаты."));
                        if (target.session != null) {
                            try { target.session.close(); } catch (IOException ignored) {}
                        }
                        room.addSystem(target.nick + " исключён из комнаты.");
                        if ("PLAYING".equals(room.state) || "COUNTDOWN".equals(room.state)) {
                            checkRoundEndLocked(room);
                        }
                        broadcastLocked(room, room.snapshotLocked());
                    }
                }
                case "start" -> {
                    if (!playerId.equals(room.hostId)) return;
                    if ("COUNTDOWN".equals(room.state) || "PLAYING".equals(room.state)) return;
                    if (room.activePlayers() < 1) {
                        sendJson(member.session, Map.of("type", "error", "message", "Нужен хотя бы один игрок."));
                        return;
                    }
                    boolean resetMatch = "FINISHED".equals(room.state);
                    startRoundLocked(room, resetMatch);
                }
                case "state" -> {
                    if (member.spectator) return;
                    String board = stringField(msg, "board", "");
                    if (isValidBoard(board)) member.board = board;
                    member.activeId = intField(msg, "activeId", 0, 0, 7);
                    member.activeX = intField(msg, "activeX", 0, -4, 12);
                    member.activeY = intField(msg, "activeY", 0, -6, 40);
                    member.activeRot = intField(msg, "activeRot", 0, 0, 3);
                    member.holdId = intField(msg, "holdId", 0, 0, 7);
                    if (msg.get("nextIds") instanceof List<?> list) {
                        List<Integer> next = new ArrayList<>();
                        for (Object item : list) {
                            if (next.size() >= 5) break;
                            if (item instanceof Number n) next.add(Math.max(1, Math.min(7, n.intValue())));
                        }
                        member.nextIds = next;
                    }
                    member.pps = doubleField(msg, "pps", 0, 0, 20);
                    member.apm = doubleField(msg, "apm", 0, 0, 1000);
                    member.lines = intField(msg, "lines", 0, 0, 100_000);
                    member.score = intField(msg, "score", 0, 0, 100_000_000);
                    member.combo = intField(msg, "combo", 0, 0, 1000);
                    member.garbage = intField(msg, "garbage", 0, 0, 40);
                    member.callout = sanitizeName(stringField(msg, "callout", ""), "", 32);
                    String preview = stringField(msg, "preview", null);
                    if (preview != null && isValidPreview(preview)) {
                        member.preview = preview;
                    }
                    broadcastLocked(room, Map.of("type", "playerState", "player", member.view(room.hostId)));
                }
                case "attack" -> {
                    if (!"PLAYING".equals(room.state) || member.spectator || !member.alive) return;
                    int amount = intField(msg, "lines", 0, 0, 30);
                    if (amount <= 0) return;
                    Member target = pickTargetLocked(room, member);
                    if (target == null) return;
                    target.lastAttackerId = member.id;
                    sendJson(target.session, Map.of(
                            "type", "garbage",
                            "fromId", member.id,
                            "fromNick", member.nick,
                            "lines", amount
                    ));
                    broadcastLocked(room, Map.of(
                            "type", "attackFx",
                            "fromId", member.id,
                            "toId", target.id,
                            "lines", amount
                    ));
                }
                case "ko" -> {
                    if (!"PLAYING".equals(room.state) || member.spectator || !member.alive) return;
                    member.alive = false;
                    Member killer = member.lastAttackerId == null ? null : room.members.get(member.lastAttackerId);
                    if (killer != null && !killer.id.equals(member.id)) {
                        killer.kos++;
                    }
                    room.addSystem(killer != null
                            ? killer.nick + " выбил(а) " + member.nick + "!"
                            : member.nick + " выбыл(а).");
                    broadcastLocked(room, room.snapshotLocked());
                    checkRoundEndLocked(room);
                }
                default -> { /* Ignore unknown packet types. */ }
            }
        }
    }

    private void startRoundLocked(Room room, boolean resetWins) {
        long generation = room.roundGen.incrementAndGet();
        if (resetWins) {
            for (Member m : room.members.values()) {
                m.wins = 0;
                m.kos = 0;
            }
            room.round = 0;
        }
        room.round++;
        room.roundStartPlayers = room.activePlayers();
        room.seed = RANDOM.nextLong();
        room.state = "COUNTDOWN";
        room.lastWinnerId = null;
        room.lastWinnerNick = null;
        room.matchFinished = false;
        room.countdownEndsAt = Instant.now().toEpochMilli() + 3000L;
        for (Member m : room.members.values()) {
            m.resetBoard();
            m.alive = !m.spectator;
        }
        broadcastLocked(room, room.snapshotLocked());
        timers.schedule(() -> beginPlaying(room, generation), 3000L, TimeUnit.MILLISECONDS);
    }

    private void beginPlaying(Room room, long generation) {
        synchronized (room) {
            if (room.roundGen.get() != generation || !"COUNTDOWN".equals(room.state)) return;
            room.state = "PLAYING";
            room.countdownEndsAt = 0;
            broadcastLocked(room, room.snapshotLocked());
        }
    }

    private void checkRoundEndLocked(Room room) {
        List<Member> players = room.members.values().stream().filter(m -> !m.spectator).toList();
        List<Member> alive = players.stream().filter(m -> m.alive).toList();
        boolean soloPractice = room.roundStartPlayers <= 1;
        if ((soloPractice && !alive.isEmpty()) || (!soloPractice && alive.size() > 1)) {
            return;
        }
        room.roundGen.incrementAndGet();
        Member winner = alive.isEmpty() ? null : alive.getFirst();
        if (winner != null) {
            winner.wins++;
            room.lastWinnerId = winner.id;
            room.lastWinnerNick = winner.nick;
            room.addSystem("Раунд " + room.round + " выиграл(а) " + winner.nick + "!");
        } else {
            room.addSystem("Раунд " + room.round + " завершён.");
        }
        boolean matchOver = soloPractice || (winner != null && winner.wins >= room.rules.firstTo());
        if (matchOver) {
            room.state = "FINISHED";
            room.matchFinished = true;
            if (winner != null && !soloPractice) {
                room.addSystem("Победа в матче: " + winner.nick + " (" + winner.wins + "/" + room.rules.firstTo() + ")!");
            }
            broadcastLocked(room, room.snapshotLocked());
        } else {
            room.state = "LOBBY";
            broadcastLocked(room, room.snapshotLocked());
            long generation = room.roundGen.get();
            timers.schedule(() -> {
                synchronized (room) {
                    if (room.roundGen.get() == generation && "LOBBY".equals(room.state)
                            && room.activePlayers() >= 2) {
                        startRoundLocked(room, false);
                    }
                }
            }, 3500L, TimeUnit.MILLISECONDS);
        }
    }

    private Member pickTargetLocked(Room room, Member attacker) {
        List<Member> candidates = room.members.values().stream()
                .filter(m -> !m.spectator && m.alive && !m.id.equals(attacker.id))
                .toList();
        if (candidates.isEmpty()) return null;
        return candidates.get(RANDOM.nextInt(candidates.size()));
    }

    @Scheduled(fixedDelay = 60_000)
    void cleanupIdleRooms() {
        long cutoff = Instant.now().toEpochMilli() - 10 * 60_000L;
        for (Map.Entry<String, Room> entry : rooms.entrySet()) {
            Room room = entry.getValue();
            synchronized (room) {
                if (room.members.isEmpty() && room.lastActivity < cutoff) {
                    rooms.remove(entry.getKey(), room);
                }
            }
        }
    }

    private void broadcastLocked(Room room, Object payload) {
        String text = json.writeValueAsString(payload);
        for (Member member : room.members.values()) {
            sendText(member.session, text);
        }
    }

    private void sendJson(Session session, Object payload) {
        sendText(session, json.writeValueAsString(payload));
    }

    private static void sendText(Session session, String text) {
        if (session == null || !session.isOpen()) return;
        synchronized (session) {
            try {
                if (session.isOpen()) {
                    session.getBasicRemote().sendText(text);
                }
            } catch (IOException | IllegalStateException ignored) {
                // Disconnected client will be cleaned up onClose.
            }
        }
    }

    private String generateCode() {
        for (int attempt = 0; attempt < 100; attempt++) {
            StringBuilder sb = new StringBuilder(6);
            for (int i = 0; i < 6; i++) {
                sb.append(CODE_CHARS.charAt(RANDOM.nextInt(CODE_CHARS.length())));
            }
            String code = sb.toString();
            if (!rooms.containsKey(code)) return code;
        }
        return UUID.randomUUID().toString().substring(0, 6).toUpperCase(Locale.ROOT);
    }

    private static boolean isValidPreview(String preview) {
        return preview.length() <= 14_000
                && (preview.isEmpty()
                || preview.startsWith("data:image/jpeg;base64,")
                || preview.startsWith("data:image/webp;base64,"));
    }

    private static boolean isValidBoard(String board) {
        if (board == null || board.length() != 200) return false;
        for (int i = 0; i < 200; i++) {
            char c = board.charAt(i);
            if (c < '0' || c > '8') return false;
        }
        return true;
    }

    private static String sanitizeName(String value, String fallback, int max) {
        if (value == null) return fallback;
        String stripped = value.replaceAll("[\\p{Cntrl}]", "").strip();
        if (stripped.isEmpty()) return fallback;
        return stripped.length() > max ? stripped.substring(0, max) : stripped;
    }

    private static String stringField(Map<String, Object> msg, String key, String fallback) {
        Object val = msg.get(key);
        return val instanceof String s ? s : fallback;
    }

    private static int intField(Map<String, Object> msg, String key, int fallback, int min, int max) {
        Object val = msg.get(key);
        if (val instanceof Number n) {
            return Math.max(min, Math.min(max, n.intValue()));
        }
        return fallback;
    }

    private static double doubleField(Map<String, Object> msg, String key, double fallback, double min, double max) {
        Object val = msg.get(key);
        if (val instanceof Number n && Double.isFinite(n.doubleValue())) {
            return Math.max(min, Math.min(max, n.doubleValue()));
        }
        return fallback;
    }

    static final class Room {
        final String code;
        String name;
        final long createdAt = Instant.now().toEpochMilli();
        final AtomicLong roundGen = new AtomicLong();
        final Map<String, Member> members = new LinkedHashMap<>();
        final Deque<ChatMessage> chat = new ArrayDeque<>();
        Rules rules;
        String hostId;
        String state = "LOBBY";
        int round;
        int roundStartPlayers;
        long seed;
        long countdownEndsAt;
        long lastActivity = createdAt;
        String lastWinnerId;
        String lastWinnerNick;
        boolean matchFinished;

        Room(String code, String name, Rules rules) {
            this.code = code;
            this.name = name;
            this.rules = rules;
        }

        int activePlayers() {
            return (int) members.values().stream().filter(member -> !member.spectator).count();
        }

        boolean hasOpenSeat() {
            return activePlayers() < MAX_ACTIVE_PLAYERS;
        }

        RoomSummary summary() {
            synchronized (this) {
                int players = activePlayers();
                int spectators = members.size() - players;
                return new RoomSummary(code, name, state, players, spectators, rules, createdAt);
            }
        }

        void addSystem(String text) {
            addChat(new ChatMessage(UUID.randomUUID().toString(), "Система", text, Instant.now().toEpochMilli(), true));
        }

        void addChat(ChatMessage message) {
            chat.addLast(message);
            while (chat.size() > MAX_CHAT_HISTORY) chat.removeFirst();
        }

        RoomSnapshot snapshotLocked() {
            List<PlayerView> views = members.values().stream().map(m -> m.view(hostId)).toList();
            return new RoomSnapshot(
                    "snapshot", code, name, state, round, seed, countdownEndsAt,
                    rules, views, new ArrayList<>(chat), lastWinnerId, lastWinnerNick, matchFinished,
                    Instant.now().toEpochMilli()
            );
        }
    }

    static final class Member {
        private static final String EMPTY_BOARD = "0".repeat(200);
        final String id;
        final String nick;
        final Session session;
        final long joinedAt = Instant.now().toEpochMilli();
        boolean spectator;
        boolean alive = true;
        int wins;
        int kos;
        String lastAttackerId;
        double pps;
        double apm;
        int lines;
        int score;
        int combo;
        int garbage;
        String board = EMPTY_BOARD;
        int activeId;
        int activeX;
        int activeY;
        int activeRot;
        int holdId;
        List<Integer> nextIds = List.of();
        String callout = "";
        String preview = "";

        Member(String id, String nick, boolean spectator, Session session) {
            this.id = id;
            this.nick = nick;
            this.spectator = spectator;
            this.session = session;
        }

        void resetBoard() {
            board = EMPTY_BOARD;
            activeId = 0;
            activeX = 0;
            activeY = 0;
            activeRot = 0;
            holdId = 0;
            nextIds = List.of();
            pps = 0;
            apm = 0;
            lines = 0;
            score = 0;
            combo = 0;
            garbage = 0;
            callout = "";
            preview = "";
            lastAttackerId = null;
        }

        PlayerView view(String hostId) {
            return new PlayerView(
                    id, nick, id.equals(hostId), spectator, alive, wins, kos,
                    lastAttackerId, pps, apm, lines, score, combo, garbage,
                    board, activeId, activeX, activeY, activeRot, holdId, nextIds, callout, preview
            );
        }
    }
}
