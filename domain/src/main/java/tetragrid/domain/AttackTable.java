package tetragrid.domain;

/**
 * Attack & scoring calculator (T-Spins, Combo table, All Clear).
 */
public final class AttackTable {
    private static final int[] BASE_SCORE = {0, 100, 300, 500, 800};
    private static final int[] TSPIN_SCORE = {400, 800, 1200, 1600};
    private static final int[] MINI_SCORE = {100, 200, 400};

    private AttackTable() {}

    public enum SpinType { NONE, MINI, FULL }

    public record ClearResult(
            int lines,
            SpinType spin,
            int combo,
            boolean allClear,
            int attack,
            int score,
            String label
    ) {}

    public static ClearResult compute(
            int lines,
            SpinType spin,
            int previousCombo,
            boolean allClear,
            int level,
            double garbageMultiplier
    ) {
        if (lines <= 0) {
            int score = 0;
            String label = "";
            if (spin == SpinType.FULL) {
                score = TSPIN_SCORE[0] * level;
                label = "T-SPIN";
            } else if (spin == SpinType.MINI) {
                score = MINI_SCORE[0] * level;
                label = "T-SPIN MINI";
            }
            return new ClearResult(0, spin, 0, false, 0, score, label);
        }

        int combo = previousCombo + 1;
        int baseAttack;
        int score;
        String label;
        if (spin == SpinType.FULL) {
            baseAttack = switch (lines) {
                case 1 -> 2;
                case 2 -> 4;
                case 3 -> 6;
                default -> 0;
            };
            score = TSPIN_SCORE[Math.min(lines, 3)] * level;
            label = switch (lines) {
                case 1 -> "T-SPIN SINGLE";
                case 2 -> "T-SPIN DOUBLE";
                default -> "T-SPIN TRIPLE";
            };
        } else if (spin == SpinType.MINI) {
            baseAttack = lines == 2 ? 1 : 0;
            score = MINI_SCORE[Math.min(lines, 2)] * level;
            label = lines == 2 ? "T-SPIN MINI DOUBLE" : "T-SPIN MINI SINGLE";
        } else {
            baseAttack = switch (lines) {
                case 2 -> 1;
                case 3 -> 2;
                case 4 -> 4;
                default -> 0;
            };
            score = BASE_SCORE[Math.min(lines, 4)] * level;
            label = switch (lines) {
                case 1 -> "SINGLE";
                case 2 -> "DOUBLE";
                case 3 -> "TRIPLE";
                default -> "QUAD";
            };
        }

        int totalAttack = comboBonus(combo, baseAttack);
        if (allClear) {
            totalAttack += 10;
            score += 3500 * level;
            label = "ALL CLEAR";
        }
        if (combo > 1) {
            score += 50 * (combo - 1) * level;
        }
        int scaled = (int) Math.floor(totalAttack * garbageMultiplier);
        return new ClearResult(lines, spin, combo, allClear, scaled, score, label);
    }

    public static int comboBonus(int combo, int baseAttack) {
        if (combo <= 1) return baseAttack;
        int flat = combo <= 2 ? 0 : combo <= 4 ? 1 : combo <= 6 ? 2 : combo <= 8 ? 3 : combo <= 11 ? 4 : 5;
        if (baseAttack == 0) {
            return combo >= 3 ? (int) Math.floor(Math.log1p(combo) * 1.25) : 0;
        }
        return (int) Math.floor(baseAttack * (1.0 + 0.25 * (combo - 1))) + flat;
    }
}
