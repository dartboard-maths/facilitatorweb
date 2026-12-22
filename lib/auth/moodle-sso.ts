import crypto from "node:crypto";

const LOCAL_MOODLE_SSO_ENTRY_URL =
  "https://localhost:8444/local/wpsso/marketplace.php";

const DEFAULT_LMS_SSO_ORIGINS = [
  "https://dbm-lms.jixjansen.workers.dev",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
] as const;

function requireServerEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`Missing ${name}`);
  }
  return value;
}

export function isLocalTestHost(host: string | null | undefined): boolean {
  if (!host) {
    return false;
  }
  const normalised = host.trim().toLowerCase().replace(/:\d+$/, "");
  return normalised === "localhost" || normalised === "127.0.0.1";
}

function isLocalMarketplaceRuntime(): boolean {
  if (process.env.DBM_USE_LOCAL_SSO_URLS === "1") {
    return true;
  }
  if (process.env.VERCEL) {
    return false;
  }
  return process.env.NODE_ENV !== "production";
}

export function resolveMoodleSsoEntryUrl(requestHost?: string | null): string {
  const useLocal = isLocalTestHost(requestHost) || (!requestHost && isLocalMarketplaceRuntime());
  if (useLocal) {
    return (
      process.env.MOODLE_SSO_LOCAL_ENTRY_URL?.trim() || LOCAL_MOODLE_SSO_ENTRY_URL
    );
  }
  return requireServerEnv(process.env.MOODLE_SSO_ENTRY_URL, "MOODLE_SSO_ENTRY_URL");
}

export function getMoodleSsoEntryUrl(requestHost?: string | null): string {
  return resolveMoodleSsoEntryUrl(requestHost);
}

export function normaliseHttpOrigin(value: string | null | undefined): string | null {
  const candidate = (value ?? "").trim();
  if (!candidate) {
    return null;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function allowedLmsSsoOrigins(): string[] {
  const configured = (process.env.LMS_SSO_ORIGINS ?? "")
    .split(",")
    .map((entry) => normaliseHttpOrigin(entry))
    .filter((entry): entry is string => entry !== null);
  return configured.length > 0 ? configured : [...DEFAULT_LMS_SSO_ORIGINS];
}

export function isLmsSsoOrigin(value: string | null | undefined): boolean {
  const origin = normaliseHttpOrigin(value);
  if (!origin) {
    return false;
  }
  return allowedLmsSsoOrigins().includes(origin);
}

export function resolveMarketplaceSsoEntryUrl(input: {
  requestHost?: string | null;
  identityOrigin?: string | null;
}): string {
  const identityOrigin = normaliseHttpOrigin(input.identityOrigin);
  if (identityOrigin && isLmsSsoOrigin(identityOrigin)) {
    return `${identityOrigin}/local/wpsso/marketplace.php`;
  }
  return resolveMoodleSsoEntryUrl(input.requestHost);
}

export function identityOriginFromRequest(input: {
  queryOrigin?: string | null;
  referer?: string | null;
  originHeader?: string | null;
}): string | null {
  const candidates = [input.queryOrigin, input.referer, input.originHeader];
  for (const candidate of candidates) {
    const origin = normaliseHttpOrigin(candidate);
    if (origin && isLmsSsoOrigin(origin)) {
      return origin;
    }
  }
  return null;
}

export function marketplaceStartPath(nextPath: string, identityOrigin?: string | null): string {
  const params = new URLSearchParams();
  params.set("next", nextPath);
  const origin = normaliseHttpOrigin(identityOrigin);
  if (origin && isLmsSsoOrigin(origin)) {
    params.set("origin", origin);
  }
  return `/api/auth/moodle/start?${params.toString()}`;
}

export function signInErrorPath(error: string, identityOrigin?: string | null): string {
  const params = new URLSearchParams();
  params.set("error", error);
  const origin = normaliseHttpOrigin(identityOrigin);
  if (origin && isLmsSsoOrigin(origin)) {
    params.set("origin", origin);
  }
  return `/sign-in?${params.toString()}`;
}

export function verifyMoodleSsoSignature(input: {
  email: string;
  moodleUserId: string;
  timestamp: number;
  nextPath: string;
  isSchoolAdmin: boolean;
  managedSchoolIdsCsv: string;
  signature: string;
}): boolean {
  const secret = requireServerEnv(
    process.env.MOODLE_SSO_SHARED_SECRET,
    "MOODLE_SSO_SHARED_SECRET",
  ).trim();
  // Moodle signs the next path after one URL decode. Decoding again turns
  // encoded figures such as "%25" and "%E2%80%94" into a different string.
  const nextPath = input.nextPath;
  const normalizedEmail = input.email.toLowerCase().trim();
  const normalizedUserId = input.moodleUserId.trim();

  // Accept both the new payload format (with school-admin claims) and
  // the legacy format to keep SSO working during staggered deployments.
  const payloadCandidates = [
    `${normalizedEmail}|${normalizedUserId}|${input.timestamp}|${nextPath}|${input.isSchoolAdmin ? 1 : 0}|${input.managedSchoolIdsCsv}`,
    `${normalizedEmail}|${normalizedUserId}|${input.timestamp}|${nextPath}`,
  ];

  const sigA = Buffer.from(input.signature, "hex");

  return payloadCandidates.some((candidate) => {
    const expected = crypto.createHmac("sha256", secret).update(candidate).digest("hex");
    const sigB = Buffer.from(expected, "hex");
    if (sigA.length !== sigB.length) return false;
    return crypto.timingSafeEqual(sigA, sigB);
  });
}

export function verifyMoodleSsoSignatureV2(input: {
  email: string;
  moodleUserId: string;
  timestamp: number;
  nextPath: string;
  isSchoolAdmin: boolean;
  managedSchoolIdsCsv: string;
  isFacilitatorCertified: boolean;
  signature: string;
}): boolean {
  const secret = requireServerEnv(
    process.env.MOODLE_SSO_SHARED_SECRET,
    "MOODLE_SSO_SHARED_SECRET",
  ).trim();
  const nextPath = input.nextPath;
  const normalizedEmail = input.email.toLowerCase().trim();
  const normalizedUserId = input.moodleUserId.trim();
  const payload = `${normalizedEmail}|${normalizedUserId}|${input.timestamp}|${nextPath}|${input.isSchoolAdmin ? 1 : 0}|${input.managedSchoolIdsCsv}|${input.isFacilitatorCertified ? 1 : 0}`;
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  const sigA = Buffer.from(input.signature, "hex");
  const sigB = Buffer.from(expected, "hex");
  if (sigA.length !== sigB.length) return false;
  return crypto.timingSafeEqual(sigA, sigB);
}

export function sanitizeNextPath(value: string | null): string {
  if (!value) return "/tutors/new";
  if (!value.startsWith("/") || value.startsWith("//")) return "/tutors/new";
  return value;
}

export function isTimestampValid(timestamp: number): boolean {
  const ttlSeconds = Number(process.env.MOODLE_SSO_TOKEN_EXPIRY_SECONDS ?? "300");
  const now = Math.floor(Date.now() / 1000);

  if (!Number.isFinite(timestamp) || timestamp <= 0) return false;
  if (timestamp > now + 60) return false;
  return now - timestamp <= ttlSeconds;
}
