package tetragrid.server;

import static org.junit.jupiter.api.Assertions.*;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import tetragrid.domain.Rules;
import tools.jackson.databind.json.JsonMapper;

class ApiControllerTest {
    @Test void submitsAndSortsLeaderboardsForMvpModes() {
        var ds = newDatabase();
        var sql = JdbcClient.create(ds);
        var rooms = new RoomManager(JsonMapper.builder().build());
        var api = new ApiController(sql, rooms);
        var req = new MockHttpServletRequest();
        try {
            api.submitScore(new ApiController.ScoreSubmission("SPRINT40", "Slow", 65_000, 12000, 40, 102, 1.57, 20, 2), req);
            api.submitScore(new ApiController.ScoreSubmission("SPRINT40", "Fast", 38_420, 18000, 40, 100, 2.60, 40, 4), req);
            var sprint = api.leaderboard("SPRINT40");
            assertEquals(2, sprint.size());
            assertEquals("Fast", sprint.get(0).nick());
            assertEquals("Slow", sprint.get(1).nick());

            api.submitScore(new ApiController.ScoreSubmission("BLITZ", "Low", 120_000, 22_000, 32, 95, 0.8, 0, 3), req);
            api.submitScore(new ApiController.ScoreSubmission("BLITZ", "High", 120_000, 48_000, 56, 140, 1.2, 0, 6), req);
            var blitz = api.leaderboard("BLITZ");
            assertEquals(2, blitz.size());
            assertEquals("High", blitz.get(0).nick());
            assertEquals("Low", blitz.get(1).nick());

            api.submitScore(new ApiController.ScoreSubmission("SAND", "Sandy", 90_000, 14_500, 9, 44, 0.49, 0, 3), req);
            var sand = api.leaderboard("SAND");
            assertEquals(1, sand.size());
            assertEquals("Sandy", sand.get(0).nick());

            for (String removedMode : new String[] { "DAILY", "MEME67", "CHAOS", "CHEESE" }) {
                assertEquals("INVALID_MODE", assertThrows(ApiController.ApiException.class,
                        () -> api.submitScore(new ApiController.ScoreSubmission(removedMode, "Player", 60_000, 10_000, 40, 80, 1.0, 0, 2), req)).code);
                assertEquals("INVALID_MODE", assertThrows(ApiController.ApiException.class,
                        () -> api.leaderboard(removedMode)).code);
            }

            assertEquals("INVALID_SCORE", assertThrows(ApiController.ApiException.class,
                    () -> api.submitScore(new ApiController.ScoreSubmission("SPRINT40", "Short", 40_000, 8_000, 39, 90, 1.5, 0, 1), req)).code);
            assertEquals("INVALID_SCORE", assertThrows(ApiController.ApiException.class,
                    () -> api.submitScore(new ApiController.ScoreSubmission("SPRINT40", "TooFast", 2_000, 8_000, 40, 90, 1.5, 0, 1), req)).code);
        } finally {
            rooms.shutdown();
        }
    }

    @Test void managesRoomsHealthAndRateLimits() {
        var ds = newDatabase();
        var sql = JdbcClient.create(ds);
        var rooms = new RoomManager(JsonMapper.builder().build());
        var api = new ApiController(sql, rooms);
        var req = new MockHttpServletRequest();
        try {
            var created = api.createRoom(new ApiController.CreateRoomRequest("Test Room", Rules.defaults()), req).getBody();
            assertNotNull(created);
            assertEquals(6, created.code().length());
            assertEquals("Test Room", api.getRoom(created.code()).name());
            assertEquals(1, api.listRooms().size());
            assertEquals("ok", api.health().get("status"));
            assertEquals(1, api.health().get("rooms"));

            assertEquals("ROOM_NOT_FOUND", assertThrows(ApiController.ApiException.class,
                    () -> api.getRoom("ZZZZZZ")).code);

            var roomRateReq = new MockHttpServletRequest();
            roomRateReq.setRemoteAddr("10.0.0.42");
            for (int i = 0; i < 20; i++) {
                api.createRoom(new ApiController.CreateRoomRequest("R" + i, Rules.defaults()), roomRateReq);
            }
            assertEquals("RATE_LIMITED", assertThrows(ApiController.ApiException.class,
                    () -> api.createRoom(new ApiController.CreateRoomRequest("Too Many", Rules.defaults()), roomRateReq)).code);

            var scoreRateReq = new MockHttpServletRequest();
            scoreRateReq.setRemoteAddr("10.0.0.43");
            for (int i = 0; i < 30; i++) {
                api.submitScore(new ApiController.ScoreSubmission("BLITZ", "P" + i, 120_000, 1000 + i, 5, 20, 0.5, 0, 1), scoreRateReq);
            }
            assertEquals("RATE_LIMITED", assertThrows(ApiController.ApiException.class,
                    () -> api.submitScore(new ApiController.ScoreSubmission("BLITZ", "Overflow", 120_000, 2000, 5, 20, 0.5, 0, 1), scoreRateReq)).code);
        } finally {
            rooms.shutdown();
        }
    }

    private static DriverManagerDataSource newDatabase() {
        return new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1", "sa", "");
    }
}
