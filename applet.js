const Applet = imports.ui.applet;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const St = imports.gi.St;
const Soup = imports.gi.Soup;
const GLib = imports.gi.GLib;

const { provider: claudeProvider } = require('./providers/claude');
const { provider: antigravityProvider } = require('./providers/antigravity');
const { runUsage } = require('./lib/agy');
const {
  formatPanelText,
  worstSeverity,
  formatCountdown,
  formatRelativeTime,
  formatTooltip,
} = require('./lib/format');
const { colorForPercent } = require('./lib/theme');
const { createHttpClient } = require('./lib/http');

const UUID = 'ai-usage@h3xano';
const CACHE_DIR = GLib.build_filenamev([GLib.get_home_dir(), '.cache', 'ai-usage-applet']);
const DEFAULT_CREDENTIALS_PATH = GLib.build_filenamev([GLib.get_home_dir(), '.claude', '.credentials.json']);
const LOCK_PATH = GLib.build_filenamev([CACHE_DIR, 'refresh.lock']);
const THROTTLE_PATH = GLib.build_filenamev([CACHE_DIR, 'last-call.json']);

// Cinnamon appends each xlet's icons/ dir to the GTK icon theme search path,
// so a bundled "ai-usage-symbolic.svg" resolves by name like any themed icon.
const ICON_NAME = 'ai-usage';

const ALL_PROVIDERS = { claude: claudeProvider, antigravity: antigravityProvider };

const BAR_WIDTH_PX = 220;
const SEVERITY_COLOR = {
  warning: colorForPercent(75),
  critical: colorForPercent(90),
};

const PLAN_LABEL = {
  pro: 'Pro',
  max: 'Max',
  team: 'Team',
  enterprise: 'Enterprise',
  free: 'Free',
};

function titleCase(s) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

class AiUsageApplet extends Applet.TextIconApplet {
  constructor(orientation, panelHeight, instanceId) {
    super(orientation, panelHeight, instanceId);

    this.set_applet_icon_symbolic_name(ICON_NAME);
    this.set_applet_label('–');

    this.httpClient = createHttpClient(Soup);
    this.menuManager = new PopupMenu.PopupMenuManager(this);
    this.menu = new Applet.AppletPopupMenu(this, orientation);
    this.menuManager.addMenu(this.menu);

    this._pollSeconds = 300;
    this._credentialsPath = '';
    this._providerId = 'claude';
    this._agyPath = '';
    this._providers = [ALL_PROVIDERS.claude];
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
    // wiring up settings. If the settings API below throws, the applet still
    // polls at the default interval instead of polling once and freezing
    // forever.
    this._poll().catch((e) => global.logError('ai-usage-applet: initial poll failed: ' + e));
    this._restartTimer();

    try {
      this.settings = new Settings.AppletSettings(this, UUID, instanceId);
      this.settings.bindProperty(
        Settings.BindingDirection.IN,
        'poll-interval',
        '_pollSeconds',
        () => this._restartTimer(),
        null
      );
      this.settings.bindProperty(
        Settings.BindingDirection.IN,
        'credentials-path',
        '_credentialsPath',
        () => this._poll(true).catch((e) => global.logError('ai-usage-applet: poll after path change failed: ' + e)),
        null
      );
      this.settings.bindProperty(
        Settings.BindingDirection.IN,
        'provider',
        '_providerId',
        () => {
          this._providers = [ALL_PROVIDERS[this._providerId] || ALL_PROVIDERS.claude];
          this._poll(true).catch((e) =>
            global.logError('ai-usage-applet: poll after provider change failed: ' + e)
          );
        },
        null
      );
      this.settings.bindProperty(
        Settings.BindingDirection.IN,
        'agy-path',
        '_agyPath',
        () =>
          this._poll(true).catch((e) =>
            global.logError('ai-usage-applet: poll after agy-path change failed: ' + e)
          ),
        null
      );
    } catch (e) {
      global.logError('ai-usage-applet: settings binding failed, falling back to default poll interval: ' + e);
      this.settings = null;
    }

    // bindProperty sets the field but does not fire the callback, so sync the
    // active provider list from the stored setting. Re-poll only if it isn't
    // the default 'claude' the initial _poll() above already used.
    this._providers = [ALL_PROVIDERS[this._providerId] || ALL_PROVIDERS.claude];
    if (this._providerId !== 'claude') {
      this._poll(true).catch((e) =>
        global.logError('ai-usage-applet: initial provider poll failed: ' + e)
      );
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

  _depsFor(p, now, force) {
    const cachePath = GLib.build_filenamev([CACHE_DIR, `usage-${p.id}.json`]);
    if (p.id === 'antigravity') {
      return {
        now,
        force,
        cachePath,
        runUsage: () => runUsage({ agyPath: this._agyPath, timeoutMs: 30000 }),
      };
    }
    const credentialsPath =
      this._credentialsPath && this._credentialsPath.trim()
        ? this._credentialsPath.trim()
        : DEFAULT_CREDENTIALS_PATH;
    return {
      credentialsPath,
      lockPath: LOCK_PATH,
      throttlePath: THROTTLE_PATH,
      cachePath,
      httpClient: this.httpClient,
      now,
      force,
    };
  }

  async _poll(force = false) {
    const now = Date.now();
    const settled = await Promise.allSettled(
      this._providers.map((p) => p.fetchUsage(this._depsFor(p, now, force)))
    );
    const results = settled.map((s) =>
      s.status === 'fulfilled' ? s.value : { ok: false, stale: false, error: 'network_error' }
    );
    this._lastResults = results;
    this._render(now);
  }

  _render(now) {
    const result = this._lastResults[0] || null;
    this.set_applet_label(formatPanelText(result, now));

    const severity = worstSeverity(this._lastResults);
    this._applet_label.style = SEVERITY_COLOR[severity] ? `color: ${SEVERITY_COLOR[severity]};` : '';

    this.set_applet_tooltip(formatTooltip(result, now, this._providers[0].label));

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
      this._providers.forEach((p, i) => {
        this._renderProviderSection(p, this._lastResults[i], now);
      });

      this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      const refreshItem = new PopupMenu.PopupMenuItem('⟳  Refresh now');
      refreshItem.connect('activate', () => {
        this._poll(true).catch((e) => global.logError('ai-usage-applet: manual refresh failed: ' + e));
      });
      this.menu.addMenuItem(refreshItem);
      return GLib.SOURCE_REMOVE;
    });
  }

