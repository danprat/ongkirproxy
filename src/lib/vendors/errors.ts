export type VendorErrorKind =
  | "rate_limit"
  | "auth_invalid"
  | "timeout"
  | "upstream_5xx"
  | "bad_request"
  | "location_not_found"
  | "empty_rates"
  | "incomplete_rates"
  | "network";

export class VendorAdapterError extends Error {
  readonly kind: VendorErrorKind;
  readonly httpStatus?: number;
  readonly retryNextKey: boolean;
  readonly penalizeKey: boolean;
  readonly cooldownSec: number;

  constructor(
    kind: VendorErrorKind,
    message: string,
    options?: {
      httpStatus?: number;
      cooldownSec?: number;
    }
  ) {
    super(message);
    this.name = "VendorAdapterError";
    this.kind = kind;
    this.httpStatus = options?.httpStatus;

    switch (kind) {
      case "rate_limit":
        this.retryNextKey = true;
        this.penalizeKey = true;
        this.cooldownSec = options?.cooldownSec ?? 900; // 15 min
        break;
      case "auth_invalid":
        this.retryNextKey = true;
        this.penalizeKey = true;
        this.cooldownSec = 0; // marked invalid in DB
        break;
      case "timeout":
      case "upstream_5xx":
      case "network":
        this.retryNextKey = true;
        this.penalizeKey = true;
        this.cooldownSec = options?.cooldownSec ?? 60;
        break;
      case "location_not_found":
      case "empty_rates":
      case "incomplete_rates":
      case "bad_request":
        this.retryNextKey = false;
        this.penalizeKey = false;
        this.cooldownSec = 0;
        break;
    }
  }
}

export function classifyHttpStatusError(
  status: number,
  bodyText: string
): VendorAdapterError {
  const lower = bodyText.toLowerCase();
  if (
    status === 429 ||
    status === 402 ||
    lower.includes("rate limit") ||
    lower.includes("quota") ||
    lower.includes("insufficient balance") ||
    lower.includes("saldo")
  ) {
    return new VendorAdapterError(
      "rate_limit",
      `Vendor quota/rate limit (${status}): ${bodyText.slice(0, 180)}`,
      { httpStatus: status, cooldownSec: 900 }
    );
  }
  if (status === 401 || status === 403) {
    return new VendorAdapterError(
      "auth_invalid",
      `Vendor authentication failed (${status}): ${bodyText.slice(0, 180)}`,
      { httpStatus: status }
    );
  }
  if (status >= 500) {
    return new VendorAdapterError(
      "upstream_5xx",
      `Vendor upstream error (${status}): ${bodyText.slice(0, 180)}`,
      { httpStatus: status, cooldownSec: 60 }
    );
  }
  return new VendorAdapterError(
    "bad_request",
    `Vendor rejected request (${status}): ${bodyText.slice(0, 180)}`,
    { httpStatus: status }
  );
}
