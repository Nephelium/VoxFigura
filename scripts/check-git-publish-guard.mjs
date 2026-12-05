import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_ALLOWLIST_PATH = path.join(SCRIPT_DIR, 'publish-allowlist.json');
const ZERO_SHA = '0000000000000000000000000000000000000000';
const MAX_TEXT_SCAN_BYTES = 512 * 1024;

const SELF_GUARD_PATHS = new Set([
  'scripts/check-git-publish-guard.mjs',
  'scripts/publish-allowlist.json',
]);

const SECRET_PATTERNS = [
  {
    rule: 'private_key',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    message: 'Private key block detected',
  },
  {
    rule: 'api_token',
    regex: /\bsk-[A-Za-z0-9_-]{20,}\b/,
    message: 'Potential secret API key (sk-*) detected',
  },
  {
    rule: 'github_token',
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
    message: 'Potential GitHub token detected',
  },
  {
    rule: 'aws_key',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
    message: 'Potential AWS access key detected',
  },
  {
    rule: 'env_secret',
    regex:
      /\b(?:ZHIHU_ACCESS_SECRET|ZHIHU_OAUTH_APP_KEY|LLM_API_KEY|OPENAI_API_KEY|DEEPSEEK_API_KEY)\s*=\s*["']?(?!your_|replace_|example|<|\$\{|process\.env)([A-Za-z0-9_./+=-]{12,})["']?/,
    message: 'Hardcoded secret assignment detected',
  },
];

const LOCAL_PATH_PATTERN = /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`<>]+/i;
const INTERNAL_CHAT_PATTERNS = [
  new RegExp('\\u79cb\\u53f6'),
  new RegExp('\\u4e95\\u97f6\\u5b50'),
];

export function normalizeRelPath(relPath) {
  return String(relPath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

export function loadAllowlist(configPath = DEFAULT_ALLOWLIST_PATH) {
  const raw = fs.readFileSync(configPath, 'utf8');
  return JSON.parse(raw);
}

function isAllowedDocsFile(norm, allowlist) {
  if (allowlist.allowedDocsExactFiles.includes(norm)) {
    return true;
  }
  const lower = norm.toLowerCase();
  for (const dirRule of allowlist.allowedDocsImageDirs) {
    if (!norm.startsWith(dirRule.prefix)) {
      continue;
    }
    const rest = norm.slice(dirRule.prefix.length);
    if (!rest || rest.includes('/')) {
      continue;
    }
    if (dirRule.extensions.some((ext) => lower.endsWith(ext))) {
      return true;
    }
  }
  return false;
}

function isExtensionAllowlisted(norm, allowlist) {
  if (allowlist.extensionAllowlistExact.includes(norm)) {
    return true;
  }
  const lower = norm.toLowerCase();
  return allowlist.extensionAllowlistSuffixes.some((rule) => {
    if (!norm.startsWith(rule.prefix)) {
      return false;
    }
    const rest = norm.slice(rule.prefix.length);
    return Boolean(rest) && !rest.includes('/') && lower.endsWith(rule.suffix);
  });
}

export function validateFileEntry(relPath, sizeBytes, allowlist) {
  const norm = normalizeRelPath(relPath);
  const violations = [];

  if (!norm) {
    violations.push({ rule: 'empty_path', message: 'Empty file path is not allowed' });
    return { ok: false, violations };
  }

  for (const pattern of allowlist.blockedPathPatterns) {
    if (pattern === '(^|/)\\.env(\\..+)?$' && norm === '.env.example') {
      continue;
    }
    const re = new RegExp(pattern, 'u');
    if (re.test(norm)) {
      violations.push({
        rule: 'blocked_path',
        message: `Blocked path pattern (${pattern})`,
      });
    }
  }

  if (!norm.includes('/')) {
    if (!allowlist.allowedRootFiles.includes(norm)) {
      violations.push({
        rule: 'root_allowlist',
        message: 'Root-level file is not in allowedRootFiles allowlist',
      });
    }
  } else {
    const topDir = norm.split('/')[0];
    if (!allowlist.allowedTopLevelDirs.includes(topDir)) {
      violations.push({
        rule: 'top_dir_allowlist',
        message: `Top-level directory "${topDir}" is not in allowedTopLevelDirs allowlist`,
      });
    }
  }

  if (norm.startsWith('docs/') && !isAllowedDocsFile(norm, allowlist)) {
    violations.push({
      rule: 'docs_allowlist',
      message: 'File under docs/ is not in the public docs allowlist',
    });
  }

  const lower = norm.toLowerCase();
  if ((lower.endsWith('.html') || lower.endsWith('.htm')) && !allowlist.htmlAllowlistExact.includes(norm)) {
    violations.push({
      rule: 'html_allowlist',
      message: 'HTML file is not in htmlAllowlistExact',
    });
  }

  const matchedBlockedExt = allowlist.blockedExtensions.find((ext) => lower.endsWith(ext));
  if (matchedBlockedExt && !isExtensionAllowlisted(norm, allowlist)) {
    violations.push({
      rule: 'blocked_extension',
      message: `Extension "${matchedBlockedExt}" is blocked unless explicitly allowlisted`,
    });
  }

  if (typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes > allowlist.maxFileBytes) {
    if (!allowlist.largeFileAllowlist.includes(norm)) {
      const mib = (sizeBytes / (1024 * 1024)).toFixed(2);
      violations.push({
        rule: 'max_file_bytes',
        message: `File size ${mib} MiB exceeds limit and is not in largeFileAllowlist`,
      });
    }
  }

  return { ok: violations.length === 0, violations };
}

export function scanTextForSecrets(text, relPath) {
  const norm = normalizeRelPath(relPath);
  if (SELF_GUARD_PATHS.has(norm)) {
    return [];
  }
  const findings = [];
  for (const item of SECRET_PATTERNS) {
    if (item.rule === 'env_secret' && norm === '.env.example') {
      continue;
    }
    if (item.regex.test(text)) {
      findings.push({ rule: item.rule, message: item.message });
    }
  }
  return findings;
}

export function scanAddedLinesForLeaks(addedLines, relPath) {
  const norm = normalizeRelPath(relPath);
  if (SELF_GUARD_PATHS.has(norm)) {
    return [];
  }
  const findings = [];
  const seen = new Set();
  const pushFinding = (finding) => {
    const key = `${finding.rule}:${finding.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      findings.push(finding);
    }
  };

  for (const line of addedLines) {
    for (const f of scanTextForSecrets(line, norm)) {
      pushFinding(f);
    }
    if (LOCAL_PATH_PATTERN.test(line)) {
      pushFinding({
        rule: 'local_machine_path',
        message: 'Machine-specific user directory path detected in added line',
      });
    }
    for (const marker of INTERNAL_CHAT_PATTERNS) {
      if (marker.test(line)) {
        pushFinding({
          rule: 'internal_marker',
          message: 'Internal personal/assistant marker detected in added line',
        });
      }
    }
  }
  return findings;
}

