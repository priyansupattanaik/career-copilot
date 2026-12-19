import { Team5 } from "@/components/ui/team-5";
import { MarketingLayout } from "./marketing-layout";
import { Highlighter } from "./landing-kit";
import "../teams.css";

export function TeamsPage() {
  return (
    <MarketingLayout className="teams-page">
      <Team5
        heading={<>Meet the <Highlighter>team.</Highlighter></>}
        description="The people behind Career Copilot."
      />
    </MarketingLayout>
  );
}
