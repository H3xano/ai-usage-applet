const Applet = imports.ui.applet;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const St = imports.gi.St;
const Soup = imports.gi.Soup;
const GLib = imports.gi.GLib;

const { provider } = require('./providers/claude');
const { formatPanelText, worstSeverity, formatCountdown } = require('./lib/format');
const { colorForPercent } = require('./lib/theme');
const { createHttpClient } = require('./lib/http');

const CACHE_DIR = GLib.build_filenamev([GLib.get_home_dir(), '.cache', 'ai-usage-applet']);
const CREDENTIALS_PATH = GLib.build_filenamev([GLib.get_home_dir(), '.claude', '.credentials.json']);
const LOCK_PATH = GLib.build_filenamev([CACHE_DIR, 'refresh.lock']);

const PROVIDERS = [provider];

class AiUsageApplet extends Applet.TextIconApplet {
  constructor(orientation, panelHeight, instanceId) {
    super(orientation, panelHeight, instanceId);

    this.set_applet_icon_symbolic_name('network-transmit-receive-symbolic');
    this.set_applet_label('–');

    this.httpClient = createHttpClient(Soup);
    this.menuManager = new PopupMenu.PopupMenuManager(this);
    this.menu = new Applet.AppletPopupMenu(this, orientation);
    this.menuManager.addMenu(this.menu);

    this._pollSeconds = 300;
    this._lastResults = [];

    // Ensure the cache directory exists before the first poll so acquireLock()
    // doesn't fail (indistinguishable from "lock held") simply because its
    // parent directory hasn't been created yet on a fresh install.
    try {
      GLib.mkdir_with_parents(CACHE_DIR, 0o700);
    } catch (e) {
      global.logError('ai-usage-applet: failed to create cache dir: ' + e);
    }

    // Kick off the first poll and the recurring timer unconditionally, before
    // wiring up settings. If the settings API below throws (its exact
    // signature is unverified against a live Cinnamon session — see NOTE),
    // the applet still polls at the default interval instead of polling once
    // and freezing forever.
    this._poll().catch((e) => global.logError('ai-usage-applet: initial poll failed: ' + e));
    this._restartTimer();

    // Bind the "poll-interval" setting from settings-schema.json to this._pollSeconds.
    // NOTE: bindProperty's exact signature (argument order, whether a callback and/or a
    // pspec-like final arg is required) is inferred from the conventional Cinnamon
    // AppletSettings pattern and has NOT been verified against a live Cinnamon session.
    // If it throws, we log and fall back to the default 300s poll interval rather than
    // letting the exception propagate out of the constructor.
    try {
      this.settings = new Settings.AppletSettings(this, 'ai-usage@local', instanceId);
      this.settings.bindProperty(
        Settings.BindingDirection.IN,
        'poll-interval',
        '_pollSeconds',
        () => this._restartTimer(),
        null
      );
    } catch (e) {
      global.logError('ai-usage-applet: settings binding failed, falling back to default poll interval: ' + e);
      this.settings = null;
    }
  }

