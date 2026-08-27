const Applet = imports.ui.applet;
const PopupMenu = imports.ui.popupMenu;
const Settings = imports.ui.settings;
const St = imports.gi.St;
const Soup = imports.gi.Soup;
const GLib = imports.gi.GLib;

const Me = imports.ui.appletManager.applets['ai-usage@local'];
const { provider } = Me.providers.claude;
const { formatPanelText, worstSeverity } = Me.lib.format;
const { colorForPercent } = Me.lib.theme;
const { createHttpClient } = Me.lib.http;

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
    this.menu = new PopupMenu.PopupMenu(this.actor, orientation);
    this.menuManager = new PopupMenu.PopupMenuManager(this);
    this.menuManager.addMenu(this.menu);

    this._pollSeconds = 300;
    this._lastResults = [];

    // Bind the "poll-interval" setting from settings-schema.json to this._pollSeconds.
    // NOTE: bindProperty's exact signature (argument order, whether a callback and/or a
    // pspec-like final arg is required) is inferred from the conventional Cinnamon
    // AppletSettings pattern and has NOT been verified against a live Cinnamon session —
    // see the applet-import risk note below for the same category of caveat.
    this.settings = new Settings.AppletSettings(this, 'ai-usage@local', instanceId);
    this.settings.bindProperty(
      Settings.BindingDirection.IN,
      'poll-interval',
      '_pollSeconds',
      () => this._restartTimer(),
      null
    );

    this._poll().catch((e) => global.logError('ai-usage-applet: initial poll failed: ' + e));
    this._restartTimer();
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

  async _poll() {
    const now = Date.now();
    const results = await Promise.all(
      PROVIDERS.map((p) =>
        p.fetchUsage({
          credentialsPath: CREDENTIALS_PATH,
          lockPath: LOCK_PATH,
          cachePath: GLib.build_filenamev([CACHE_DIR, `usage-${p.id}.json`]),
          httpClient: this.httpClient,
          now,
        })
      )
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

    this.menu.removeAll();
    PROVIDERS.forEach((p, i) => {
      this._renderProviderSection(p, this._lastResults[i], now);
    });

    const refreshItem = new PopupMenu.PopupMenuItem('Refresh now');
    refreshItem.connect('activate', () => {
      this._poll().catch((e) => global.logError('ai-usage-applet: manual refresh failed: ' + e));
    });
    this.menu.addMenuItem(refreshItem);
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
      const staleItem = new PopupMenu.PopupMenuItem('(showing cached data)', { reactive: false });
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

    const barBg = new St.Bin({ style: 'width: 100px; height: 8px; background-color: #555;' });
    const pct = Math.max(0, Math.min(100, gauge.percent));
    const barFg = new St.Bin({
      style: `width: ${pct}px; height: 8px; background-color: ${colorForPercent(pct)};`,
    });
    barBg.set_child(barFg);

    const text = new St.Label({ text: `${label}: ${Math.round(pct)}%` });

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
    }
  }
}

function main(metadata, orientation, panelHeight, instanceId) {
  return new AiUsageApplet(orientation, panelHeight, instanceId);
}
