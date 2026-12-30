import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  accessToken,
  type McpServerConfig,
  type Options,
  type PermissionMode,
} from '@qoder-ai/qoder-agent-sdk';

export const DEFAULT_ALLOWED_TOOLS: readonly string[] = Object.freeze([
  'Read',
  'Grep',
  'Glob',
  'TodoWrite',
  'Agent',
  'Skill',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git status:*)',
]);

export const GITHUB_MCP_WILDCARD_TOOL = 'mcp__github__*';

const VALID_PERMISSION_MODES = new Set<PermissionMode>([
  'default',
  'acceptEdits',
  'bypassPermissions',
  'yolo',
  'plan',
  'dontAsk',
  'auto',
]);

export const SENSITIVE_ENV_KEYS_TO_STRIP: readonly string[] = Object.freeze([
  'QODER_PERSONAL_ACCESS_TOKEN',
  'QODER_AUTH_TOKEN',
  'INPUT_QODER_PERSONAL_ACCESS_TOKEN',
  'INPUT_GITHUB_TOKEN',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_URL',
  'ACTIONS_RUNTIME_TOKEN',
]);

export interface ActionRawInputs {
  prompt: string;
  qoderPersonalAccessToken: string;
  githubToken?: string;
  model?: string;
  maxTurns?: string;
  permissionMode?: string;
  allowedTools?: string;
  disallowedTools?: string;
  systemPrompt?: string;
  enableGithubMcp?: string;
  githubMcpToolsets?: string;
  githubMcpReadOnly?: string;
  githubMcpBinaryPath?: string;
  githubServerUrl?: string;
  mcpConfig?: string;
  allowProjectConfig?: string;
  workspace: string;
  configDir: string;
  baseEnv?: NodeJS.ProcessEnv;
}

/**
 * Splits a comma- or newline-separated tool list while respecting parentheses,
 * e.g. `Edit, Write, Bash(npm test:*)`.
 */
export function parseToolList(raw?: string): string[] {
  if (!raw || !raw.trim()) {
    return [];
  }

  const result: string[] = [];
  let current = '';
  let parenDepth = 0;

  for (const ch of raw) {
    if (ch === '(') {
      parenDepth += 1;
      current += ch;
    } else if (ch === ')') {
      if (parenDepth > 0) parenDepth -= 1;
      current += ch;
    } else if ((ch === ',' || ch === '\n' || ch === '\r') && parenDepth === 0) {
      const trimmed = current.trim();
      if (trimmed) {
        result.push(trimmed);
      }
      current = '';
    } else {
      current += ch;
    }
  }

  const trailing = current.trim();
  if (trailing) {
    result.push(trailing);
  }

  return Array.from(new Set(result));
}

export function parseBooleanInput(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }
  throw new Error(`Invalid boolean value "${raw}". Expected "true" or "false".`);
}

export function parsePermissionMode(raw?: string): PermissionMode {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return 'default';
  }
  if (!VALID_PERMISSION_MODES.has(trimmed as PermissionMode)) {
    throw new Error(
      `Invalid permission_mode "${trimmed}". Supported values: ${Array.from(VALID_PERMISSION_MODES).join(', ')}.`,
    );
  }
  return trimmed as PermissionMode;
}

