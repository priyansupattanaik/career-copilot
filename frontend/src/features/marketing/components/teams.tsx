import { Team5 } from "@/components/ui/team-5";
import { MarketingLayout } from "./marketing-layout";
import "../teams.css";

export function TeamsPage() {
  return (
    <MarketingLayout className="teams-page">
      <Team5
        heading="Meet the team."
        description="The people behind Career Copilot."
      />
    </MarketingLayout>
  );
}
