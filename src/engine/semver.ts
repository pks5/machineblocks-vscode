interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease: boolean;
}

function parse(text: string): Version | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.exec(text.trim());
  if (!match) {
    return undefined;
  }
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] !== undefined };
}

function compare(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/** Whether a release version (no prerelease tag) matches a caret range such as ^3.0.1. */
export function satisfiesCaret(version: string, range: string): boolean {
  const candidate = parse(version);
  const base = range.startsWith("^") ? parse(range.slice(1)) : undefined;
  if (!candidate || !base || candidate.prerelease || compare(candidate, base) < 0) {
    return false;
  }
  if (base.major > 0) {
    return candidate.major === base.major;
  }
  if (base.minor > 0) {
    return candidate.major === 0 && candidate.minor === base.minor;
  }
  return candidate.major === 0 && candidate.minor === 0 && candidate.patch === base.patch;
}

/** Negative when `left` is older, positive when newer; undefined when either is not a release version. */
export function compareVersions(left: string, right: string): number | undefined {
  const a = parse(left);
  const b = parse(right);
  if (!a || !b || a.prerelease || b.prerelease) {
    return undefined;
  }
  return compare(a, b);
}

/** The highest version that matches the range. */
export function highestMatching(versions: Iterable<string>, range: string): string | undefined {
  let best: { text: string; version: Version } | undefined;
  for (const text of versions) {
    const version = parse(text);
    if (version && satisfiesCaret(text, range) && (!best || compare(version, best.version) > 0)) {
      best = { text, version };
    }
  }
  return best?.text;
}
