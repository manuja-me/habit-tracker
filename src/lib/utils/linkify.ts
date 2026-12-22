export type TextSegment =
  | { type: 'text'; value: string }
  | { type: 'link'; value: string; href: string };

const URL_TOKEN_RE = /(https?:\/\/[^\s<>]+|(?<![\w@/.])www\.[^\s<>]+)/gi;
const TRAILING_PUNCT_RE = /[.,;:!?]$/;
const CLOSING_TO_OPENING: Record<string, string> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

function countChar(str: string, ch: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === ch) count++;
  }
  return count;
}

function splitTrailingPunctuation(token: string): { url: string; trailing: string } {
  let url = token;
  let trailing = '';

  while (url.length > 0) {
    const last = url[url.length - 1];
    if (TRAILING_PUNCT_RE.test(last)) {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }

    const open = CLOSING_TO_OPENING[last];
    if (open && countChar(url, last) > countChar(url, open)) {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }

    break;
  }

  return { url, trailing };
}

function toSafeHttpHref(rawUrl: string): string | null {
  const candidate = /^www\./i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function parseTextWithLinks(text: string): TextSegment[] {
  if (!text) return [];

  const segments: TextSegment[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const prev = segments[segments.length - 1];
    if (prev?.type === 'text') {
      prev.value += value;
    } else {
      segments.push({ type: 'text', value });
    }
  };
  let lastIndex = 0;
  URL_TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = URL_TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    const rawMatch = match[0];

    if (start > lastIndex) {
      pushText(text.slice(lastIndex, start));
    }

    const { url, trailing } = splitTrailingPunctuation(rawMatch);
    const href = url ? toSafeHttpHref(url) : null;

    if (href) {
      segments.push({ type: 'link', value: url, href });
      pushText(trailing);
    } else {
      pushText(rawMatch);
    }

    lastIndex = start + rawMatch.length;
  }

  if (lastIndex < text.length) {
    pushText(text.slice(lastIndex));
  }

  return segments;
}

export function hasLinks(text: string): boolean {
  return parseTextWithLinks(text).some((seg) => seg.type === 'link');
}
