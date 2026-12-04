// Usage: gjs -m screenshot.js panel <out.png>
//        gjs -m screenshot.js hover <out.png> <x> <y>
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const [mode, out, x, y] = ARGV;
const bus = Gio.DBus.session;
const loop = new GLib.MainLoop(null, false);

// GNOME Shell only accepts screenshot calls from a short allow list of bus names.
const ALLOWED_NAME = 'org.gnome.SettingsDaemon.MediaKeys';

function movePointer(px, py) {
    const [sessionPath] = bus.call_sync('org.gnome.Mutter.RemoteDesktop', '/org/gnome/Mutter/RemoteDesktop',
        'org.gnome.Mutter.RemoteDesktop', 'CreateSession', null, new GLib.VariantType('(o)'),
        Gio.DBusCallFlags.NONE, -1, null).deepUnpack();
    const call = (method, args) => bus.call_sync('org.gnome.Mutter.RemoteDesktop', sessionPath,
        'org.gnome.Mutter.RemoteDesktop.Session', method, args, null, Gio.DBusCallFlags.NONE, -1, null);
    call('Start', null);
    // The pointer of a fresh headless session sits at the top-left corner.
    call('NotifyPointerMotionRelative', new GLib.Variant('(dd)', [px, py]));
}

function screenshot() {
    const [method, args] = mode === 'hover'
        ? ['Screenshot', new GLib.Variant('(bbs)', [true, false, out])]
        : ['ScreenshotArea', new GLib.Variant('(iiiibs)', [0, 0, 1600, 40, false, out])];
    bus.call('org.gnome.Shell.Screenshot', '/org/gnome/Shell/Screenshot', 'org.gnome.Shell.Screenshot',
        method, args, null, Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
            try {
                conn.call_finish(res);
                print(out);
            } catch (e) {
                printerr(e);
            }
            loop.quit();
        });
}

if (mode === 'hover')
    movePointer(Number(x), Number(y));

Gio.bus_own_name(Gio.BusType.SESSION, ALLOWED_NAME, Gio.BusNameOwnerFlags.REPLACE, null, () => {
    // Give the shell time to notice the new name owner and the pointer move.
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
        screenshot();
        return GLib.SOURCE_REMOVE;
    });
}, () => loop.quit());
loop.run();
