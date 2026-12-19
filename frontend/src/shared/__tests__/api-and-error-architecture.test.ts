import { describe, expect, it } from "vitest";
import { ApiError, getUserErrorMessage, isAuthError } from "@/shared/lib/errors";
import * as queryKeys from "@/shared/lib/query-keys";

describe("error handling utilities", () => {
  it("normalizes ApiError, Error, string, and unknown values safely", () => {
    const apiErr = new ApiError("Session expired.", { status: 401, code: "session_expired" });
    expect(getUserErrorMessage(apiErr)).toBe("Session expired.");
    expect(isAuthError(apiErr)).toBe(true);

    const serverErr = new ApiError("Upstream unavailable", { status: 503, code: "service_unavailable" });
    expect(isAuthError(serverErr)).toBe(false);

    expect(getUserErrorMessage(new Error("Custom message"))).toBe("Custom message");
    expect(getUserErrorMessage("Plain string")).toBe("Plain string");
    expect(getUserErrorMessage(null, "Fallback copy")).toBe("Fallback copy");
  });
});

describe("canonical TanStack Query key factories", () => {
  it("produces stable hierarchical keys per domain", () => {
    expect(queryKeys.profileKeys.publicProfile("alex")).toEqual(["profile", "public", "alex"]);
    expect(queryKeys.dashboardKeys.bootstrap("workspace")).toEqual(["dashboard", "bootstrap", "workspace"]);
    expect(queryKeys.jobsKeys.detail("job-42")).toEqual(["jobs", "detail", "job-42"]);
    expect(queryKeys.interviewKeys.report("rep-1")).toEqual(["interviews", "report", "rep-1"]);
  });
});
