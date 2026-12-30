import { spawn } from 'child_process';
import os from 'os';

/**
 * Runs the locally installed Claude Code CLI in headless mode (`claude -p`).
 *
 * Auth comes from the CLI itself: either an existing `claude` login on this
 * machine or CLAUDE_CODE_OAUTH_TOKEN in the environment (created with
 * `claude setup-token`). Intended for personal/local testing only.
 *
 * Every built-in tool, MCP server and settings source is disabled, so the
 * model can only return JSON for us to validate - it cannot run commands or
 * read files, whatever the prompt says.
 */

const CLI_BIN = process.env.VOICE_CLAUDE_BIN || 'claude';
const CLI_MODEL = process.env.VOICE_CLAUDE_MODEL || 'haiku';
const CLI_TIMEOUT_MS = Number(process.env.VOICE_CLAUDE_TIMEOUT_MS || 20000);
const MAX_CONCURRENT = Number(process.env.VOICE_CLAUDE_MAX_CONCURRENT || 3);

/** Guests ordering by voice and owners asking about their cafe wait in different lines, so neither holds up the other. */
const running = { voice: 0, manager: 0 };
let cliMissing = false;

export class ClaudeCliUnavailableError extends Error {}

export const isClaudeCliKnownMissing = () => cliMissing;

export interface ClaudeImage {
    mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
    base64: string;
}

/** Resolves with the model's JSON output. The schema guides the model; callers must still validate. */
export const runClaudeJson = (prompt: { system: string; user: string; schema: object; model?: string; images?: ClaudeImage[]; timeoutMs?: number; line?: keyof typeof running }): Promise<any> => {
    const { images = [], timeoutMs = CLI_TIMEOUT_MS, line = 'voice' } = prompt;
    if (cliMissing) {
        return Promise.reject(new ClaudeCliUnavailableError('claude CLI not installed'));
    }
    if (running[line] >= MAX_CONCURRENT) {
        return Promise.reject(new ClaudeCliUnavailableError('claude CLI busy'));
    }

    const args = [
        '-p',
        // Pictures can only be sent as a stream of messages, and then the answer is one as well.
        ...(images.length ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['--output-format', 'json']),
        '--model', prompt.model || CLI_MODEL,
        '--effort', 'low',
        '--tools', '',
        '--strict-mcp-config',
        '--setting-sources', '',
        '--no-session-persistence',
        '--system-prompt', prompt.system,
        '--json-schema', JSON.stringify(prompt.schema),
    ];

    return new Promise((resolve, reject) => {
        running[line] += 1;
        let settled = false;
        let stdout = '';
        let stderr = '';

        // Run from the OS temp dir so no project CLAUDE.md / settings are picked up.
        const child = spawn(CLI_BIN, args, {
            cwd: os.tmpdir(),
            env: process.env,
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        const finish = (fn: () => void) => {
            if (settled) return;
            settled = true;
            running[line] -= 1;
            clearTimeout(timer);
            fn();
        };

        const timer = setTimeout(() => {
            child.kill('SIGKILL');
            finish(() => reject(new Error(`claude CLI timed out after ${timeoutMs}ms`)));
        }, timeoutMs);

        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });

        child.on('error', (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') cliMissing = true;
            finish(() => reject(new ClaudeCliUnavailableError(`claude CLI failed to start: ${error.message}`)));
        });

        child.on('close', (code) => {
            finish(() => {
                try {
                    const envelope = JSON.parse(images.length ? stdout.trim().split('\n').pop()! : stdout);
                    if (envelope.is_error || code !== 0) {
                        const detail = envelope.result || envelope.subtype || envelope.terminal_reason || stderr || stdout;
                        throw new Error(`claude CLI error (exit ${code}): ${String(detail)}`.slice(0, 500));
                    }
                    resolve(envelope.structured_output ?? JSON.parse(envelope.result));
                } catch (error) {
                    reject(error instanceof Error ? error : new Error(String(error)));
                }
            });
        });

        // The CLI may stop before it has read everything; `close` then reports why.
        child.stdin.on('error', () => undefined);
        const content = [...images.map(({ mediaType, base64 }) => ({ type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } })), { type: 'text', text: prompt.user }];
        child.stdin.end(images.length ? `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n` : prompt.user);
    });
};
