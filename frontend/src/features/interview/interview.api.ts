import { apiRequest } from "@/shared/lib/client";

export function deleteInterview(sessionId: string) {
  return apiRequest<void>(`/interviews/${sessionId}`, { method: "DELETE" });
}
