import GLib from 'gi://GLib';

import { Poller } from './core/poller.js';
import type { AgentId } from './core/types.js';
import { GioContext } from './io/gio.js';
import { providers } from './providers/index.js';

const loop = new GLib.MainLoop(null, false);
const ctx = new GioContext();
const ids = new Set<AgentId>(providers.map(p => p.id));

new Poller(providers).poll(ctx, ids)
    .then(states => print(JSON.stringify(states, null, 2)))
    .catch(e => printerr(`poll failed: ${e}`))
    .finally(() => {
        ctx.destroy();
        loop.quit();
    });
loop.run();
