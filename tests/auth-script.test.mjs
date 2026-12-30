import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'scripts',
  'configure-qoder-auth.sh',
);

test('configure-qoder-auth.sh uses explicit INPUT_GITHUB_TOKEN override without OIDC', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-auth-test-'));
  const outputPath = path.join(tmpDir, 'github_output');
  try {
    const stdout = execFileSync('bash', [SCRIPT_PATH], {
      cwd: tmpDir,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        INPUT_GITHUB_TOKEN: 'ghp_custom_override_token',
        GITHUB_OUTPUT: outputPath,
      },
    });
    assert.match(stdout, /::add-mask::ghp_custom_override_token/);
    assert.equal(fs.readFileSync(outputPath, 'utf8').trim(), 'github_token=ghp_custom_override_token');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('configure-qoder-auth.sh skips OIDC exchange cleanly when enable_github_mcp=false and OIDC is absent', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-auth-test-'));
  const outputPath = path.join(tmpDir, 'github_output');
  try {
    const stdout = execFileSync('bash', [SCRIPT_PATH], {
      cwd: tmpDir,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        INPUT_ENABLE_GITHUB_MCP: 'false',
        GITHUB_OUTPUT: outputPath,
      },
    });
    assert.match(stdout, /Skipping GitHub App OIDC token exchange/);
    assert.equal(fs.existsSync(outputPath), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('configure-qoder-auth.sh fails with actionable error when id-token permission is missing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-auth-test-'));
  try {
    assert.throws(
      () =>
        execFileSync('bash', [SCRIPT_PATH], {
          cwd: tmpDir,
          encoding: 'utf8',
          stdio: 'pipe',
          env: {
            PATH: process.env.PATH,
            QODER_PERSONAL_ACCESS_TOKEN: 'qoder_pat_123',
            GITHUB_SERVER_URL: 'https://github.com',
            GITHUB_REPOSITORY: 'owner/repo',
          },
        }),
      /permissions: id-token: write/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('configure-qoder-auth.sh exchanges OIDC token and configures qoderai[bot] git identity', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-auth-test-'));
  const outputPath = path.join(tmpDir, 'github_output');

  execFileSync('git', ['init'], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://x-access-token:old_leaked_token@github.com/owner/repo.git'], {
    cwd: tmpDir,
    stdio: 'ignore',
  });
  execFileSync(
    'git',
    ['config', 'http.https://github.com/.extraheader', 'AUTHORIZATION: basic c2VjcmV0'],
    { cwd: tmpDir, stdio: 'ignore' },
  );

  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/oidc')) {
      assert.equal(req.headers.authorization, 'Bearer actions_req_token');
      assert.match(req.url, /audience=qoder-action/);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ value: 'mock_oidc_jwt' }));
      return;
    }
    if (req.url === '/exchange' && req.method === 'POST') {
      assert.equal(req.headers.authorization, 'Bearer mock_oidc_jwt');
      assert.equal(req.headers['x-qoder-personal-access-token'], 'qoder_pat_secret');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: 'ghs_qoderai_installation_token' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const { stdout } = await execFileAsync('bash', [SCRIPT_PATH], {
      cwd: tmpDir,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        QODER_PERSONAL_ACCESS_TOKEN: 'qoder_pat_secret',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'owner/repo',
        ACTIONS_ID_TOKEN_REQUEST_URL: `http://127.0.0.1:${port}/oidc?api-version=2.0`,
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'actions_req_token',
        QODER_GITHUB_TOKEN_EXCHANGE_URL: `http://127.0.0.1:${port}/exchange`,
        GITHUB_OUTPUT: outputPath,
      },
    });

    assert.match(stdout, /::add-mask::ghs_qoderai_installation_token/);
    assert.match(stdout, /Authenticated as qoderai\[bot\]/);
    assert.equal(
      fs.readFileSync(outputPath, 'utf8').trim(),
      'github_token=ghs_qoderai_installation_token',
    );

    const userName = execFileSync('git', ['config', 'user.name'], {
      cwd: tmpDir,
      encoding: 'utf8',
    }).trim();
    const userEmail = execFileSync('git', ['config', 'user.email'], {
      cwd: tmpDir,
      encoding: 'utf8',
    }).trim();
    const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: tmpDir,
      encoding: 'utf8',
    }).trim();
    const gitConfigRaw = fs.readFileSync(path.join(tmpDir, '.git', 'config'), 'utf8');

    assert.equal(userName, 'qoderai[bot]');
    assert.equal(userEmail, '215938697+qoderai[bot]@users.noreply.github.com');
    // Default keeps .git/config completely credential-free and strips extraheader
    assert.equal(remoteUrl, 'https://github.com/owner/repo.git');
    assert.ok(!gitConfigRaw.includes('ghs_qoderai_installation_token'));
    assert.ok(!gitConfigRaw.includes('old_leaked_token'));
    assert.ok(!gitConfigRaw.includes('extraheader'));

    // Opt-in persist_git_credentials=true writes x-access-token when explicitly requested
    await execFileAsync('bash', [SCRIPT_PATH], {
      cwd: tmpDir,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        QODER_PERSONAL_ACCESS_TOKEN: 'qoder_pat_secret',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'owner/repo',
        ACTIONS_ID_TOKEN_REQUEST_URL: `http://127.0.0.1:${port}/oidc?api-version=2.0`,
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'actions_req_token',
        QODER_GITHUB_TOKEN_EXCHANGE_URL: `http://127.0.0.1:${port}/exchange`,
        INPUT_PERSIST_GIT_CREDENTIALS: 'true',
        GITHUB_OUTPUT: outputPath,
      },
    });
    const persistedRemoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: tmpDir,
      encoding: 'utf8',
    }).trim();
    assert.equal(
      persistedRemoteUrl,
      'https://x-access-token:ghs_qoderai_installation_token@github.com/owner/repo.git',
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
