import Adw from 'gi://Adw';
import Gio from 'gi://Gio';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { providers } from './providers/index.js';

export default class AgentLimitsPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();

        const general = new Adw.PreferencesGroup({ title: 'Обновление' });
        general.add(this.spinRow(settings, 'refresh-interval', 'Интервал опроса, секунд', 30, 3600, 10));
        page.add(general);

        const colors = new Adw.PreferencesGroup({ title: 'Цвета', description: 'Процент использования самого загруженного окна лимита' });
        colors.add(this.spinRow(settings, 'warn-threshold', 'Жёлтый с', 1, 100, 5));
        colors.add(this.spinRow(settings, 'crit-threshold', 'Красный с', 1, 100, 5));
        page.add(colors);

        const agents = new Adw.PreferencesGroup({ title: 'Агенты' });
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
