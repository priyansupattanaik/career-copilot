import { lazy } from "react";

// Keep route failures inside the workspace error boundary when the shell imports the decision model.
export const Dashboard = lazy(() =>
  import("./components/dashboard").then(({ Dashboard }) => ({ default: Dashboard })),
);
export const InterviewProgressPanel = lazy(() =>
  import("./components/interview-progress-charts").then(({ InterviewProgressPanel }) => ({ default: InterviewProgressPanel })),
);
export * from "./model/dashboard-logic";
