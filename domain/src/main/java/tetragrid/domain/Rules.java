package tetragrid.domain;

import java.util.Locale;
import java.util.Set;

/**
 * Configurable match rules modeled after TETR.IO custom room options.
 */
public record Rules(
        int firstTo,
        double gravity,
        int lockDelayMs,
        double garbageMultiplier,
        int garbageCap,
        boolean allowHold,
        boolean allow180,
        boolean allowHardDrop,
        boolean publicRoom,
        String mode
) {
    public static final Set<String> ROOM_MODES = Set.of("VERSUS", "SAND");

    public Rules(
            int firstTo,
            double gravity,
            int lockDelayMs,
            double garbageMultiplier,
            int garbageCap,
            boolean allowHold,
            boolean allow180,
            boolean allowHardDrop,
            boolean publicRoom
    ) {
        this(firstTo, gravity, lockDelayMs, garbageMultiplier, garbageCap,
                allowHold, allow180, allowHardDrop, publicRoom, "VERSUS");
    }

    public Rules {
        mode = mode == null || mode.isBlank() ? "VERSUS" : mode.trim().toUpperCase(Locale.ROOT);
    }

    public static Rules defaults() {
        return new Rules(3, 1.0, 500, 1.0, 8, true, true, true, true, "VERSUS");
    }

    public Rules validated() {
        if (firstTo < 1 || firstTo > 21) throw new IllegalArgumentException("firstTo must be 1..21");
        if (!Double.isFinite(gravity) || gravity < 0.0 || gravity > 20.0) throw new IllegalArgumentException("gravity must be 0..20");
        if (lockDelayMs < 100 || lockDelayMs > 3000) throw new IllegalArgumentException("lockDelayMs must be 100..3000");
        if (!Double.isFinite(garbageMultiplier) || garbageMultiplier < 0.0 || garbageMultiplier > 5.0) {
            throw new IllegalArgumentException("garbageMultiplier must be 0..5");
        }
        if (garbageCap < 1 || garbageCap > 40) throw new IllegalArgumentException("garbageCap must be 1..40");
        if (!ROOM_MODES.contains(mode)) throw new IllegalArgumentException("Unknown room mode: " + mode);
        return this;
    }
}
