import GLib from 'gi://GLib';
import system from 'system';

import { configPath, loadProviders } from './core/config.js';
import { Poller } from './core/poller.js';
import { GioContext } from './io/gio.js';
import { providers } from './providers/index.js';

const loop = new GLib.MainLoop(null, false);
const ctx = new GioContext();

loadProviders(ctx, providers)
    .then(async ({ providers: all, errors }) => {
        for (const error of errors)
            printerr(`${configPath(ctx.home, ctx.env('XDG_CONFIG_HOME'))}: ${error}`);
        const only = new Set(system.programArgs);
        const selected = only.size ? all.filter(p => only.has(p.id)) : all;
        for (const id of only) {
            if (!all.some(p => p.id === id))
                printerr(`unknown agent: ${id}`);
        }
        const states = await new Poller().poll(ctx, selected);
        print(JSON.stringify(states, null, 2));
    })
    .catch(e => printerr(`poll failed: ${e}`))
    .finally(() => {
        ctx.destroy();
        loop.quit();
    });
loop.run();
