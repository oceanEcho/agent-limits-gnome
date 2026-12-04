import type { Provider } from '../core/provider.js';
import { codexProvider } from './codex.js';
import { cursorProvider } from './cursor.js';
import { opencodeGoProvider } from './opencodeGo.js';

export const providers: Provider[] = [codexProvider, cursorProvider, opencodeGoProvider];