  _restartTimer() {
    if (this._timeoutId) {
      GLib.source_remove(this._timeoutId);
      this._timeoutId = null;
    }
    this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this._pollSeconds, () => {
      this._poll().catch((e) => global.logError('ai-usage-applet: poll failed: ' + e));
      return GLib.SOURCE_CONTINUE;
    });
  }

  async _poll(force = false) {
    const now = Date.now();
    const settled = await Promise.allSettled(
      PROVIDERS.map((p) =>
        p.fetchUsage({
          credentialsPath: CREDENTIALS_PATH,
          lockPath: LOCK_PATH,
          cachePath: GLib.build_filenamev([CACHE_DIR, `usage-${p.id}.json`]),
          httpClient: this.httpClient,
          now,
          force,
        })
      )
    );
    const results = settled.map((s) =>
      s.status === 'fulfilled' ? s.value : { ok: false, stale: false, error: 'network_error' }
    );
    this._lastResults = results;
    this._render(now);
  }

  _render(now) {
    const claudeResult = this._lastResults[0] || null;
    this.set_applet_label(formatPanelText(claudeResult, now));

    const severity = worstSeverity(this._lastResults);
    this.set_applet_icon_symbolic_name(
      severity === 'critical'
        ? 'dialog-warning-symbolic'
        : severity === 'warning'
          ? 'dialog-information-symbolic'
          : 'network-transmit-receive-symbolic'
    );

    // Rebuilding the menu (removeAll + re-adding items) tears down and
    // recreates the widget tree PopupMenu is currently laying out. Doing
    // that synchronously from within a menu item's own "activate" handler
    // (e.g. "Refresh now" triggering a poll that re-renders while the menu
    // is still mid-click) corrupts Clutter/St's actor tree -- observed live
    // as repeated "st_widget_get_theme_node called on the widget ... which
    // is not in the stage" / "clutter_actor_set_child_below_sibling:
    // assertion 'child->priv->parent == self' failed" errors. Deferring the
    // rebuild to the next idle tick lets the current event (menu open,
    // item click) finish unwinding first.
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      this.menu.removeAll();
      PROVIDERS.forEach((p, i) => {
        this._renderProviderSection(p, this._lastResults[i], now);
      });

      const refreshItem = new PopupMenu.PopupMenuItem('Refresh now');
      refreshItem.connect('activate', () => {
        this._poll(true).catch((e) => global.logError('ai-usage-applet: manual refresh failed: ' + e));
      });
      this.menu.addMenuItem(refreshItem);
      return GLib.SOURCE_REMOVE;
    });
  }

  _renderProviderSection(p, result, now) {
    const header = new PopupMenu.PopupMenuItem(p.label, { reactive: false });
    this.menu.addMenuItem(header);

    if (!result || !result.ok) {
      const reason = (result && result.error) || 'not_connected';
      const item = new PopupMenu.PopupMenuItem(`Unavailable: ${reason}`, { reactive: false });
      this.menu.addMenuItem(item);
      return;
    }

    if (result.stale) {
      const staleText = result.error
        ? `Stale data: last refresh failed (${result.error})`
        : '(showing cached data)';
      const staleItem = new PopupMenu.PopupMenuItem(staleText, { reactive: false });
      this.menu.addMenuItem(staleItem);
    }

    this._addGauge('Session', result.session, now);
    this._addGauge('Weekly', result.weekly, now);
    (result.perModel || []).forEach((m) => this._addGauge(m.name, m, now));

    if (result.spending) {
      const s = result.spending;
      const text = `Spend: $${s.monthlySpend ?? '?'} / cap $${s.monthlyCap ?? '?'} (balance $${s.prepaidBalance ?? '?'})`;
      this.menu.addMenuItem(new PopupMenu.PopupMenuItem(text, { reactive: false }));
    }
  }

  _addGauge(label, gauge, now) {
    if (!gauge) return;
    const box = new St.BoxLayout({ vertical: false, style_class: 'ai-usage-gauge-row' });

    const barBg = new St.Bin({
      style: 'width: 100px; height: 8px; background-color: #555;',
      x_fill: false,
      x_align: St.Align.START,
    });
    const pct = Math.max(0, Math.min(100, gauge.percent));
    const roundedPct = Math.round(pct);
    const barFg = new St.Bin({
      style: `width: ${roundedPct}px; height: 8px; background-color: ${colorForPercent(pct)};`,
    });
    barBg.set_child(barFg);

    const countdown = formatCountdown(gauge.resetAt, now);
    const text = new St.Label({
      text: `${label}: ${roundedPct}%${countdown ? ' · ' + countdown : ''}`,
    });

    box.add(text);
    box.add(barBg);

    const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
    item.addActor(box);
    this.menu.addMenuItem(item);
  }

  on_applet_clicked() {
    this.menu.toggle();
  }

  on_applet_removed_from_panel() {
    if (this._timeoutId) {
      GLib.source_remove(this._timeoutId);
      this._timeoutId = null;
    }
    if (this.settings) {
      this.settings.finalize();
    }
    if (this.menu) {
      this.menu.destroy();
    }
  }
}

function main(metadata, orientation, panelHeight, instanceId) {
  return new AiUsageApplet(orientation, panelHeight, instanceId);
}
