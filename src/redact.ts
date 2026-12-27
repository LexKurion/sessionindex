const PATTERNS: Array<[RegExp, string]> = [
  // Without an END line, redact the rest only if key material follows the header.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|(?=(?:\\[rn]|\s)*(?:(?:Proc-Type|Version|Comment):|[A-Za-z0-9+/=]{16}))[\s\S]*)/g, "[REDACTED_PRIVATE_KEY]"],
  [/\b(sk-[A-Za-z0-9_-]{16,})\b/g, "[REDACTED_API_KEY]"],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})\b/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\b(AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_GOOGLE_KEY]"],
  [/\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g, "[REDACTED_AWS_KEY]"],
  [/\b(xox[baprs]-[A-Za-z0-9-]{12,})\b/g, "[REDACTED_SLACK_TOKEN]"],
  [/\b(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, "$1[REDACTED_BEARER]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[REDACTED_JWT]"],
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/"']*:)[^\s@/"']+@/gi, "$1[REDACTED_PASSWORD]@"],
  // Quoted value after a secret-like name, any case.
  [/((?:API[_-]?KEY|SECRET(?:[_-]?ACCESS)?(?:[_-]?KEY)?|TOKEN|PASSWORD|PASSWD|PRIVATE[_-]?KEY)["']?[ \t]*[:=][ \t]*)(?!["'](?:\$|<|\[REDACTED|your_|changeme|example))(?:"[^"\n]{6,}"|'[^'\n]{6,}')/gi, "$1[REDACTED_SECRET]"],
  // Unquoted value: only UPPER_CASE names, so ordinary code and prose stay readable.
  [/((?:API_?KEY|SECRET(?:_?ACCESS)?(?:_?KEY)?|TOKEN|PASSWORD|PASSWD|PRIVATE_?KEY)(?:=|: ))(?!\$|<|\[REDACTED|your_|changeme|example|process\.env|os\.environ|[A-Za-z_][\w.]*\()[^\s"'`]{6,}/g, "$1[REDACTED_SECRET]"],
  [/\b([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,})\b/g, "[REDACTED_EMAIL]"],
];

export function redactSecrets(input: string): string {
  let out = input;
  for (const [rx, replacement] of PATTERNS) out = out.replace(rx, replacement);
  return out;
}
