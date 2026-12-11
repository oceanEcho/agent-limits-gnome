import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import type { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { alertsFromSession, saveAlerts, type Alert, type AlertTracker } from './core/alerts.js';
import { configDir, loadProviders } from './core/config.js';
import { formatPercent, formatReset, levelOf, panelSegment, type PanelPart, type Thresholds } from './core/format.js';
import { formatPace, paceOf } from './core/pace.js';
import { Poller } from './core/poller.js';
import type { AgentId, AgentState, LimitWindow } from './core/types.js';
import type { AppInstance, Host } from './host.js';
import { GioContext } from './io/gio.js';
import { watchDirectory, type Watch } from './io/watch.js';
import { providers } from './providers/index.js';
import { ringIcon } from './ui/ringIcon.js';
import { Stylesheets } from './ui/stylesheets.js';
import { HoverTooltip } from './ui/tooltip.js';

/** Must match `.agent-limits-bar` width in app.css. */
const BAR_WIDTH_PX = 280;
/** Opening the menu refreshes data older than this. */
const MENU_REFRESH_AGE_MS = 30_000;
const CONFIG_DEBOUNCE_MS = 300;
const USER_STYLESHEET = 'style.css';

function timeOf(ms: number): string {
    return GLib.DateTime.new_from_unix_local(Math.floor(ms / 1000))?.format('%H:%M') ?? '';
}

/**
 * The loader's session bag when this build of the loader is running. Until the
 * next login the previous loader is still in memory and does not pass one;
 * the Extension instance itself survives disable/enable, so the bag lives on it.
 */
function sessionBag(extension: Extension, host: Host): Record<string, unknown> {
    if (host.session)
        return host.session;
    const carrier = extension as Extension & { agentLimitsSession?: Record<string, unknown> };
    if (!carrier.agentLimitsSession)
        carrier.agentLimitsSession = {};
    return carrier.agentLimitsSession;
}

/** Called by the loader (extension.js) on enable and after every change of this file. */
export function start(extension: Extension, host: Host): AppInstance {
    return new LimitsIndicator(extension, host);
}

class LimitsIndicator implements AppInstance {
    private button?: PanelMenu.Button;
    private box!: St.BoxLayout;
    private settings!: Gio.Settings;
    private settingsIds: number[] = [];
    private stylesheets?: Stylesheets;
    private configWatch?: Watch;
    private pendingRefresh = false;
    private ctx = new GioContext();
    private poller = new Poller();
    private tooltip = new HoverTooltip();
    private loggedFailures = new Map<AgentId, string>();
    private loggedConfigErrors = '';
    private session: Record<string, unknown>;
    private alerts: AlertTracker;
    /** Titles notified by this instance. The headless Shell test reads them from the state file. */
    private alertTitles: string[] = [];
    private source: MessageTray.Source | null = null;
    private states: AgentState[] = [];
    private timerId: number | null = null;
    private busy = false;
    private destroyed = false;
    private lastPoll = 0;

    constructor(private extension: Extension, private host: Host) {
        this.session = sessionBag(extension, host);
        this.alerts = alertsFromSession(this.session);
        try {
            this.init();
        } catch (e) {
            this.destroy();
            throw e;
        }
    }

    private init(): void {
        const extension = this.extension;
        const config = this.configDir;
        this.stylesheets = new Stylesheets([
            Gio.File.new_for_path(`${extension.path}/app.css`),
            Gio.File.new_for_path(`${config}/${USER_STYLESHEET}`),
        ]);
        GLib.mkdir_with_parents(config, 0o700);
        this.configWatch = watchDirectory(config, CONFIG_DEBOUNCE_MS, names => this.onConfigChanged(names));

        this.settings = extension.getSettings();
        this.button = new PanelMenu.Button(0.5, extension.metadata.name, false);
        this.box = new St.BoxLayout({ style_class: 'agent-limits-panel', y_align: Clutter.ActorAlign.CENTER });
        this.button.add_child(this.box);
        Main.panel.addToStatusArea(extension.uuid, this.button);

        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this.tooltip.hide();
            if (open && Date.now() - this.lastPoll > MENU_REFRESH_AGE_MS)
                void this.refresh();
            return undefined;
        });
        this.settingsIds = [
            this.settings.connect('changed::refresh-interval', () => this.schedule()),
            this.settings.connect('changed::disabled-agents', () => void this.refresh()),
            this.settings.connect('changed::warn-threshold', () => this.render()),
            this.settings.connect('changed::crit-threshold', () => this.render()),
            this.settings.connect('changed::panel-style', () => this.renderPanel()),
            this.settings.connect('changed::show-ring-numbers', () => this.renderPanel()),
        ];

        this.render();
        this.schedule();
        void this.refresh();
    }

    private get configDir(): string {
        return configDir(this.ctx.home, this.ctx.env('XDG_CONFIG_HOME'));
    }

    private get menu(): PopupMenu.PopupMenu {
        return this.button!.menu as PopupMenu.PopupMenu;
    }

    private onConfigChanged(names: Set<string>): void {
        if (this.destroyed)
            return;
        console.log(`[agent-limits] config changed: ${[...names].sort().join(', ')}`);
        // The directory's own name means it was removed or created again: files may have changed unreported.
        if (names.has(USER_STYLESHEET) || names.has(GLib.path_get_basename(this.configDir)))
            this.stylesheets?.reload();
        if ([...names].some(name => name !== USER_STYLESHEET))
            void this.refresh();
        else
            this.writeState();
    }

    /** For tests: when AGENT_LIMITS_STATE_FILE is set, mirrors what the panel shows into that file. */
    private writeState(): void {
        const path = GLib.getenv('AGENT_LIMITS_STATE_FILE');
        if (!path)
            return;
        const state = {
            version: this.host.version,
            stylesheets: this.stylesheets?.active ?? [],
            agents: this.states.map(s => ({
                id: s.agent,
                text: panelSegment(s, this.thresholds).parts.map(p => p.text).join(' '),
                failure: s.failure?.kind ?? null,
            })),
            alerts: this.alertTitles,
        };
        try {
            GLib.file_set_contents(path, JSON.stringify(state));
        } catch (e) {
            console.error(`[agent-limits] cannot write ${path}: ${e}`);
        }
    }

    private get thresholds(): Thresholds {
        return { warn: this.settings.get_uint('warn-threshold'), crit: this.settings.get_uint('crit-threshold') };
    }

    private schedule(): void {
        if (this.timerId !== null)
            GLib.source_remove(this.timerId);
        const interval = Math.max(30, this.settings.get_uint('refresh-interval'));
        this.timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            void this.refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    async refresh(): Promise<void> {
        if (this.destroyed)
            return;
        if (this.busy) {
            this.pendingRefresh = true;
            return;
        }
        this.busy = true;
        try {
            const { providers: all, errors } = await loadProviders(this.ctx, providers);
            this.logConfigErrors(errors);
            const disabled = new Set(this.settings.get_strv('disabled-agents'));
            const states = await this.poller.poll(this.ctx, all.filter(p => !disabled.has(p.id)));
            if (this.destroyed)
                return;
            this.logFailureChanges(states);
            this.states = states;
            this.lastPoll = Date.now();
            const alerts = this.alerts.update(states, this.thresholds, this.lastPoll);
            this.persistAlerts();
            if (this.settings.get_boolean('notifications'))
                this.alertTitles.push(...alerts.map(alert => alert.title));
            this.render();
            if (this.settings.get_boolean('notifications'))
                alerts.forEach(alert => this.notify(alert));
        } catch (e) {
            console.error(`[agent-limits] poll failed: ${e}`);
        } finally {
            this.busy = false;
        }
        if (this.pendingRefresh) {
            this.pendingRefresh = false;
            void this.refresh();
        }
    }

    private notify(alert: Alert): void {
        if (!this.source) {
            this.source = new MessageTray.Source({ title: this.extension.metadata.name, iconName: 'dialog-information-symbolic' });
            this.source.connect('destroy', () => {
                this.source = null;
            });
            Main.messageTray.add(this.source);
        }
        const notification = new MessageTray.Notification({
            source: this.source,
            title: alert.title,
            body: alert.body,
            iconName: alert.kind === 'reset' ? 'emblem-ok-symbolic' : 'dialog-warning-symbolic',
            urgency: alert.kind === 'exhausted' ? MessageTray.Urgency.HIGH : MessageTray.Urgency.NORMAL,
        });
        this.source.addNotification(notification);
    }

    private logConfigErrors(errors: string[]): void {
        const text = errors.join('; ');
        if (text === this.loggedConfigErrors)
            return;
        this.loggedConfigErrors = text;
        if (text)
            console.warn(`[agent-limits] agents.json: ${text}`);
    }

    private logFailureChanges(states: AgentState[]): void {
        for (const state of states) {
            const message = state.failure ? `${state.failure.kind}: ${state.failure.message}` : '';
            if (message === (this.loggedFailures.get(state.agent) ?? ''))
                continue;
            this.loggedFailures.set(state.agent, message);
            if (message)
                console.warn(`[agent-limits] ${state.title}: ${message}`);
            else
                console.log(`[agent-limits] ${state.title}: recovered`);
        }
    }

    private render(): void {
        this.renderPanel();
        this.renderMenu();
        this.writeState();
    }

    private renderPanel(): void {
        this.tooltip.hide();
        this.box.destroy_all_children();
        const visible = this.states.filter(s => s.failure?.kind !== 'not-installed');
        if (visible.length === 0) {
            this.box.add_child(new St.Label({ text: 'AI', y_align: Clutter.ActorAlign.CENTER }));
            return;
        }
        const rings = this.settings.get_string('panel-style') === 'rings';
        const numbers = !rings || this.settings.get_boolean('show-ring-numbers');
        for (const state of visible) {
            const seg = panelSegment(state, this.thresholds);
            const group = new St.BoxLayout({
                style_class: `agent-limits-segment${seg.stale ? ' agent-limits-stale' : ''}`,
                y_align: Clutter.ActorAlign.CENTER,
                reactive: true,
                track_hover: true,
            });
            if (rings) {
                const icon = ringIcon(state.data?.windows ?? [], this.thresholds, seg.stale);
                icon.y_align = Clutter.ActorAlign.CENTER;
                group.add_child(icon);
            } else {
                group.add_child(new St.Label({ text: `${seg.short} `, y_align: Clutter.ActorAlign.CENTER }));
            }
            if (numbers)
                this.addParts(group, seg.parts, rings);
            group.connect('notify::hover', () => {
                if (group.hover && !this.menu.isOpen)
                    this.tooltip.show(group, box => this.fillTooltip(box, state));
                else
                    this.tooltip.hide();
            });
            this.box.add_child(group);
        }
    }

    private addParts(group: St.BoxLayout, parts: PanelPart[], compact: boolean): void {
        parts.forEach((part, i) => {
            if (i > 0) {
                group.add_child(new St.Label({
                    text: compact ? '·' : ' · ',
                    style_class: 'agent-limits-unknown',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            const start = compact && i === 0 ? ' agent-limits-ring-numbers-start' : '';
            group.add_child(new St.Label({
                text: compact ? part.text.replace('%', '') : part.text,
                style_class: `agent-limits-${part.level}${start}`,
                y_align: Clutter.ActorAlign.CENTER,
            }));
        });
    }

    private fillTooltip(box: St.BoxLayout, state: AgentState): void {
        const plan = state.data?.plan ? ` · ${state.data.plan}` : '';
        box.add_child(new St.Label({ text: `${state.title}${plan}`, style_class: 'agent-limits-header' }));
        if (state.failure)
            box.add_child(new St.Label({ text: state.failure.message, style_class: 'agent-limits-error' }));
        const now = Date.now();
        for (const window of state.data?.windows ?? []) {
            const row = new St.BoxLayout({ style_class: 'agent-limits-tooltip-row' });
            row.add_child(new St.Label({ text: '●', style_class: `agent-limits-${levelOf(window, this.thresholds)}` }));
            row.add_child(new St.Label({ text: window.label, style_class: 'agent-limits-tooltip-label' }));
            row.add_child(new St.Label({ text: formatPercent(window.percent), style_class: 'agent-limits-tooltip-percent' }));
            const reset = formatReset(window.resetsAt, now);
            if (reset)
                row.add_child(new St.Label({ text: reset, style_class: 'agent-limits-dim' }));
            const pace = this.paceLabel(window, now);
            if (pace)
                row.add_child(pace);
            box.add_child(row);
        }
        if (state.data)
            box.add_child(new St.Label({ text: `Updated at ${timeOf(state.data.updatedAt)}`, style_class: 'agent-limits-dim' }));
    }

    private renderMenu(): void {
        this.menu.removeAll();
        const now = Date.now();
        for (const state of this.states) {
            this.addAgentSection(state, now);
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        }
        if (this.states.length === 0)
            this.addText(this.busy || this.lastPoll === 0 ? 'Loading…' : 'No agents enabled', 'agent-limits-dim');

        if (this.lastPoll)
            this.addText(`Updated at ${timeOf(this.lastPoll)}`, 'agent-limits-dim');
        this.menu.addAction('Refresh now', () => void this.refresh());
        this.menu.addAction('Settings', () => this.extension.openPreferences());
        this.menu.addAction('Reload extension', () => this.host.reload());
    }

    private addAgentSection(state: AgentState, now: number): void {
        const plan = state.data?.plan ? ` · ${state.data.plan}` : '';
        const url = state.data?.usageUrl;
        const header = new PopupMenu.PopupMenuItem(`${state.title}${plan}`, { reactive: !!url, can_focus: !!url });
        header.label.add_style_class_name('agent-limits-header');
        if (url)
            header.connect('activate', () => this.openUrl(url));
        this.menu.addMenuItem(header);

        if (state.failure) {
            const prefix = state.stale ? 'Outdated data. ' : '';
            this.addText(`${prefix}${state.failure.message}`, 'agent-limits-error');
        }
        for (const window of state.data?.windows ?? [])
            this.addWindow(window, now, state.stale);
        for (const note of state.data?.notes ?? [])
            this.addText(note, 'agent-limits-dim');
    }

    private addWindow(window: LimitWindow, now: number, stale: boolean): void {
        const level = levelOf(window, this.thresholds);
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
        const column = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, style_class: 'agent-limits-window', x_expand: true });

        const top = new St.BoxLayout();
        top.add_child(new St.Label({ text: window.label, x_expand: true }));
        top.add_child(new St.Label({
            text: window.limited ? `${formatPercent(window.percent)} · limit reached` : formatPercent(window.percent),
            style_class: `agent-limits-${level}${stale ? ' agent-limits-stale' : ''}`,
        }));
        column.add_child(top);

        const bar = new St.BoxLayout({ style_class: 'agent-limits-bar', x_align: Clutter.ActorAlign.START });
        const fraction = Math.min(1, Math.max(0, window.percent / 100));
        const fill = new St.Widget({ style_class: `agent-limits-bar-fill agent-limits-${level}`, x_expand: false });
        fill.set_style(`width: ${Math.round(fraction * BAR_WIDTH_PX)}px;`);
        bar.add_child(fill);
        column.add_child(bar);

        const details = new St.BoxLayout({ style_class: 'agent-limits-details' });
        const reset = formatReset(window.resetsAt, now);
        if (reset)
            details.add_child(new St.Label({ text: reset, style_class: 'agent-limits-dim', x_expand: true }));
        const pace = this.paceLabel(window, now);
        if (pace)
            details.add_child(pace);
        if (details.get_n_children() > 0)
            column.add_child(details);

        item.add_child(column);
        this.menu.addMenuItem(item);
    }

    /** Projection label; highlighted when the limit would run out before it resets. */
    private paceLabel(window: LimitWindow, now: number): St.Label | null {
        const pace = paceOf(window, now);
        const text = formatPace(pace);
        if (!text)
            return null;
        return new St.Label({ text, style_class: pace?.kind === 'over' ? 'agent-limits-warn' : 'agent-limits-dim' });
    }

    private addText(text: string, styleClass: string): void {
        const item = new PopupMenu.PopupMenuItem(text, { reactive: false, can_focus: false });
        item.label.add_style_class_name(styleClass);
        this.menu.addMenuItem(item);
    }

    private openUrl(url: string): void {
        try {
            Gio.AppInfo.launch_default_for_uri(url, global.create_app_launch_context(0, -1));
        } catch (e) {
            console.error(`[agent-limits] cannot open ${url}: ${e}`);
        }
    }

    private persistAlerts(): void {
        saveAlerts(this.session, this.alerts);
    }

    destroy(): void {
        if (!this.destroyed)
            this.persistAlerts();
        this.destroyed = true;
        if (this.timerId !== null)
            GLib.source_remove(this.timerId);
        this.timerId = null;
        for (const id of this.settingsIds)
            this.settings.disconnect(id);
        this.settingsIds = [];
        this.configWatch?.destroy();
        this.ctx.destroy();
        this.tooltip.hide();
        this.source?.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
        this.source = null;
        this.button?.destroy();
        this.button = undefined;
        this.stylesheets?.destroy();
    }
}
