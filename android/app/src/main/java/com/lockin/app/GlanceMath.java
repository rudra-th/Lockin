package com.lockin.app;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Date and target arithmetic for the home-screen surfaces, done at draw time.
 *
 * The snapshot only carries facts — a day key, an exam date, per-weekday
 * targets — so a widget must never print a number the app computed once. These
 * helpers are deliberately pure: no Context, no preferences, no clock of their
 * own, which also makes them unit-testable.
 *
 * Local dates are compared as "epoch days" (days since 1970-01-01 in the
 * proleptic Gregorian calendar), which is DST-proof: adding a day never adds
 * or loses an hour.
 */
final class GlanceMath {

    private GlanceMath() {}

    /* ---------- local date keys ---------- */

    static String todayKey(long now) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        return key(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    static String key(int year, int month, int day) {
        return String.format(Locale.US, "%04d-%02d-%02d", year, month, day);
    }

    /** Whole days from today to `day`; negative once it has passed. */
    static int daysUntil(String day, long now) {
        Integer target = epochDay(day);
        if (target == null) return -1;
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        long today = epochDay(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
        long diff = target - today;
        if (diff > Integer.MAX_VALUE) return Integer.MAX_VALUE;
        if (diff < Integer.MIN_VALUE) return Integer.MIN_VALUE;
        return (int) diff;
    }

    static boolean isToday(String day, long now) {
        return day != null && day.equals(todayKey(now));
    }

    /** 0=Sunday … 6=Saturday, or -1 for an unusable key. */
    static int weekday(String day) {
        Integer epoch = epochDay(day);
        if (epoch == null) return -1;
        /* 1970-01-01 was a Thursday. */
        return (int) Math.floorMod(epoch + 4L, 7L);
    }

    /** Shift a day key by whole days; the key itself when it cannot be parsed. */
    static String shift(String day, int days) {
        Integer epoch = epochDay(day);
        if (epoch == null) return "";
        return keyFromEpoch(epoch + days);
    }

    /** "HH:mm" in the device's timezone. */
    static String clock(long at) {
        return new SimpleDateFormat("HH:mm", Locale.US).format(new Date(at));
    }

    /** The target for `day`, from the seven weekday numbers in the snapshot. */
    static int goalFor(String day, int[] goalWeek, int fallback) {
        if (goalWeek == null || goalWeek.length != 7) return fallback;
        int w = weekday(day);
        if (w < 0) return fallback;
        return goalWeek[w] > 0 ? goalWeek[w] : fallback;
    }

    /* ---------- epoch days (Howard Hinnant's civil-from-days, inverted) ---------- */

    static Integer epochDay(String day) {
        if (day == null) return null;
        String[] parts = day.split("-");
        if (parts.length != 3) return null;
        try {
            int y = Integer.parseInt(parts[0]);
            int m = Integer.parseInt(parts[1]);
            int d = Integer.parseInt(parts[2]);
            if (m < 1 || m > 12 || d < 1 || d > 31) return null;
            long epoch = epochDay(y, m, d);
            if (epoch > Integer.MAX_VALUE || epoch < Integer.MIN_VALUE) return null;
            return (int) epoch;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    static long epochDay(int year, int month, int day) {
        long y = year - (month <= 2 ? 1 : 0);
        long era = (y >= 0 ? y : y - 399) / 400;
        long yoe = y - era * 400;
        long doy = (153L * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1;
        long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        return era * 146097 + doe - 719468;
    }

    private static String keyFromEpoch(long epoch) {
        long z = epoch + 719468;
        long era = (z >= 0 ? z : z - 146096) / 146097;
        long doe = z - era * 146097;
        long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        long y = yoe + era * 400;
        long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        long mp = (5 * doy + 2) / 153;
        long d = doy - (153 * mp + 2) / 5 + 1;
        long m = mp + (mp < 10 ? 3 : -9);
        return key((int) (y + (m <= 2 ? 1 : 0)), (int) m, (int) d);
    }
}
