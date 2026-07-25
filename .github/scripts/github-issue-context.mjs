import fs from 'node:fs/promises';
import process from 'node:process';

async function writeOutput(name, value) {
  const outputPath = process.env.GITHUB_OUTPUT;

  if (!outputPath) {
    return;
  }

  const delimiter = `__EOF_${name}_${Date.now()}__`;
  await fs.appendFile(outputPath, `${name}<<${delimiter}\n${value ?? ''}\n${delimiter}\n`);
}

function safeTrim(value) {
  return value ? String(value).trim() : '';
}

function extractIssueNumbers(text, repository) {
  const numbers = new Set();
  const repo = safeTrim(repository);

  const sameRepoHash = /(?:^|[^\w/])#([1-9]\d{0,6})\b/g;
  for (const match of text.matchAll(sameRepoHash)) {
    numbers.add(Number(match[1]));
  }

  const repoScopedHash = /([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9]\d{0,6})\b/g;
  for (const match of text.matchAll(repoScopedHash)) {
    if (repo && match[1].toLowerCase() === repo.toLowerCase()) {
      numbers.add(Number(match[2]));
    }
  }

  const issueUrl =
    /https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/([1-9]\d{0,6})\b/gi;
  for (const match of text.matchAll(issueUrl)) {
    if (repo && match[1].toLowerCase() === repo.toLowerCase()) {
      numbers.add(Number(match[2]));
    }
  }

  return Array.from(numbers).sort((a, b) => a - b);
}

async function fetchGitHubIssue({repository, issueNumber, token}) {
  const response = await fetch(`https://api.github.com/repos/${repository}/issues/${issueNumber}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'codex-review-trigger',
    },
  });

  if (!response.ok) {
    throw new Error(`GitHub issue #${issueNumber} fetch failed with status ${response.status}`);
  }

  return response.json();
}

function cleanupMarkdown(value, maxLength = 4000) {
  const text = safeTrim(value)
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n');

  return text.length > maxLength ? `${text.slice(0, maxLength).trim()}...` : text;
}

function formatIssueContext(issue) {
  const body = cleanupMarkdown(issue.body, 5000);
  const labels = Array.isArray(issue.labels)
    ? issue.labels
        .map(label => (typeof label === 'string' ? label : label.name))
        .filter(Boolean)
        .join(', ')
    : '';

  const lines = [
    '## GitHub Issue Context',
    `- Issue: #${issue.number}`,
    `- Title: ${cleanupMarkdown(issue.title, 500) || 'n/a'}`,
    `- State: ${issue.state || 'unknown'}`,
  ];

  if (labels) {
    lines.push(`- Labels: ${labels}`);
  }

  lines.push('', '### Description', body || 'No issue description provided.');
  return lines.join('\n');
}

async function main() {
  const prBody = safeTrim(process.env.PR_BODY);
  const githubToken = safeTrim(process.env.GITHUB_TOKEN);
  const githubRepository = safeTrim(process.env.GITHUB_REPOSITORY);
  const issueNumbers = extractIssueNumbers(prBody, githubRepository).slice(0, 5);

  if (!prBody || !githubToken || !githubRepository || !issueNumbers.length) {
    await writeOutput('has_issue_context', 'false');
    await writeOutput('issue_context', '');
    return;
  }

  for (const issueNumber of issueNumbers) {
    try {
      const issue = await fetchGitHubIssue({
        repository: githubRepository,
        issueNumber,
        token: githubToken,
      });

      if (!issue.pull_request) {
        await writeOutput('has_issue_context', 'true');
        await writeOutput('issue_context', formatIssueContext(issue));
        return;
      }
    } catch (error) {
      console.warn(error instanceof Error ? error.message : String(error));
    }
  }

  await writeOutput('has_issue_context', 'false');
  await writeOutput('issue_context', '');
}

await main();

