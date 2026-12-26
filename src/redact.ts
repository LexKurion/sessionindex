const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/\b(sk-[A-Za-z0-9_-]{16,})\b/g, "[REDACTED_API_KEY]"],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\b(AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_GOOGLE_KEY]"],
  [/\b(AKIA[0-9A-Z]{16})\b/g, "[REDACTED_AWS_KEY]"],
  [/\b(xox[baprs]-[A-Za-z0-9-]{12,})\b/g, "[REDACTED_SLACK_TOKEN]"],
  [/\b(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, "$1[REDACTED_BEARER]"],
  [/\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, "[REDACTED_EMAIL]"],
];

export function redactSecrets(input: string): string {
  let out = input;
  for (const [rx, replacement] of PATTERNS) out = out.replace(rx, replacement);
  return out;
}