  _renderProviderSection(p, result, now) {
    const planText = result && result.plan ? PLAN_LABEL[result.plan] || titleCase(result.plan) : null;
    this._addHeaderRow(p.label, planText);

    if (!result || !result.ok) {
      const reason = (result && result.error) || 'not_connected';
      this._addTextRow(`Unavailable: ${titleCase(reason)}`, 'color: #999;');
      return;
    }

    if (result.stale) {
      const staleText = result.error
        ? `Stale data: last refresh failed (${titleCase(result.error)})`
        : '(showing cached data)';
      this._addTextRow(staleText, 'color: #cc9c4a; font-size: 0.9em;');
    }

    this._addGauge('Session', result.session, now);
    this._addGauge('Weekly', result.weekly, now);
    (result.perModel || []).forEach((m) => this._addGauge(titleCase(m.name), m, now));

    if (result.spending) {
      this._addSpendBlock(result.spending);
    }

    const updated = formatRelativeTime(result.fetchedAt, now);
    if (updated) {
      this._addTextRow(`Updated ${updated}`, 'color: #888; font-size: 0.85em; padding-top: 2px;');
    }
  }

  _addHeaderRow(label, planText) {
    const box = new St.BoxLayout({ vertical: false, style: 'spacing: 6px; padding: 4px 6px 2px 6px;' });
    const sparkle = new St.Label({ text: '✦', style: 'font-size: 1.05em; color: #d9a441;' });
    const name = new St.Label({
      text: label,
      x_expand: true,
      style: 'font-weight: bold; font-size: 1.05em;',
    });
    box.add(sparkle);
    box.add(name);
    if (planText) {
      box.add(new St.Label({ text: planText, style: 'color: #999; font-size: 0.9em;' }));
    }
    const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
    item.addActor(box);
    this.menu.addMenuItem(item);
  }

  _addTextRow(text, style) {
    const label = new St.Label({ text, style: `padding: 2px 6px; ${style || ''}` });
    const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
    item.addActor(label);
    this.menu.addMenuItem(item);
  }

  _addBarRow(pct, color) {
    const clamped = Math.max(0, Math.min(100, pct));
    const fgWidth = Math.round((clamped / 100) * BAR_WIDTH_PX);
    const barBg = new St.Bin({
      style: `width: ${BAR_WIDTH_PX}px; height: 7px; border-radius: 4px; background-color: rgba(128,128,128,0.25); margin: 2px 6px 6px 6px;`,
      x_fill: false,
      x_align: St.Align.START,
    });
    const barFg = new St.Bin({
      style: `width: ${fgWidth}px; height: 7px; border-radius: 4px; background-color: ${color};`,
    });
    barBg.set_child(barFg);
    const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
    item.addActor(barBg);
    this.menu.addMenuItem(item);
  }

  _addGauge(label, gauge, now) {
    if (!gauge) return;
    const pct = Math.max(0, Math.min(100, gauge.percent));
    const roundedPct = Math.round(pct);
    const countdown = formatCountdown(gauge.resetAt, now);

    const row = new St.BoxLayout({ vertical: false, style: 'spacing: 6px; padding: 0 6px;' });
    row.add(new St.Label({ text: label, x_expand: true, style: 'font-weight: 600;' }));
    const valueText = `${roundedPct}%${countdown ? ' · resets ' + countdown : ''}${gauge.active ? '  (binding)' : ''}`;
    row.add(new St.Label({ text: valueText, style: 'color: #b0b0b0; font-size: 0.92em;' }));
    const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
    item.addActor(row);
    this.menu.addMenuItem(item);

    this._addBarRow(pct, colorForPercent(pct));
  }

  _addSpendBlock(s) {
    const row = new St.BoxLayout({ vertical: false, style: 'spacing: 6px; padding: 0 6px;' });
    row.add(new St.Label({ text: 'Extra usage', x_expand: true, style: 'font-weight: 600;' }));
    const fmt = (n) => (typeof n === 'number' ? n.toFixed(2) : '?');
    const balanceText = s.prepaidBalance != null ? ` · balance $${fmt(s.prepaidBalance)}` : '';
    row.add(
      new St.Label({
        text: `$${fmt(s.monthlySpend)} / $${fmt(s.monthlyCap)} cap${balanceText}`,
        style: 'color: #b0b0b0; font-size: 0.92em;',
      })
    );
    const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
    item.addActor(row);
    this.menu.addMenuItem(item);

    const pct = s.monthlyCap ? Math.min(100, ((s.monthlySpend ?? 0) / s.monthlyCap) * 100) : 0;
    this._addBarRow(pct, colorForPercent(pct));

    if (s.enabled === false) {
      const why = s.disabledReason ? ` (${titleCase(s.disabledReason)})` : '';
      this._addTextRow(`⚠ Extra usage disabled${why}`, 'color: #cc9c4a; font-size: 0.88em;');
    } else if (s.disabledReason) {
      this._addTextRow(`⚠ Spending paused (${titleCase(s.disabledReason)})`, 'color: #cc9c4a; font-size: 0.88em;');
    }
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
