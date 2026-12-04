export interface HttpRequest {
    method: 'GET' | 'POST';
    url: string;
    headers?: Record<string, string>;
    body?: string;
}

export interface HttpResponse {
    status: number;
    text: string;
}

export interface CommandResult {
    status: number;
    stdout: string;
    stderr: string;
}

/**
 * Everything a provider may touch outside of pure computation.
 * The extension backs it with Soup/Gio; tests back it with fakes.
 */
export interface ProviderContext {
    home: string;
    env(name: string): string | null;
    now(): number;
    http(request: HttpRequest): Promise<HttpResponse>;
    /** Resolves to null when the file does not exist. */
    readText(path: string): Promise<string | null>;
    /** Entry names; null when the directory does not exist. */
    listDir(path: string): Promise<string[] | null>;
    /** Absolute path of an executable from PATH or the candidates, or null. */
    findProgram(name: string, candidates: string[]): string | null;
    run(argv: string[]): Promise<CommandResult>;
    sleep(ms: number): Promise<void>;
}
