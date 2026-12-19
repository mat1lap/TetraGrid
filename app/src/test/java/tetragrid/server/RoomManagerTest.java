package tetragrid.server;

import static org.junit.jupiter.api.Assertions.*;

import java.util.Map;
import org.junit.jupiter.api.Test;
import tetragrid.domain.Rules;
import tools.jackson.databind.json.JsonMapper;

class RoomManagerTest {
    @Test void kickDuringPlayingEndsRoundAndCleanupIdleRoomsRemovesRoom() {
        var rooms = new RoomManager(JsonMapper.builder().build());
        try {
            var rules = new Rules(1, 1.0, 500, 1.0, 8, true, true, true, false);
            var summary = rooms.createRoom("Kick Test", rules);
            String host = rooms.join(summary.code(), "Host", false, null);
            String guest = rooms.join(summary.code(), "Guest", false, null);
            var room = rooms.findRoom(summary.code());

            rooms.handleMessage(summary.code(), host, Map.of("type", "start"));
            synchronized (room) {
                room.state = "PLAYING";
            }

            rooms.handleMessage(summary.code(), host, Map.of("type", "kick", "playerId", guest));
            synchronized (room) {
                assertEquals("FINISHED", room.state);
                assertEquals(host, room.lastWinnerId);
                assertEquals(1, room.members.size());
            }

            rooms.leave(summary.code(), host);
            assertNull(rooms.findRoom(summary.code()));
        } finally {
            rooms.shutdown();
        }
    }

    @Test void transfersOwnershipInJoinOrderAndDeletesRoomWhenEmpty() {
        var rooms = new RoomManager(JsonMapper.builder().build());
        try {
            var summary = rooms.createRoom("Owner Test", Rules.defaults());
            String code = summary.code();
            String first = rooms.join(code, "First", false, null);
            String second = rooms.join(code, "Second", false, null);
            String third = rooms.join(code, "Third", false, null);
            var room = rooms.findRoom(code);

            assertEquals(first, room.hostId);

            rooms.leave(code, first);
            assertNotNull(rooms.findRoom(code));
            assertEquals(second, room.hostId);

            rooms.leave(code, second);
            assertNotNull(rooms.findRoom(code));
            assertEquals(third, room.hostId);

            rooms.leave(code, third);
            assertNull(rooms.findRoom(code));
            assertNull(rooms.getSummary(code));
            assertTrue(rooms.listPublic().isEmpty());

            // A room where nobody ever connected is still cleaned up when idle.
            var unused = rooms.createRoom("Unused", Rules.defaults());
            var unusedRoom = rooms.findRoom(unused.code());
            synchronized (unusedRoom) {
                unusedRoom.lastActivity = 0L;
            }
            rooms.cleanupIdleRooms();
            assertNull(rooms.findRoom(unused.code()));
        } finally {
            rooms.shutdown();
        }
    }

    @Test void validatesBoardAndPreviewPayloads() {
        var rooms = new RoomManager(JsonMapper.builder().build());
        try {
            var summary = rooms.createRoom("Validation Test", Rules.defaults());
            String host = rooms.join(summary.code(), "Host", false, null);
            var room = rooms.findRoom(summary.code());

            rooms.handleMessage(summary.code(), host, Map.of("type", "state", "board", "X".repeat(200)));
            synchronized (room) {
                assertEquals("0".repeat(200), room.members.get(host).board);
            }
            rooms.handleMessage(summary.code(), host, Map.of("type", "state", "board", "1".repeat(199)));
            synchronized (room) {
                assertEquals("0".repeat(200), room.members.get(host).board);
            }
            String validBoard = "1234567800".repeat(20);
            rooms.handleMessage(summary.code(), host, Map.of("type", "state", "board", validBoard));
            synchronized (room) {
                assertEquals(validBoard, room.members.get(host).board);
            }

            String validJpeg = "data:image/jpeg;base64,/9j/4AAQ";
            rooms.handleMessage(summary.code(), host, Map.of("type", "state", "preview", validJpeg));
            synchronized (room) {
                assertEquals(validJpeg, room.members.get(host).preview);
            }
            rooms.handleMessage(summary.code(), host, Map.of("type", "state", "preview", "data:image/png;base64,iVBOR"));
            synchronized (room) {
                assertEquals(validJpeg, room.members.get(host).preview);
            }
            String tooLong = "data:image/webp;base64," + "A".repeat(14_000);
            rooms.handleMessage(summary.code(), host, Map.of("type", "state", "preview", tooLong));
            synchronized (room) {
                assertEquals(validJpeg, room.members.get(host).preview);
            }
            String validWebp = "data:image/webp;base64,UklGR";
            rooms.handleMessage(summary.code(), host, Map.of("type", "state", "preview", validWebp));
            synchronized (room) {
                assertEquals(validWebp, room.members.get(host).preview);
            }
            rooms.handleMessage(summary.code(), host, Map.of("type", "state", "preview", ""));
            synchronized (room) {
                assertEquals("", room.members.get(host).preview);
            }
        } finally {
            rooms.shutdown();
        }
    }

    @Test void hostUpdatesNameAndSandModeTogglesSpectateAndStartsWithoutReady() {
        var rooms = new RoomManager(JsonMapper.builder().build());
        try {
            var summary = rooms.createRoom("Old Name", Rules.defaults());
            String host = rooms.join(summary.code(), "Host", false, null);
            String guest = rooms.join(summary.code(), "Guest", false, null);
            var room = rooms.findRoom(summary.code());

            var sandRules = new Rules(5, 1.5, 450, 1.2, 10, true, true, true, true, "SAND");
            rooms.handleMessage(summary.code(), host, Map.of("type", "rules", "name", "Sand Arena", "rules", sandRules));
            synchronized (room) {
                assertEquals("Sand Arena", room.name);
                assertEquals("SAND", room.rules.mode());
                assertEquals(5, room.rules.firstTo());
            }

            // Invalid mode is ignored and keeps previous rules.
            var badRules = new Rules(5, 1.5, 450, 1.2, 10, true, true, true, true, "MEME67");
            rooms.handleMessage(summary.code(), host, Map.of("type", "rules", "name", "Ignored", "rules", badRules));
            synchronized (room) {
                assertEquals("Sand Arena", room.name);
                assertEquals("SAND", room.rules.mode());
            }

            rooms.handleMessage(summary.code(), guest, Map.of("type", "spectate", "spectator", true));
            synchronized (room) {
                assertTrue(room.members.get(guest).spectator);
            }
            rooms.handleMessage(summary.code(), guest, Map.of("type", "spectate", "spectator", false));
            synchronized (room) {
                assertFalse(room.members.get(guest).spectator);
            }

            // Host starts immediately without any "ready" packets.
            rooms.handleMessage(summary.code(), host, Map.of("type", "start"));
            synchronized (room) {
                assertEquals("COUNTDOWN", room.state);
            }

            // Spectate toggle is ignored during PLAYING.
            synchronized (room) {
                room.state = "PLAYING";
            }
            rooms.handleMessage(summary.code(), guest, Map.of("type", "spectate", "spectator", true));
            synchronized (room) {
                assertFalse(room.members.get(guest).spectator);
            }
        } finally {
            rooms.shutdown();
        }
    }
}
