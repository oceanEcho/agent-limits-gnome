import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { providers } from './providers/index.js';

export default class AgentLimitsPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();

        const general = new Adw.PreferencesGroup({ title: 'Refresh' });
        general.add(this.spinRow(settings, 'refresh-interval', 'Polling interval, seconds', 30, 3600, 10));
        page.add(general);

        const look = new Adw.PreferencesGroup({ title: 'Panel' });
        const styles = [['text', 'Text'], ['rings', 'Rings']];
        const style = new Adw.ComboRow({
            title: 'Style',
            subtitle: 'Rings: one nested ring per limit window, details on hover',
            model: Gtk.StringList.new(styles.map(([, label]) => label)),
        });
        const syncStyle = () => {
            style.selected = Math.max(0, styles.findIndex(([id]) => id === settings.get_string('panel-style')));
        };
        syncStyle();
        style.connect('notify::selected', () => settings.set_string('panel-style', styles[style.selected][0]));
        settings.connect('changed::panel-style', syncStyle);
        look.add(style);

        const numbers = new Adw.SwitchRow({ title: 'Show percentages next to rings' });
        settings.bind('show-ring-numbers', numbers, 'active', Gio.SettingsBindFlags.DEFAULT);
        const syncNumbers = () => { numbers.sensitive = settings.get_string('panel-style') === 'rings'; };
        syncNumbers();
        settings.connect('changed::panel-style', syncNumbers);
        look.add(numbers);
        page.add(look);

        const colors = new Adw.PreferencesGroup({ title: 'Colors', description: 'Usage percent of the most constrained limit window' });
        colors.add(this.spinRow(settings, 'warn-threshold', 'Yellow from', 1, 100, 5));
        colors.add(this.spinRow(settings, 'crit-threshold', 'Red from', 1, 100, 5));
        page.add(colors);

        const alerts = new Adw.PreferencesGroup({ title: 'Notifications' });
        const notify = new Adw.SwitchRow({
            title: 'Notify about limits',
            subtitle: 'When a limit reaches the red threshold, runs out, or resets after heavy use',
        });
        settings.bind('notifications', notify, 'active', Gio.SettingsBindFlags.DEFAULT);
        alerts.add(notify);
        page.add(alerts);

        const agents = new Adw.PreferencesGroup({ title: 'Agents' });
        for (const provider of providers) {
            const row = new Adw.SwitchRow({ title: provider.title });
            row.active = settings.get_strv('enabled-agents').includes(provider.id);
            row.connect('notify::active', () => {
                const current = settings.get_strv('enabled-agents').filter(id => id !== provider.id);
                if (row.active)
                    current.push(provider.id);
                const order = providers.map(p => p.id as string);
                current.sort((a, b) => order.indexOf(a) - order.indexOf(b));
                settings.set_strv('enabled-agents', current);
            });
            agents.add(row);
        }
        page.add(agents);

        window.add(page);
    }

    private spinRow(settings: Gio.Settings, key: string, title: string, min: number, max: number, step: number): Adw.SpinRow {
        const row = Adw.SpinRow.new_with_range(min, max, step);
        row.title = title;
        settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }
}
