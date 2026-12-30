import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, shutdownDaemon } from '@qoder-ai/qoder-agent-sdk';
import { escapeWorkflowCommandValue, maskSecret, printError, printGroupEnd, printGroupStart, SdkStreamFormatter, writeGithubOutputs, } from './logger.js';
import { buildSdkQueryOptions, prepareIsolatedConfigDir, SENSITIVE_ENV_KEYS_TO_STRIP, } from './options.js';
function resolveActionPath() {
    if (process.env.GITHUB_ACTION_PATH) {
        return process.env.GITHUB_ACTION_PATH;
    }
    const currentFile = fileURLToPath(import.meta.url);
    return path.resolve(path.dirname(currentFile), '..');
}
async function run() {
    const qoderPat = process.env.INPUT_QODER_PERSONAL_ACCESS_TOKEN ||
        process.env.QODER_PERSONAL_ACCESS_TOKEN ||
        '';
    const githubToken = process.env.INPUT_GITHUB_TOKEN || process.env.GITHUB_TOKEN || '';
    maskSecret(qoderPat);
    maskSecret(githubToken);
    const rawBaseEnv = { ...process.env };
    for (const key of SENSITIVE_ENV_KEYS_TO_STRIP) {
        delete process.env[key];
    }
    const actionPath = resolveActionPath();
    const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
    const runnerTemp = process.env.RUNNER_TEMP || os.tmpdir();
    const githubOutputPath = process.env.GITHUB_OUTPUT;
    fs.mkdirSync(runnerTemp, { recursive: true });
    const timestamp = Date.now();
    const outputFile = path.join(runnerTemp, `qoder-output-${timestamp}.jsonl`);
    const outputStream = fs.createWriteStream(outputFile, { flags: 'a' });
    const stderrChunks = [];
    const prevConfigDirEnv = process.env.QODER_CONFIG_DIR;
    let configDir;
    let activeQuery;
    const formatter = new SdkStreamFormatter();
    let fatalError = '';
    try {
        configDir = prepareIsolatedConfigDir(actionPath, runnerTemp);
        process.env.QODER_CONFIG_DIR = configDir;
        const { prompt, options } = buildSdkQueryOptions({
            prompt: process.env.INPUT_PROMPT || '',
            qoderPersonalAccessToken: qoderPat,
            githubToken,
            model: process.env.INPUT_MODEL,
            maxTurns: process.env.INPUT_MAX_TURNS,
            permissionMode: process.env.INPUT_PERMISSION_MODE,
            allowedTools: process.env.INPUT_ALLOWED_TOOLS,
            disallowedTools: process.env.INPUT_DISALLOWED_TOOLS,
            systemPrompt: process.env.INPUT_SYSTEM_PROMPT,
            enableGithubMcp: process.env.INPUT_ENABLE_GITHUB_MCP,
            githubMcpToolsets: process.env.INPUT_GITHUB_MCP_TOOLSETS,
            githubMcpReadOnly: process.env.INPUT_GITHUB_MCP_READ_ONLY,
            githubMcpBinaryPath: process.env.GITHUB_MCP_SERVER_PATH,
            githubServerUrl: process.env.GITHUB_SERVER_URL,
            mcpConfig: process.env.INPUT_MCP_CONFIG,
            allowProjectConfig: process.env.INPUT_ALLOW_PROJECT_CONFIG,
            workspace,
            configDir,
            baseEnv: rawBaseEnv,
        });
        options.stderr = (data) => {
            stderrChunks.push(data);
            process.stderr.write(data);
        };
        printGroupStart('Qoder Action Configuration');
        process.stdout.write(`  Workspace: ${workspace}\n`);
        process.stdout.write(`  Permission Mode: ${options.permissionMode}\n`);
        process.stdout.write(`  Setting Sources: ${(options.settingSources ?? []).join(', ') || '(none)'} (strictMcpConfig=${String(options.strictMcpConfig)})\n`);
        process.stdout.write(`  Model: ${options.model ?? '(default)'}\n`);
        if (options.maxTurns !== undefined) {
            process.stdout.write(`  Max Turns: ${options.maxTurns}\n`);
        }
        process.stdout.write(`  MCP Servers: ${Object.keys(options.mcpServers ?? {}).join(', ') || '(none)'}\n`);
        process.stdout.write(`  Allowed Tools: ${(options.allowedTools ?? []).join(', ')}\n`);
        if (options.disallowedTools && options.disallowedTools.length > 0) {
            process.stdout.write(`  Disallowed Tools: ${options.disallowedTools.join(', ')}\n`);
        }
        printGroupEnd();
        activeQuery = query({ prompt, options });
        for await (const message of activeQuery) {
            outputStream.write(`${JSON.stringify(message)}\n`);
            formatter.handleMessage(message);
        }
    }
    catch (err) {
        fatalError = err instanceof Error ? err.message : String(err);
    }
    finally {
        if (activeQuery) {
            await activeQuery.close().catch(() => undefined);
        }
        await shutdownDaemon().catch(() => undefined);
        await new Promise((resolve) => {
            outputStream.end(() => resolve());
        });
        if (prevConfigDirEnv === undefined) {
            delete process.env.QODER_CONFIG_DIR;
        }
        else {
            process.env.QODER_CONFIG_DIR = prevConfigDirEnv;
        }
        if (configDir) {
            fs.rmSync(configDir, { recursive: true, force: true });
        }
    }
    const summary = formatter.getSummary();
    const combinedStderr = stderrChunks.join('').trim();
    let finalError = fatalError || (summary.isError ? summary.errorMessage : '');
    if (finalError && combinedStderr) {
        const tailLines = combinedStderr.split(/\r?\n/).slice(-10).join('\n');
        if (!finalError.includes(tailLines)) {
            finalError = `${finalError}\n\nStderr Details:\n${tailLines}`;
        }
    }
    try {
        writeGithubOutputs(githubOutputPath, {
            result: summary.resultText,
            session_id: summary.sessionId,
            output_file: outputFile,
            error: finalError,
        });
    }
    catch (outputErr) {
        const msg = outputErr instanceof Error ? outputErr.message : String(outputErr);
        process.stderr.write(`::warning::Failed to write GitHub outputs: ${escapeWorkflowCommandValue(msg)}\n`);
    }
    if (finalError) {
        const sessionSuffix = summary.sessionId ? ` (Session ID: ${summary.sessionId})` : '';
        printError(`Qoder Action failed${sessionSuffix}: ${finalError}`);
        process.exitCode = 1;
    }
}
void run();
