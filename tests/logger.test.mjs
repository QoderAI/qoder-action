import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  escapeWorkflowCommandValue,
  maskSensitiveData,
  SdkStreamFormatter,
  writeGithubOutputs,
} from '../dist/logger.js';

test('maskSensitiveData masks sensitive keys recursively and handles circular objects', () => {
  const payload = {
    repo: 'octo/demo',
    keyword: 'pull_request',
    githubToken: 'ghs_secret',
    nested: {
      authorizationHeader: 'Bearer xyz',
      safeCount: 3,
    },
    items: [{ api_key: 'k123', apiKey: 'k456', label: 'ok' }],
  };
  payload.self = payload;

  const masked = maskSensitiveData(payload);
  assert.equal(masked.repo, 'octo/demo');
  assert.equal(masked.keyword, 'pull_request');
  assert.equal(masked.githubToken, '******');
  assert.equal(masked.nested.authorizationHeader, '******');
  assert.equal(masked.nested.safeCount, 3);
  assert.equal(masked.items[0].api_key, '******');
  assert.equal(masked.items[0].apiKey, '******');
  assert.equal(masked.items[0].label, 'ok');
  assert.equal(masked.self, '[Circular]');
});

test('escapeWorkflowCommandValue escapes percent, CR, and LF', () => {
  assert.equal(escapeWorkflowCommandValue('100%\r\ndone'), '100%25%0D%0Adone');
});

test('writeGithubOutputs formats single-line and multi-line values safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-out-'));
  try {
    const outPath = path.join(tmpDir, 'github_output');
    writeGithubOutputs(outPath, {
      session_id: 'sess-123',
      result: 'Line 1\nLine 2',
      error: '',
    });

    const content = fs.readFileSync(outPath, 'utf8');
    assert.match(content, /^session_id=sess-123$/m);
    assert.match(content, /result<<QODER_EOF_[a-f0-9]+\nLine 1\nLine 2\nQODER_EOF_[a-f0-9]+/);
    assert.match(content, /^error=$/m);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SdkStreamFormatter tracks 1.x session init, subagents, tool errors, and results', () => {
  const capturedStdout = [];
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    capturedStdout.push(String(chunk));
    return true;
  };

  const formatter = new SdkStreamFormatter({ stepDebug: false });
  try {
    formatter.handleMessage({
      type: 'system',
      subtype: 'init',
      session_id: 'sess-abc-1',
      qodercli_version: '1.2.7',
      model: 'performance',
      mcp_servers: [{ name: 'github', status: 'connected' }],
    });

    // Parent delegates to subagent
    formatter.handleMessage({
      type: 'assistant',
      session_id: 'sess-abc-1',
      parent_tool_use_id: null,
      uuid: 'u1',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Reviewing pull request...' },
          {
            type: 'tool_use',
            id: 'agent-call-1',
            name: 'Agent',
            input: { subagent_type: 'code-analyzer', description: 'Analyze PR logic' },
          },
        ],
      },
    });

    formatter.handleMessage({
      type: 'system',
      subtype: 'task_started',
      task_id: 'task-1',
      tool_use_id: 'agent-call-1',
      subagent_type: 'code-analyzer',
      description: 'Analyze PR logic',
      uuid: 'u-task-1',
      session_id: 'sess-abc-1',
    });

    // Subagent child tool call & failed tool result
    formatter.handleMessage({
      type: 'assistant',
      session_id: 'sess-abc-1',
      parent_tool_use_id: 'agent-call-1',
      uuid: 'u2',
      message: {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'tool-1',
            name: 'mcp__github__pull_request_read',
            input: { owner: 'octo', repo: 'demo', pullNumber: 1, token: 'secret' },
          },
        ],
      },
    });

    formatter.handleMessage({
      type: 'user',
      session_id: 'sess-abc-1',
      parent_tool_use_id: 'agent-call-1',
      uuid: 'u3',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'tool-1',
            is_error: true,
            content: [{ type: 'text', text: 'HTTP 404 Pull Request Not Found' }],
          },
        ],
      },
    });

    // Transcript-only replay message should be ignored
    formatter.handleMessage({
      type: 'assistant',
      session_id: 'sess-abc-1',
      parent_tool_use_id: null,
      isVisibleInTranscriptOnly: true,
      uuid: 'u-replay',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'SHOULD_NOT_APPEAR_IN_LOGS' }],
      },
    });

    formatter.handleMessage({
      type: 'system',
      subtype: 'task_notification',
      task_id: 'task-1',
      tool_use_id: 'agent-call-1',
      status: 'completed',
      output_file: '',
      summary: 'Done',
      usage: { duration_ms: 1200, tool_uses: 1 },
      uuid: 'u-task-end',
      session_id: 'sess-abc-1',
    });

    formatter.handleMessage({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'All checks look great!',
      num_turns: 2,
      duration_ms: 3400,
      duration_api_ms: 3000,
      total_credits: 1.5,
      stop_reason: 'end_turn',
      total_cost_usd: 0,
      usage: {},
      modelUsage: {},
      permission_denials: [],
      uuid: 'u4',
      session_id: 'sess-abc-1',
    });
  } finally {
    process.stdout.write = origWrite;
  }

  const logOutput = capturedStdout.join('');
  assert.match(logOutput, /qodercli 1\.2\.7, model: performance/);
  assert.match(logOutput, /\[Subagent Started\].*code-analyzer/);
  assert.match(logOutput, /\[code-analyzer\].*\[Tool Call\].*mcp__github__pull_request_read/);
  assert.match(logOutput, /\[code-analyzer\].*\[Tool Error\].*mcp__github__pull_request_read/);
  assert.match(logOutput, /\[Subagent completed\].*code-analyzer/);
  assert.match(logOutput, /credits: 1\.5/);
  assert.ok(!logOutput.includes('SHOULD_NOT_APPEAR_IN_LOGS'));

  assert.deepEqual(formatter.getSummary(), {
    sessionId: 'sess-abc-1',
    resultText: 'All checks look great!',
    isError: false,
    errorMessage: '',
  });

  const errorFormatter = new SdkStreamFormatter();
  errorFormatter.handleMessage({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    errors: ['Authentication expired'],
    num_turns: 1,
    duration_ms: 500,
    duration_api_ms: 400,
    stop_reason: null,
    total_cost_usd: 0,
    usage: {},
    modelUsage: {},
    permission_denials: [],
    uuid: 'u5',
    session_id: 'sess-err-1',
  });

  assert.deepEqual(errorFormatter.getSummary(), {
    sessionId: 'sess-err-1',
    resultText: '',
    isError: true,
    errorMessage: 'Authentication expired',
  });
});
