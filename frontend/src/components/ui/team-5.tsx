import type { ReactNode } from "react";
import { CopilotIcon, type CopilotIconName } from "@/components/ui/copilot-icons";

export type Team5SocialPlatform =
  | "linkedin"
  | "github"
  | "twitter"
  | "dribbble"
  | "website";

export interface Team5Social {
  platform: Team5SocialPlatform;
  url: string;
  label?: string;
}

export interface Team5Member {
  id: string;
  name: string;
  role?: string;
  image: string;
  socials?: Team5Social[];
}

export interface Team5Props {
  badge?: string;
  heading?: string;
  description?: string;
  members?: Team5Member[];
  className?: string;
  renderLink?: (props: {
    href: string;
    label: string;
    children: ReactNode;
  }) => ReactNode;
}

const socialIconMap: Record<Team5SocialPlatform, CopilotIconName> = {
  linkedin: "linkedin",
  github: "github",
  twitter: "twitter",
  dribbble: "dribbble",
  website: "website",
};

/** Team members for Career Copilot. Order is the public roster order. */
const defaultMembers: Team5Member[] = [
  {
    id: "daji-adelkar",
    name: "Daji Adelkar",
    image: "/team/daji-adelkar.jpg",
    socials: [
      {
        platform: "linkedin",
        url: "https://www.linkedin.com/in/daji-adelkar-b16858269/",
        label: "Daji Adelkar on LinkedIn",
      },
    ],
  },
  {
    id: "ronak-k",
    name: "Ronak K.",
    image: "/team/ronak-k.jpg",
    socials: [
      {
        platform: "linkedin",
        url: "https://www.linkedin.com/in/ronak-k-2b1974214/",
        label: "Ronak K. on LinkedIn",
      },
    ],
  },
  {
    id: "pratik-bamhane",
    name: "Pratik Bamhane",
    image: "/team/pratik-bamhane.jpg",
    socials: [
      {
        platform: "linkedin",
        url: "https://www.linkedin.com/in/pratik-bamhane/",
        label: "Pratik Bamhane on LinkedIn",
      },
    ],
  },
  {
    id: "mohammad-faizan-khan",
    name: "Mohammad Faizan Khan",
    image: "/team/mohammad-faizan-khan.jpg",
    socials: [
      {
        platform: "linkedin",
        url: "https://www.linkedin.com/in/13faizankhan/",
        label: "Mohammad Faizan Khan on LinkedIn",
      },
    ],
  },
  {
    id: "priyansu-pattanaik",
    name: "Priyansu Pattanaik",
    image: "/team/priyansu-pattanaik.jpg",
    socials: [
      {
        platform: "linkedin",
        url: "https://www.linkedin.com/in/priyansupattanaik/",
        label: "Priyansu Pattanaik on LinkedIn",
      },
    ],
  },
];

function isHttpUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function MemberSocialLinks({
  member,
  renderLink,
}: {
  member: Team5Member;
  renderLink?: Team5Props["renderLink"];
}) {
  const socials = (member.socials || []).filter((social) =>
    isHttpUrl(social.url),
  );
  if (!socials.length) return null;

  return (
    <div className="teams-links">
      {socials.map((social) => {
        const iconName = socialIconMap[social.platform];
        if (!iconName) return null;
        const label = social.label ?? `${member.name} on ${social.platform}`;
        const content = (
          <>
            <CopilotIcon name={iconName} size={18} />
            <span className="teams-link-text">LinkedIn</span>
          </>
        );
        if (renderLink) {
          return (
            <span key={`${social.platform}-${social.url}`}>
              {renderLink({ href: social.url, label, children: content })}
            </span>
          );
        }
        return (
          <a
            key={`${social.platform}-${social.url}`}
            className="teams-link"
            href={social.url}
            aria-label={label}
            target="_blank"
            rel="noopener noreferrer"
          >
            {content}
          </a>
        );
      })}
    </div>
  );
}

function MemberCard({
  member,
  renderLink,
}: {
  member: Team5Member;
  renderLink?: Team5Props["renderLink"];
}) {
  return (
    <article className="teams-card">
      <div className="teams-photo-frame">
        <img
          src={member.image}
          alt={`Portrait of ${member.name}`}
          className="teams-photo"
          width={819}
          height={1024}
          loading="lazy"
          decoding="async"
        />
      </div>
      <div className="teams-card-body">
        <h2 className="teams-name">{member.name}</h2>
        <MemberSocialLinks member={member} renderLink={renderLink} />
      </div>
    </article>
  );
}

export default function Team5({
  badge,
  heading = "Meet the team.",
  description = "The people behind Career Copilot.",
  members = defaultMembers,
  className,
  renderLink,
}: Team5Props) {
  return (
    <section className={className ? `teams-roster ${className}` : "teams-roster"}>
      <div className="teams-intro">
        {badge ? <p className="teams-kicker">{badge}</p> : null}
        {heading ? <h1 className="teams-heading">{heading}</h1> : null}
        {description ? <p className="teams-lede">{description}</p> : null}
      </div>
      <div className="teams-grid">
        {members.map((member) => (
          <MemberCard key={member.id} member={member} renderLink={renderLink} />
        ))}
      </div>
    </section>
  );
}

export { Team5, defaultMembers };
