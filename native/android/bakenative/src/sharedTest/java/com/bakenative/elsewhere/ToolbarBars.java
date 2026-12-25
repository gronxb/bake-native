package com.bakenative.elsewhere;

/**
 * An action bar as AppCompat gives it for `setSupportActionBar(toolbar)`: the class is not public, its methods are.
 * In a package of its own, because the host may call anything in its own package.
 */
public final class ToolbarBars {
    private ToolbarBars() {}

    public abstract static class Bar {
        public abstract boolean isShowing();
    }

    public static Object of(boolean shows) {
        return new ToolbarBar(shows);
    }
}

class ToolbarBar extends ToolbarBars.Bar {
    private final boolean shows;

    ToolbarBar(boolean shows) {
        this.shows = shows;
    }

    @Override
    public boolean isShowing() {
        return shows;
    }
}
