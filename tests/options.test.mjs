import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildGithubMcpServerConfig,
  buildSdkQueryOptions,
  DEFAULT_ALLOWED_TOOLS,
  GITHUB_MCP_WILDCARD_TOOL,
  parseBooleanInput,
  parseMaxTurns,
  parseMcpConfigInput,
  parsePermissionMode,
  parseToolList,
  prepareIsolatedConfigDir,
} from '../dist/options.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parseToolList splits commas and newlines while preserving parentheses', () => {
  const raw = `
    Edit, Write,
    Bash(npm test:*),
    Bash(node -e "console.log(1,2)":*),
    Edit
  `;
  assert.deepEqual(parseToolList(raw), [
    'Edit',
    'Write',
    'Bash(npm test:*)',
    'Bash(node -e "console.log(1,2)":*)',
  ]);
  assert.deepEqual(parseToolList(''), []);
  assert.deepEqual(parseToolList(undefined), []);
});

test('parseBooleanInput, parsePermissionMode, and parseMaxTurns validate inputs', () => {
  assert.equal(parseBooleanInput(undefined, true), true);
  assert.equal(parseBooleanInput('', false), false);
  assert.equal(parseBooleanInput('TRUE', false), true);
  assert.equal(parseBooleanInput('false', true), false);
  assert.throws(() => parseBooleanInput('maybe', true), /Invalid boolean value/);

  assert.equal(parsePermissionMode(undefined), 'default');
  assert.equal(parsePermissionMode('acceptEdits'), 'acceptEdits');
  assert.equal(parsePermissionMode('bypassPermissions'), 'bypassPermissions');
  assert.throws(() => parsePermissionMode('invalidMode'), /Invalid permission_mode/);

  assert.equal(parseMaxTurns(undefined), undefined);
  assert.equal(parseMaxTurns('15'), 15);
  assert.throws(() => parseMaxTurns('0'), /Invalid max_turns/);
  assert.throws(() => parseMaxTurns('-3'), /Invalid max_turns/);
  assert.throws(() => parseMaxTurns('2.5'), /Invalid max_turns/);
});