function runGitBuffer(args, repoRoot = REPO_ROOT) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: repoRoot,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function runGitText(args, repoRoot = REPO_ROOT) {
  return runGitBuffer(args, repoRoot).toString('utf8');
}

function splitNullRecords(buf) {
  const out = [];
  let start = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) {
      if (i > start) {
        out.push(buf.subarray(start, i).toString('utf8'));
      }
      start = i + 1;
    }
  }
  if (start < buf.length) {
    out.push(buf.subarray(start).toString('utf8'));
  }
  return out;
}

function isBinaryBuffer(buf) {
  return buf.includes(0);
}

function parseAddedLinesByFile(diffText) {
  const byFile = new Map();
  let currentFile = null;
  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      currentFile = null;
      continue;
    }
    if (rawLine.startsWith('+++ ')) {
      const target = rawLine.slice(4).trim();
      if (target === '/dev/null') {
        currentFile = null;
      } else {
        currentFile = normalizeRelPath(target.startsWith('b/') ? target.slice(2) : target);
        if (!byFile.has(currentFile)) {
          byFile.set(currentFile, []);
        }
      }
      continue;
    }
    if (currentFile && rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      byFile.get(currentFile).push(rawLine.slice(1));
    }
  }
  return byFile;
}

function getBlobSize(revSpec, repoRoot = REPO_ROOT) {
  const raw = runGitText(['cat-file', '-s', revSpec], repoRoot).trim();
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function addIssues(issueMap, relPath, issues) {
  if (!issues.length) {
    return;
  }
  const key = normalizeRelPath(relPath);
  if (!issueMap.has(key)) {
    issueMap.set(key, []);
  }
  issueMap.get(key).push(...issues);
}

function checkAllTracked(allowlist, repoRoot = REPO_ROOT) {
  const issueMap = new Map();
  const tracked = splitNullRecords(runGitBuffer(['ls-files', '-z'], repoRoot));
  for (const relPath of tracked) {
    const absPath = path.join(repoRoot, relPath);
    let sizeBytes;
    let buf = null;
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      const st = fs.statSync(absPath);
      sizeBytes = st.size;
      if (sizeBytes <= MAX_TEXT_SCAN_BYTES) {
        buf = fs.readFileSync(absPath);
      }
    } else {
      sizeBytes = getBlobSize(`HEAD:${relPath}`, repoRoot);
    }

    const res = validateFileEntry(relPath, sizeBytes, allowlist);
    addIssues(issueMap, relPath, res.violations);

    if (buf && !isBinaryBuffer(buf)) {
      addIssues(issueMap, relPath, scanTextForSecrets(buf.toString('utf8'), relPath));
    }
  }
  return { checkedCount: tracked.length, issueMap };
}