export function parseMaxTurns(raw?: string): number | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid max_turns "${trimmed}". Expected a positive integer.`);
  }
  return parsed;
}

export function parseMcpConfigInput(
  raw: string | undefined,
  workspace: string,
): Record<string, McpServerConfig> {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return {};
  }

  let jsonText: string;
  if (trimmed.startsWith('{')) {
    jsonText = trimmed;
  } else {
    const resolvedPath = path.isAbsolute(trimmed)
      ? trimmed
      : path.resolve(workspace, trimmed);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`MCP configuration file not found: ${resolvedPath}`);
    }
    jsonText = fs.readFileSync(resolvedPath, 'utf8');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse mcp_config as JSON: ${msg}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('mcp_config must be a JSON object mapping server names to configurations.');
  }

  const record = parsed as Record<string, unknown>;
  if (
    'mcpServers' in record &&
    record.mcpServers &&
    typeof record.mcpServers === 'object' &&
    !Array.isArray(record.mcpServers)
  ) {
    return record.mcpServers as Record<string, McpServerConfig>;
  }

  return record as Record<string, McpServerConfig>;
}

export function buildGithubMcpServerConfig(params: {
  binaryPath: string;
  githubToken: string;
  toolsets?: string;
  readOnly: boolean;
  githubServerUrl?: string;
}): McpServerConfig {
  const args = ['stdio'];
  if (params.readOnly) {
    args.push('--read-only');
  }

  const env: Record<string, string> = {
    GITHUB_PERSONAL_ACCESS_TOKEN: params.githubToken,
  };

  const toolsets = params.toolsets?.trim();
  if (toolsets) {
    env.GITHUB_TOOLSETS = toolsets;
  }

  if (params.readOnly) {
    env.GITHUB_READ_ONLY = '1';
  }

  const serverUrl = params.githubServerUrl?.trim();
  if (serverUrl && !/^https?:\/\/github\.com\/?$/i.test(serverUrl)) {
    env.GITHUB_HOST = serverUrl.replace(/\/+$/, '');
  }

  return {
    type: 'stdio',
    command: params.binaryPath,
    args,
    env,
  };
}

export function prepareIsolatedConfigDir(actionPath: string, tempRoot?: string): string {
  const baseTemp = tempRoot || process.env.RUNNER_TEMP || os.tmpdir();
  fs.mkdirSync(baseTemp, { recursive: true });
  const configDir = fs.mkdtempSync(path.join(baseTemp, 'qoder-action-config-'));

  const builtInQoderDir = path.join(actionPath, '.qoder');
  if (fs.existsSync(builtInQoderDir)) {
    for (const subdir of ['commands', 'agents', 'skills']) {
      const srcDir = path.join(builtInQoderDir, subdir);
      if (fs.existsSync(srcDir)) {
        const destDir = path.join(configDir, subdir);
        fs.cpSync(srcDir, destDir, { recursive: true });
      }
    }
  }

  return configDir;
}

export function buildSanitizedEnv(
  baseEnv: NodeJS.ProcessEnv,
  configDir: string,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...baseEnv };
  for (const key of SENSITIVE_ENV_KEYS_TO_STRIP) {
    delete env[key];
  }
  env.QODER_CONFIG_DIR = configDir;
  return env;
}

export function buildSdkQueryOptions(inputs: ActionRawInputs): {
  prompt: string;
  options: Options;
} {
  const prompt = inputs.prompt.trim();
  if (!prompt) {
    throw new Error('Input "prompt" is required and cannot be empty.');
  }

  const pat = inputs.qoderPersonalAccessToken.trim();
  if (!pat) {
    throw new Error('Input "qoder_personal_access_token" is required and cannot be empty.');
  }

  const enableGithubMcp = parseBooleanInput(inputs.enableGithubMcp, true);
  const githubMcpReadOnly = parseBooleanInput(inputs.githubMcpReadOnly, false);
  const allowProjectConfig = parseBooleanInput(inputs.allowProjectConfig, false);
  const requestedMode = parsePermissionMode(inputs.permissionMode);
  const maxTurns = parseMaxTurns(inputs.maxTurns);

  const userMcpServers = parseMcpConfigInput(inputs.mcpConfig, inputs.workspace);
  const mcpServers: Record<string, McpServerConfig> = {};

  if (enableGithubMcp) {
    const githubToken = inputs.githubToken?.trim();
    if (!githubToken) {
      throw new Error(
        'Input "github_token" is required when "enable_github_mcp" is true.',
      );
    }
    const binaryPath = inputs.githubMcpBinaryPath?.trim() || 'github-mcp-server';
    mcpServers.github = buildGithubMcpServerConfig({
      binaryPath,
      githubToken,
      toolsets: inputs.githubMcpToolsets ?? 'context,repos,issues,pull_requests',
      readOnly: githubMcpReadOnly,
      githubServerUrl: inputs.githubServerUrl,
    });
  }

  Object.assign(mcpServers, userMcpServers);

  const extraAllowed = parseToolList(inputs.allowedTools);
  const disallowedTools = parseToolList(inputs.disallowedTools);

  const defaultAllowed = [
    ...DEFAULT_ALLOWED_TOOLS,
    ...(enableGithubMcp ? [GITHUB_MCP_WILDCARD_TOOL] : []),
  ];
  const allowedTools = Array.from(new Set([...defaultAllowed, ...extraAllowed]));

  // Daemon-backed queries support default, acceptEdits, auto, and bypassPermissions.
  // Map 'dontAsk' -> 'default' and 'plan' -> 'default' + planMode: true, and attach
  // a non-interactive canUseTool denial handler whenever not bypassing permissions.
  const isBypass = requestedMode === 'bypassPermissions' || requestedMode === 'yolo';
  const effectivePermissionMode: PermissionMode =
    requestedMode === 'dontAsk' || requestedMode === 'plan'
      ? 'default'
      : isBypass
        ? 'bypassPermissions'
        : requestedMode;

  const options: Options = {
    auth: accessToken(pat),
    cwd: inputs.workspace,
    env: buildSanitizedEnv(inputs.baseEnv ?? process.env, inputs.configDir),
    settingSources: allowProjectConfig ? ['user', 'project'] : ['user'],
    strictMcpConfig: true,
    skills: 'all',
    permissionMode: effectivePermissionMode,
    allowedTools,
    persistSession: false,
  };

  if (requestedMode === 'plan') {
    options.planMode = true;
  }

  if (isBypass) {
    options.allowDangerouslySkipPermissions = true;
  } else {
    options.canUseTool = async (toolName, _input, context) => ({
      behavior: 'deny',
      message: `Tool "${toolName}" is not pre-approved in this non-interactive CI workflow. Add it to "allowed_tools" or change "permission_mode" if needed.`,
      toolUseID: context.toolUseID,
    });
  }

  if (disallowedTools.length > 0) {
    options.disallowedTools = disallowedTools;
  }

  if (Object.keys(mcpServers).length > 0) {
    options.mcpServers = mcpServers;
  }

  const model = inputs.model?.trim();
  if (model) {
    options.model = model;
  }

  if (maxTurns !== undefined) {
    options.maxTurns = maxTurns;
  }

  const systemPromptAppend = inputs.systemPrompt?.trim();
  if (systemPromptAppend) {
    options.systemPrompt = {
      type: 'preset',
      preset: 'qodercli',
      append: systemPromptAppend,
    };
  }

  return { prompt, options };
}