test('parseMcpConfigInput supports inline JSON, mcpServers wrapper, and file paths', () => {
  const direct = parseMcpConfigInput(
    JSON.stringify({ custom: { command: 'node', args: ['server.js'] } }),
    REPO_ROOT,
  );
  assert.deepEqual(direct, {
    custom: { command: 'node', args: ['server.js'] },
  });

  const wrapped = parseMcpConfigInput(
    JSON.stringify({
      mcpServers: { docs: { type: 'http', url: 'https://example.com/mcp' } },
    }),
    REPO_ROOT,
  );
  assert.deepEqual(wrapped, {
    docs: { type: 'http', url: 'https://example.com/mcp' },
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-mcp-test-'));
  try {
    const filePath = path.join(tmpDir, 'mcp.json');
    fs.writeFileSync(
      filePath,
      JSON.stringify({ mcpServers: { local_tool: { command: 'echo' } } }),
      'utf8',
    );
    const fromFile = parseMcpConfigInput('mcp.json', tmpDir);
    assert.deepEqual(fromFile, { local_tool: { command: 'echo' } });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildGithubMcpServerConfig configures stdio, read-only, and GHES GITHUB_HOST', () => {
  const standard = buildGithubMcpServerConfig({
    binaryPath: '/tmp/bin/github-mcp-server',
    githubToken: 'ghs_123',
    toolsets: 'context,repos,issues,pull_requests',
    readOnly: false,
    githubServerUrl: 'https://github.com',
  });
  assert.deepEqual(standard, {
    type: 'stdio',
    command: '/tmp/bin/github-mcp-server',
    args: ['stdio'],
    env: {
      GITHUB_PERSONAL_ACCESS_TOKEN: 'ghs_123',
      GITHUB_TOOLSETS: 'context,repos,issues,pull_requests',
    },
  });

  const ghesReadOnly = buildGithubMcpServerConfig({
    binaryPath: '/tmp/bin/github-mcp-server',
    githubToken: 'ghp_enterprise',
    toolsets: 'repos,pull_requests',
    readOnly: true,
    githubServerUrl: 'https://github.acme.corp/',
  });
  assert.deepEqual(ghesReadOnly, {
    type: 'stdio',
    command: '/tmp/bin/github-mcp-server',
    args: ['stdio', '--read-only'],
    env: {
      GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_enterprise',
      GITHUB_TOOLSETS: 'repos,pull_requests',
      GITHUB_READ_ONLY: '1',
      GITHUB_HOST: 'https://github.acme.corp',
    },
  });
});

test('prepareIsolatedConfigDir copies built-in .qoder skills cleanly', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-cfg-root-'));
  try {
    const configDir = prepareIsolatedConfigDir(REPO_ROOT, tmpRoot);
    assert.ok(fs.existsSync(path.join(configDir, 'skills', 'review-pr', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(configDir, 'skills', 'assistant', 'SKILL.md')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('buildSdkQueryOptions wires PAT auth, sanitized env, permissions, and native GitHub MCP', () => {
  const { prompt, options } = buildSdkQueryOptions({
    prompt: '  /review-pr REPO:octo/demo PR_NUMBER:42  ',
    qoderPersonalAccessToken: 'qoder_pat_secret',
    githubToken: 'ghs_workflow_token',
    model: 'performance',
    maxTurns: '20',
    permissionMode: 'bypassPermissions',
    allowedTools: 'Edit, Bash(npm test:*)',
    disallowedTools: 'Bash(rm:*)',
    systemPrompt: 'Always respond in Chinese.',
    enableGithubMcp: 'true',
    githubMcpBinaryPath: '/opt/github-mcp-server',
    githubServerUrl: 'https://github.com',
    workspace: '/workspace/demo',
    configDir: '/tmp/qoder-config-1',
    baseEnv: {
      PATH: '/usr/bin',
      QODER_PERSONAL_ACCESS_TOKEN: 'should_be_stripped',
      QODER_AUTH_TOKEN: 'should_be_stripped',
      INPUT_QODER_PERSONAL_ACCESS_TOKEN: 'should_be_stripped',
      INPUT_GITHUB_TOKEN: 'should_be_stripped',
      GITHUB_TOKEN: 'should_be_stripped',
      GH_TOKEN: 'should_be_stripped',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'should_be_stripped',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://vstoken.actions.githubusercontent.com',
      ACTIONS_RUNTIME_TOKEN: 'should_be_stripped',
    },
  });

  assert.equal(prompt, '/review-pr REPO:octo/demo PR_NUMBER:42');
  assert.deepEqual(options.auth, {
    type: 'accessToken',
    accessToken: 'qoder_pat_secret',
  });
  assert.equal(options.cwd, '/workspace/demo');
  assert.equal(options.model, 'performance');
  assert.equal(options.maxTurns, 20);
  assert.equal(options.permissionMode, 'bypassPermissions');
  assert.equal(options.allowDangerouslySkipPermissions, true);
  assert.deepEqual(options.settingSources, ['user']);
  assert.equal(options.strictMcpConfig, true);
  assert.equal(options.skills, 'all');
  assert.equal(options.persistSession, false);
  assert.deepEqual(options.systemPrompt, {
    type: 'preset',
    preset: 'qodercli',
    append: 'Always respond in Chinese.',
  });

  // Verify sensitive tokens are stripped from child process environment
  assert.equal(options.env?.QODER_CONFIG_DIR, '/tmp/qoder-config-1');
  assert.equal(options.env?.QODER_PERSONAL_ACCESS_TOKEN, undefined);
  assert.equal(options.env?.QODER_AUTH_TOKEN, undefined);
  assert.equal(options.env?.INPUT_QODER_PERSONAL_ACCESS_TOKEN, undefined);
  assert.equal(options.env?.INPUT_GITHUB_TOKEN, undefined);
  assert.equal(options.env?.GITHUB_TOKEN, undefined);
  assert.equal(options.env?.GH_TOKEN, undefined);
  assert.equal(options.env?.ACTIONS_ID_TOKEN_REQUEST_TOKEN, undefined);
  assert.equal(options.env?.ACTIONS_ID_TOKEN_REQUEST_URL, undefined);
  assert.equal(options.env?.ACTIONS_RUNTIME_TOKEN, undefined);

  // Verify allowed and disallowed tools
  for (const toolName of DEFAULT_ALLOWED_TOOLS) {
    assert.ok(options.allowedTools?.includes(toolName));
  }
  assert.ok(options.allowedTools?.includes(GITHUB_MCP_WILDCARD_TOOL));
  assert.ok(options.allowedTools?.includes('Edit'));
  assert.ok(options.allowedTools?.includes('Bash(npm test:*)'));
  assert.deepEqual(options.disallowedTools, ['Bash(rm:*)']);
  assert.ok(options.mcpServers?.github);
});

test('buildSdkQueryOptions disables GitHub MCP cleanly and normalizes daemon permission modes', async () => {
  const { options } = buildSdkQueryOptions({
    prompt: 'Explain architecture',
    qoderPersonalAccessToken: 'qoder_pat_secret',
    permissionMode: 'dontAsk',
    enableGithubMcp: 'false',
    workspace: '/workspace/demo',
    configDir: '/tmp/qoder-config-2',
    baseEnv: {},
  });

  assert.equal(options.mcpServers, undefined);
  assert.ok(!options.allowedTools?.includes(GITHUB_MCP_WILDCARD_TOOL));
  assert.equal(options.permissionMode, 'default');
  assert.equal(options.allowDangerouslySkipPermissions, undefined);
  assert.equal(typeof options.canUseTool, 'function');
  const decision = await options.canUseTool('Write', {}, { toolUseID: 'tu-1' });
  assert.equal(decision.behavior, 'deny');

  const planBuilt = buildSdkQueryOptions({
    prompt: 'Plan migration',
    qoderPersonalAccessToken: 'qoder_pat_secret',
    permissionMode: 'plan',
    enableGithubMcp: 'false',
    workspace: '/workspace/demo',
    configDir: '/tmp/qoder-config-3',
    baseEnv: {},
  });
  assert.equal(planBuilt.options.permissionMode, 'default');
  assert.equal(planBuilt.options.planMode, true);

  const projectEnabled = buildSdkQueryOptions({
    prompt: 'Trusted repo task',
    qoderPersonalAccessToken: 'qoder_pat_secret',
    enableGithubMcp: 'false',
    allowProjectConfig: 'true',
    workspace: '/workspace/demo',
    configDir: '/tmp/qoder-config-4',
    baseEnv: {},
  });
  assert.deepEqual(projectEnabled.options.settingSources, ['user', 'project']);
  assert.equal(projectEnabled.options.strictMcpConfig, true);
});