function checkStaged(allowlist, repoRoot = REPO_ROOT) {
  const issueMap = new Map();
  const staged = splitNullRecords(
    runGitBuffer(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], repoRoot),
  );
  for (const relPath of staged) {
    const sizeBytes = getBlobSize(`:${relPath}`, repoRoot);
    const res = validateFileEntry(relPath, sizeBytes, allowlist);
    addIssues(issueMap, relPath, res.violations);

    if (typeof sizeBytes === 'number' && sizeBytes <= MAX_TEXT_SCAN_BYTES) {
      const buf = runGitBuffer(['show', `:${relPath}`], repoRoot);
      if (!isBinaryBuffer(buf)) {
        addIssues(issueMap, relPath, scanTextForSecrets(buf.toString('utf8'), relPath));
      }
    }
  }

  const diffText = runGitText(['diff', '--cached', '-U0'], repoRoot);
  const addedByFile = parseAddedLinesByFile(diffText);
  for (const [relPath, addedLines] of addedByFile.entries()) {
    addIssues(issueMap, relPath, scanAddedLinesForLeaks(addedLines, relPath));
  }
  return { checkedCount: staged.length, issueMap };
}

function readPushRefsFromStdin() {
  if (process.stdin.isTTY) {
    return [];
  }
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch {
    return [];
  }
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [localRef, localSha, remoteRef, remoteSha] = line.split(/\s+/);
      return { localRef, localSha, remoteRef, remoteSha };
    });
}

function checkTreeAtCommit(commitSha, allowlist, issueMap, repoRoot = REPO_ROOT) {
  const entries = splitNullRecords(runGitBuffer(['ls-tree', '-r', '-l', '-z', commitSha], repoRoot));
  for (const rec of entries) {
    const tabIdx = rec.indexOf('\t');
    if (tabIdx === -1) {
      continue;
    }
    const meta = rec.slice(0, tabIdx).trim().split(/\s+/);
    const sizeRaw = meta[3];
    const sizeBytes = sizeRaw === '-' ? undefined : Number(sizeRaw);
    const relPath = rec.slice(tabIdx + 1);
    const res = validateFileEntry(relPath, sizeBytes, allowlist);
    addIssues(issueMap, relPath, res.violations);
  }
  return entries.length;
}

function checkPush(allowlist, repoRoot = REPO_ROOT) {
  const issueMap = new Map();
  let refs = readPushRefsFromStdin();
  if (!refs.length) {
    const headSha = runGitText(['rev-parse', 'HEAD'], repoRoot).trim();
    refs = [{ localRef: 'HEAD', localSha: headSha, remoteRef: '', remoteSha: ZERO_SHA }];
  }

  let checkedCount = 0;
  for (const ref of refs) {
    if (!ref.localSha || ref.localSha === ZERO_SHA) {
      continue;
    }
    checkedCount += checkTreeAtCommit(ref.localSha, allowlist, issueMap, repoRoot);

    let revOut = '';
    if (!ref.remoteSha || ref.remoteSha === ZERO_SHA) {
      revOut = runGitText(['rev-list', ref.localSha, '--not', '--remotes'], repoRoot).trim();
      if (!revOut) {
        revOut = ref.localSha;
      }
    } else {
      revOut = runGitText(['rev-list', ref.localSha, `^${ref.remoteSha}`], repoRoot).trim();
    }

    const commits = revOut.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (const commit of commits) {
      const changed = splitNullRecords(
        runGitBuffer(['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '--diff-filter=AM', '-z', commit], repoRoot),
      );
      for (const relPath of changed) {
        const sizeBytes = getBlobSize(`${commit}:${relPath}`, repoRoot);
        const res = validateFileEntry(relPath, sizeBytes, allowlist);
        addIssues(issueMap, `${relPath} (@${commit.slice(0, 7)})`, res.violations);
      }

      const commitDiff = runGitText(['show', '--format=', '-U0', commit], repoRoot);
      const addedByFile = parseAddedLinesByFile(commitDiff);
      for (const [relPath, addedLines] of addedByFile.entries()) {
        const findings = scanAddedLinesForLeaks(addedLines, relPath);
        if (findings.length) {
          addIssues(issueMap, `${relPath} (@${commit.slice(0, 7)})`, findings);
        }
      }
    }
  }
  return { checkedCount, issueMap };
}

function main() {
  const args = process.argv.slice(2);
  const mode = args.includes('--staged') ? 'staged' : args.includes('--push') ? 'push' : 'all';
  const allowlist = loadAllowlist();

  let result;
  if (mode === 'staged') {
    result = checkStaged(allowlist);
  } else if (mode === 'push') {
    result = checkPush(allowlist);
  } else {
    result = checkAllTracked(allowlist);
  }

  if (result.issueMap.size > 0) {
    console.error(`[publish-guard:${mode}] BLOCKED (${result.issueMap.size} file(s) violated publish rules):`);
    for (const [filePath, issues] of result.issueMap.entries()) {
      console.error(`  - ${filePath}`);
      for (const issue of issues) {
        console.error(`      * [${issue.rule}] ${issue.message}`);
      }
    }
    console.error(
      '\nAction: remove/unstage restricted files (git reset HEAD <file> or git rm --cached <file>), keep them local in .gitignore, or explicitly register approved public entries in scripts/publish-allowlist.json.',
    );
    process.exit(1);
  }

  console.log(`[publish-guard:${mode}] PASS (${result.checkedCount} item(s) checked).`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
