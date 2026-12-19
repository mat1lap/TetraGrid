package tetragrid;

import jakarta.websocket.server.ServerContainer;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import tetragrid.server.RoomSocket;

@EnableScheduling
@SpringBootApplication
public class TetraGrid {
    public static void main(String[] args) {
        SpringApplication.run(TetraGrid.class, args);
    }

    @Bean
    TaskScheduler taskScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(2);
        scheduler.setThreadNamePrefix("tetragrid-sched-");
        return scheduler;
    }

    @Bean
    WebSocketRegistrar webSocketRegistrar(jakarta.servlet.ServletContext servletContext) {
        return new WebSocketRegistrar(servletContext);
    }

    static final class WebSocketRegistrar {
        WebSocketRegistrar(jakarta.servlet.ServletContext servletContext) {
            // Register our @ServerEndpoint on Tomcat's ServerContainer when available (mock tests may omit it).
            if (servletContext.getAttribute(ServerContainer.class.getName()) instanceof ServerContainer container) {
                try {
                    container.setDefaultMaxTextMessageBufferSize(64 * 1024);
                    container.addEndpoint(RoomSocket.class);
                } catch (Exception ignored) {
                    // Already registered on restart/dev reload.
                }
            }
        }
    }
}
