import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
const COLORS = {
    CYAN: '\x1b[36m',
    MAGENTA: '\x1b[35m',
    YELLOW: '\x1b[33m',
    RED: '\x1b[31m',
    GREEN: '\x1b[32m',
    DIM: '\x1b[2m',
    RESET: '\x1b[0m',
    BOLD: '\x1b[1m',
};
const SENSITIVE_KEY_SUBSTRINGS = [
    'token',
    'password',
    'secret',
    'authorization',
    'auth',
    'credential',
    'private',
    'cert',
    'access_key',
];
function isSensitiveFieldName(key) {
    const lower = key.toLowerCase();
    if (lower === 'keyword' || lower === 'keywords') {
        return false;
    }
    if (lower === 'key' || lower.endsWith('_key') || lower.endsWith('-key') || lower.endsWith('key')) {
        return true;
    }
    return SENSITIVE_KEY_SUBSTRINGS.some((s) => lower.includes(s));
}
export function printGroupStart(title) {
    process.stdout.write(`::group::${title}\n`);
}
export function printGroupEnd() {
    process.stdout.write('::endgroup::\n');
}
export function escapeWorkflowCommandValue(value) {
    return value
        .replace(/%/g, '%25')
        .replace(/\r/g, '%0D')
        .replace(/\n/g, '%0A');
}
export function maskSecret(secret) {
    if (!secret)
        return;
    for (const line of secret.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) {
            process.stdout.write(`::add-mask::${trimmed}\n`);
        }
    }
}
export function printError(message) {
    process.stdout.write(`::error::${escapeWorkflowCommandValue(message)}\n`);
}
export function printWarning(message) {
    process.stdout.write(`::warning::${escapeWorkflowCommandValue(message)}\n`);
}
export function maskSensitiveData(value, seen = new WeakSet()) {
    if (!value || typeof value !== 'object') {
        return value;
    }
    if (seen.has(value)) {
        return '[Circular]';
    }
    seen.add(value);
    if (Array.isArray(value)) {
        return value.map((item) => maskSensitiveData(item, seen));
    }
    const masked = {};
    for (const [key, val] of Object.entries(value)) {
        if (isSensitiveFieldName(key)) {
            masked[key] = '******';
        }
        else if (val && typeof val === 'object') {
            masked[key] = maskSensitiveData(val, seen);
        }
        else {
            masked[key] = val;
        }
    }
    return masked;
}
export function writeGithubOutputs(githubOutputPath, outputs) {
    if (!githubOutputPath)
        return;
    const chunks = [];
    for (const [key, rawVal] of Object.entries(outputs)) {
        const val = rawVal ?? '';
        if (!val.includes('\n') && !val.includes('\r')) {
            chunks.push(`${key}=${val}\n`);
        }
        else {
            const delimiter = `QODER_EOF_${randomUUID().replace(/-/g, '')}`;
            chunks.push(`${key}<<${delimiter}\n${val}\n${delimiter}\n`);
        }
    }
    fs.appendFileSync(githubOutputPath, chunks.join(''), 'utf8');
}
function summarizeInline(text, maxLen = 60) {
    const flat = text.replace(/\s+/g, ' ').trim();
    if (flat.length <= maxLen)
        return flat;
    return `${flat.slice(0, maxLen)}...`;
}
function extractToolResultText(content) {
    if (typeof content === 'string') {
        return content;
    }
    if (Array.isArray(content)) {
        return content
            .map((part) => {
            if (typeof part === 'string')
                return part;
            if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
                return part.text;
            }
            return JSON.stringify(part);
        })
            .join('\n');
    }
    if (content && typeof content === 'object') {
        return JSON.stringify(content);
    }
    return '';
}
export class SdkStreamFormatter {
    sessionId = '';
    sessionIdPrinted = false;
    lastThinking = '';
    processedToolIds = new Set();
    toolNamesById = new Map();
    subagentLabelsByToolId = new Map();
    subagentLabelsByTaskId = new Map();
    resultText = '';
    isError = false;
    errorMessage = '';
    stepDebug;
    constructor(options) {
        this.stepDebug = options?.stepDebug ?? process.env.ACTIONS_STEP_DEBUG === 'true';
    }
    getSummary() {
        return {
            sessionId: this.sessionId,
            resultText: this.resultText,
            isError: this.isError,
            errorMessage: this.errorMessage,
        };
    }
    formatScopePrefix(parentToolUseId) {
        if (!parentToolUseId)
            return '';
        const subagent = this.subagentLabelsByToolId.get(parentToolUseId) || 'subagent';
        return `${COLORS.MAGENTA}[${subagent}]${COLORS.RESET} `;
    }
    renderToolCall(toolId, toolName, rawInput, parentToolUseId) {
        if (toolId) {
            if (this.processedToolIds.has(toolId))
                return;
            this.processedToolIds.add(toolId);
            this.toolNamesById.set(toolId, toolName);
        }
        // Track subagent label when main session invokes Agent/Task tool
        if (toolId &&
            (toolName === 'Agent' || toolName === 'Task') &&
            rawInput &&
            typeof rawInput === 'object') {
            const inputRecord = rawInput;
            const subType = typeof inputRecord.subagent_type === 'string'
                ? inputRecord.subagent_type
                : typeof inputRecord.name === 'string'
                    ? inputRecord.name
                    : '';
            if (subType) {
                this.subagentLabelsByToolId.set(toolId, subType);
            }
        }
        const maskedInput = maskSensitiveData(rawInput);
        const formattedInput = typeof maskedInput === 'string'
            ? maskedInput
            : JSON.stringify(maskedInput ?? {}, null, 2);
        const scopePrefix = this.formatScopePrefix(parentToolUseId);
        printGroupStart(`${scopePrefix}${COLORS.CYAN}[Tool Call]${COLORS.RESET} ${toolName} ${summarizeInline(formattedInput, 50)}`);
        if (this.stepDebug) {
            process.stdout.write(`${formattedInput}\n`);
        }
        else {
            process.stdout.write('(Detailed arguments hidden. Enable Actions Step Debug logging to view)\n');
        }
        printGroupEnd();
    }
    renderFailedToolResult(toolUseId, content, parentToolUseId) {
        const toolName = (toolUseId && this.toolNamesById.get(toolUseId)) || 'tool';
        const text = extractToolResultText(content).trim();
        if (!text)
            return;
        const scopePrefix = this.formatScopePrefix(parentToolUseId);
        printGroupStart(`${scopePrefix}${COLORS.RED}[Tool Error]${COLORS.RESET} ${toolName} ${summarizeInline(text, 50)}`);
        process.stdout.write(`${text}\n`);
        printGroupEnd();
    }
    handleMessage(message) {
        if ('session_id' in message && typeof message.session_id === 'string' && message.session_id) {
            this.sessionId = message.session_id;
        }
        if (message.type === 'system') {
            switch (message.subtype) {
                case 'init': {
                    if (!this.sessionIdPrinted && message.session_id) {
                        const versionSuffix = message.qodercli_version
                            ? ` ${COLORS.DIM}(qodercli ${message.qodercli_version}, model: ${message.model})${COLORS.RESET}`
                            : '';
                        process.stdout.write(`${COLORS.BOLD}Session ID:${COLORS.RESET} ${message.session_id}${versionSuffix}\n`);
                        if (Array.isArray(message.mcp_servers) && message.mcp_servers.length > 0) {
                            const statusLine = message.mcp_servers
                                .map((s) => `${s.name} (${s.status})`)
                                .join(', ');
                            process.stdout.write(`${COLORS.BOLD}MCP Servers:${COLORS.RESET} ${statusLine}\n`);
                            for (const server of message.mcp_servers) {
                                if (server.status === 'failed') {
                                    printWarning(`MCP server "${server.name}" failed to connect.`);
                                }
                            }
                        }
                        this.sessionIdPrinted = true;
                    }
                    break;
                }
                case 'permission_denied': {
                    const reason = message.decision_reason || message.message || 'Not pre-approved';
                    process.stdout.write(`${COLORS.YELLOW}[Permission Denied]${COLORS.RESET} ${message.tool_name}: ${reason}\n`);
                    break;
                }
                case 'task_started': {
                    const label = message.subagent_type || message.workflow_name || message.task_type || 'task';
                    if (message.tool_use_id) {
                        this.subagentLabelsByToolId.set(message.tool_use_id, label);
                    }
                    this.subagentLabelsByTaskId.set(message.task_id, label);
                    process.stdout.write(`${COLORS.MAGENTA}[Subagent Started]${COLORS.RESET} ${label}: ${summarizeInline(message.description, 80)}\n`);
                    break;
                }
                case 'task_notification': {
                    const label = (message.tool_use_id && this.subagentLabelsByToolId.get(message.tool_use_id)) ||
                        this.subagentLabelsByTaskId.get(message.task_id) ||
                        'task';
                    const stats = message.usage
                        ? ` (${(message.usage.duration_ms / 1000).toFixed(1)}s, ${message.usage.tool_uses} tool calls)`
                        : '';
                    process.stdout.write(`${COLORS.MAGENTA}[Subagent ${message.status}]${COLORS.RESET} ${label}${stats}\n`);
                    break;
                }
                case 'host_tool_use': {
                    for (const block of message.message.content) {
                        this.renderToolCall(block.id, block.name, block.input, message.parent_tool_use_id);
                    }
                    break;
                }
                case 'host_tool_result': {
                    for (const block of message.message.content) {
                        if (block.is_error) {
                            this.renderFailedToolResult(block.tool_use_id, block.content, message.parent_tool_use_id);
                        }
                    }
                    break;
                }
                case 'api_retry': {
                    const delaySec = (message.retry_delay_ms / 1000).toFixed(1);
                    const statusInfo = message.error_status !== null ? `HTTP ${message.error_status}` : message.error;
                    process.stdout.write(`${COLORS.YELLOW}[API Retry]${COLORS.RESET} Attempt ${message.attempt}/${message.max_retries} in ${delaySec}s (${statusInfo})\n`);
                    break;
                }
                case 'model_queue_status': {
                    if (message.status === 'queued') {
                        process.stdout.write(`${COLORS.YELLOW}[Model Queue]${COLORS.RESET} Waiting for model capacity (${message.model_key})...\n`);
                    }
                    break;
                }
                case 'compact_boundary': {
                    process.stdout.write(`${COLORS.DIM}[Context Compacted] (${message.compact_metadata.trigger}, pre_tokens: ${message.compact_metadata.pre_tokens})${COLORS.RESET}\n`);
                    break;
                }
                case 'agents_md_size_warning': {
                    printWarning(`AGENTS.md total size (${message.total_bytes} bytes) exceeds recommended threshold (${message.threshold_bytes} bytes).`);
                    break;
                }
                default:
                    break;
            }
            return;
        }
        if (message.type === 'assistant') {
            // Skip post-compaction replay frames and synthetic API error duplicates
            if (message.isVisibleInTranscriptOnly || message.isApiErrorMessage) {
                return;
            }
            const content = message.message?.content;
            if (!Array.isArray(content))
                return;
            const scopePrefix = this.formatScopePrefix(message.parent_tool_use_id);
            for (const block of content) {
                if (!block || typeof block !== 'object')
                    continue;
                if (block.type === 'text' && typeof block.text === 'string' && block.text) {
                    printGroupStart(`${scopePrefix}${COLORS.CYAN}Assistant${COLORS.RESET} ${summarizeInline(block.text)}`);
                    process.stdout.write(`${block.text}\n`);
                    printGroupEnd();
                    continue;
                }
                const thinkingText = typeof block.thinking === 'string'
                    ? block.thinking
                    : block.type === 'thinking' && typeof block.text === 'string'
                        ? block.text
                        : '';
                if (thinkingText) {
                    if (thinkingText === this.lastThinking)
                        continue;
                    this.lastThinking = thinkingText;
                    printGroupStart(`${scopePrefix}${COLORS.CYAN}[Thinking]${COLORS.RESET} ${summarizeInline(thinkingText)}`);
                    process.stdout.write(`${thinkingText}\n`);
                    printGroupEnd();
                    continue;
                }
                if (block.type === 'tool_use' && typeof block.name === 'string') {
                    const toolId = typeof block.id === 'string' ? block.id : '';
                    this.renderToolCall(toolId, block.name, block.input, message.parent_tool_use_id);
                }
            }
            return;
        }
        if (message.type === 'user') {
            if ('isReplay' in message && message.isReplay) {
                return;
            }
            const content = message.message?.content;
            if (!Array.isArray(content))
                return;
            for (const block of content) {
                if (block &&
                    typeof block === 'object' &&
                    block.type === 'tool_result' &&
                    block.is_error) {
                    this.renderFailedToolResult(typeof block.tool_use_id === 'string' ? block.tool_use_id : undefined, block.content, message.parent_tool_use_id);
                }
            }
            return;
        }
        if (message.type === 'result') {
            if (message.subtype === 'success' && !message.is_error) {
                this.resultText = message.result ?? '';
                const seconds = (message.duration_ms / 1000).toFixed(1);
                const creditsSuffix = typeof message.total_credits === 'number'
                    ? `, credits: ${message.total_credits}`
                    : '';
                process.stdout.write(`${COLORS.GREEN}✓ Qoder completed in ${message.num_turns} turn(s) (${seconds}s${creditsSuffix})${COLORS.RESET}\n`);
            }
            else {
                this.isError = true;
                if ('errors' in message && Array.isArray(message.errors) && message.errors.length > 0) {
                    this.errorMessage = message.errors.join('\n');
                }
                else if ('error_message' in message && typeof message.error_message === 'string') {
                    this.errorMessage = message.error_message;
                }
                else if ('result' in message && typeof message.result === 'string' && message.result) {
                    this.errorMessage = message.result;
                }
                else {
                    this.errorMessage = `Agent execution ended with status: ${message.subtype}`;
                }
            }
        }
    }
}
