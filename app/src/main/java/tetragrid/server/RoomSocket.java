package tetragrid.server;

import jakarta.websocket.OnClose;
import jakarta.websocket.OnError;
import jakarta.websocket.OnMessage;
import jakarta.websocket.OnOpen;
import jakarta.websocket.Session;
import jakarta.websocket.server.PathParam;
import jakarta.websocket.server.ServerEndpoint;
import java.util.Map;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@ServerEndpoint("/ws/rooms/{code}")
@Component
public class RoomSocket {
    private static volatile RoomManager manager;
    private static volatile JsonMapper json;

    public RoomSocket() {}

    @org.springframework.beans.factory.annotation.Autowired
    public RoomSocket(RoomManager manager, JsonMapper json) {
        RoomSocket.manager = manager;
        RoomSocket.json = json;
    }

    @OnOpen
    public void onOpen(Session session, @PathParam("code") String code) {
        session.getUserProperties().put("code", code);
        session.setMaxIdleTimeout(180_000L);
    }

    @OnMessage
    public void onMessage(Session session, String raw, @PathParam("code") String code) {
        RoomManager rooms = manager;
        JsonMapper mapper = json;
        if (rooms == null || mapper == null) return;
        try {
            Map<String, Object> msg = mapper.readValue(raw, new TypeReference<>() {});
            String type = msg.get("type") instanceof String s ? s : "";
            String playerId = (String) session.getUserProperties().get("playerId");
            if ("join".equals(type) && playerId == null) {
                String nick = msg.get("nick") instanceof String s ? s : "Игрок";
                boolean spectator = Boolean.TRUE.equals(msg.get("spectator"));
                String assigned = rooms.join(code, nick, spectator, session);
                if (assigned != null) {
                    session.getUserProperties().put("playerId", assigned);
                }
                return;
            }
            if (playerId != null) {
                rooms.handleMessage(code, playerId, msg);
            }
        } catch (RuntimeException ignored) {
            // Ignore malformed client frames.
        }
    }

    @OnClose
    public void onClose(Session session) {
        cleanup(session);
    }

    @OnError
    public void onError(Session session, Throwable ignored) {
        cleanup(session);
    }

    private void cleanup(Session session) {
        RoomManager rooms = manager;
        if (rooms == null) return;
        String code = (String) session.getUserProperties().get("code");
        String playerId = (String) session.getUserProperties().get("playerId");
        if (code != null && playerId != null) {
            rooms.leave(code, playerId);
        }
    }
}
