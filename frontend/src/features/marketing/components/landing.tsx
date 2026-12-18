import { useEffect, useRef, useState } from "react";
import { motion, useInView, useReducedMotion, useSpring } from "motion/react";
import onest from "@fontsource-variable/onest/files/onest-latin-wght-normal.woff2?url";
import { CopilotIcon } from "@/components/ui/copilot-icons";
import { Link } from "@/shared/ui/router-link";
import { MarketingLayout } from "./marketing-layout";
import { InterviewDemo } from "./interview-demo";

const roles = [
  { name:"Software", job:"AI Engineer", terms:["Python","FastAPI","RAG","Docker"],
    lines:["Built Python services for document processing.","Developed FastAPI endpoints for search.","Implemented a RAG workflow for internal search."] },
  { name:"Data", job:"Data Analyst", terms:["SQL","pandas","Tableau","Spark"],
    lines:["Wrote SQL queries for cohort analysis.","Cleaned sales records in pandas.","Created Tableau dashboards for regional teams."] },
  { name:"Marketing", job:"Growth Marketer", terms:["SEO","GA4","HubSpot","Figma"],
    lines:["Led SEO audits for product pages.","Tracked campaign conversions in GA4.","Designed email campaigns in HubSpot."] },
];

function Title({text}:{text:string}) {
  let index = 0;
  return <span className="kinetic" aria-label={text}>
    {text.split(" ").map((word,i) => <span key={i} aria-hidden="true">
      {[...word].map((letter,j) => <span key={j} style={{animationDelay:index++*30+"ms"}}>{letter}</span>)}{" "}
    </span>)}
  </span>;
}

function Proof() {
  const hero = useRef<HTMLElement>(null);
  const visible = useInView(hero);
  const reduced = useReducedMotion();
  const [role,setRole] = useState(0);
  const [active,setActive] = useState(0);
  const [auto,setAuto] = useState(true);
  const [past,setPast] = useState(false);
  const [hidden,setHidden] = useState(document.hidden);
  const [pass,setPass] = useState(0);
  const {job,terms,lines} = roles[role];

  useEffect(() => {
    const update = () => setPast((hero.current?.getBoundingClientRect().bottom ?? 1) <= 0);
    const visibility = () => setHidden(document.hidden);
    update();
    window.addEventListener("scroll",update);
    document.addEventListener("visibilitychange",visibility);
    return () => {
      window.removeEventListener("scroll",update);
      document.removeEventListener("visibilitychange",visibility);
    };
  }, []);

  useEffect(() => {
    if (!visible || reduced || hidden || !auto || active >= 3) return;
    const timer = setTimeout(() => setActive(active+1),900);
    return () => clearTimeout(timer);
  }, [visible,reduced,hidden,auto,active,pass]);

  function select(i:number) {
    setAuto(false);
    setActive(i);
  }

  return <>
    <section ref={hero} className="lp-frame proof" aria-labelledby="home-hero-title">
      <div className="intro">
        <h1 id="home-hero-title" aria-label="What does your resume prove?"><Title text="What does your resume prove?" /></h1>
        <div>
          <p>Check your resume against a job post. See the evidence line by line.</p>
          <Link href="/resume-analysis?tab=upload" className="lp-button lp-primary">Check my resume <CopilotIcon name="go" size={16}/></Link>
          <button className="demo-control" onClick={() => { setPass(pass+1); setActive(0); setAuto(true); }}>Replay</button>
        </div>
      </div>
      <div className="roles" role="group" aria-label="Sample role">
        {roles.map(({name},i) => <button key={name} aria-pressed={role===i} onClick={() => {setRole(i);select(0);}}>{name}</button>)}
      </div>
      <div className="sheets" key={role+"-"+pass}>
        <article>
          <h2><CopilotIcon name="jobs" size={20}/> Sample job post</h2>
          <h3>{job} · Requirements</h3>
          <div className="requirements">
            {terms.map((term,i) => <button key={term} aria-pressed={active===i}
              onPointerEnter={event => {if(event.pointerType==="mouse") select(i);}}
              onClick={() => select(i)}>{term}</button>)}
          </div>
        </article>
        <article>
          <h2><CopilotIcon name="resume" size={20}/> Sample resume</h2>
          <h3>Experience &amp; projects</h3>
          {lines.map((line,i) => {
            const [before,after] = line.split(terms[i]);
            return <p key={line} data-lit={active===i}><span>{before}<mark>{terms[i]}</mark>{after}</span></p>;
          })}
        </article>
        {active<3 && <svg key={active} className="trace" style={{top:131+64*active}} viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">
          <path pathLength="1" d="M0 10H99" stroke="currentColor" strokeWidth="2"/>
          <circle cx="98" cy="10" r="3"/>
        </svg>}
      </div>
      <div className="result" role="status">{active===3
        ? <span>{terms[3]} not found. Only add it if you can point to work you did.</span>
        : <span>{terms[active]} matched. {lines[active]}</span>}</div>
    </section>
    {past && <div className="mobile-check"><Link className="lp-button lp-primary" href="/resume-analysis?tab=upload">Check my resume</Link></div>}
  </>;
}

const steps = [
  ["Resume","Compare your resume.","See which requirements your experience supports.","Python","Built Python services for document processing."],
  ["Interview","Prepare your answers.","Practise explaining the work behind each claim.","How did you improve search?","I compared results against a set of sample queries."],
  ["Learn","Build a skill.","Follow a learning path for the skills you want to strengthen.","Docker basics","Write a Dockerfile","Build an image","Run a container"],
  ["Apply","Keep track of roles.","Save opportunities and track the roles you are considering.","AI Engineer","Backend Engineer","Saved jobs"],
];

function Journey() {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = root.current!;
    const observer = new IntersectionObserver(entries => {
      for(const entry of entries) entry.target.toggleAttribute("data-seen",entry.intersectionRatio>=.4);
    },{threshold:.4});
    el.querySelectorAll("article").forEach(page => observer.observe(page));
    function update() {
      const rect = el.getBoundingClientRect();
      if(rect.bottom<0 || rect.top>innerHeight) return;
      const progress = Math.max(0,Math.min(1,-rect.top/Math.max(1,rect.height-innerHeight)));
      el.style.setProperty("--progress",String(progress));
      el.dataset.step = String(Math.round(progress*3));
    }
    update();
    window.addEventListener("scroll",update);
    window.addEventListener("resize",update);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll",update);
      window.removeEventListener("resize",update);
    };
  },[]);
  return <section ref={root} id="system" tabIndex={-1} className="proof-journey" aria-label="How it works">
    <div className="lp-frame">
      <div className="track" aria-hidden="true">{steps.map(([stage]) => <b key={stage}>{stage}</b>)}</div>
      {steps.map(([stage,title,copy,...rows],i) => <article key={title}>
        <div><strong>{stage}</strong><h2>{title}</h2><p>{copy}</p></div>
        <div className={"art art"+i}>
          {rows.map((row,j) => <div key={row} style={{animationDelay:j*60+"ms"}}>{row}</div>)}
          {i===1 && <div className="wave" aria-hidden="true">{Array.from({length:32},(_,k) =>
            <i key={k} style={{height:10+(k*19)%45,animationDelay:k*25+"ms"}}/>)}</div>}
        </div>
      </article>)}
      <small>Sample workflow</small>
    </div>
  </section>;
}

const tiles = [
  ["Resume evidence","3 of 4 requirements found","1","2","3"],
  ["Learning plan","Docker basics","Read","Build","Run"],
  ["Saved jobs","AI Engineer","Shortlist","→","Saved"],
  ["Profile","One file uploaded","Resume.pdf","→","Profile"],
];

function Features() {
  const [paused,setPaused] = useState(false);
  const reduced = useReducedMotion();
  return <section className="lp-frame features" data-paused={paused}>
    <h2>Keep your progress in one place.</h2>
    <p>Example only · Not your data</p>
    {!reduced && <button className="demo-control" onClick={()=>setPaused(!paused)}>{paused?"Resume":"Pause"} examples</button>}
    <div className="tiles">
      {tiles.map(([name,caption,...beats],i) => <article key={name}><h3>{name}</h3>
        <div aria-hidden="true" className={"meter meter-"+i}>{beats.map((beat,j) => <i key={j} style={{animationDelay:j*60+"ms"}}>{beat}</i>)}</div>
        <strong>{caption}</strong>
      </article>)}
    </div>
    <Link className="lp-text-action" href="/resume-analysis?tab=upload">Sign in to upload a resume</Link>
  </section>;
}

function Finish() {
  const reduced = useReducedMotion();
  const x = useSpring(0,{stiffness:160,damping:22});
  const y = useSpring(0,{stiffness:160,damping:22});
  return <section className="lp-frame finish">
    <h2 aria-label="Know your fit. Show up ready."><Title text="Know your fit. Show up ready."/></h2>
    <p>Create an account to save your work.</p>
    <motion.div style={{x,y,width:"fit-content"}} onPointerMove={e=>{
      if(reduced || e.pointerType!=="mouse") return;
      const box=e.currentTarget.getBoundingClientRect();
      x.set((e.clientX-box.left-box.width/2)*.1);
      y.set((e.clientY-box.top-box.height/2)*.15);
    }} onPointerLeave={()=>{x.set(0);y.set(0);}}>
      <Link href="/sign-up" className="lp-button lp-primary">Check my resume <CopilotIcon name="go" size={16}/></Link>
    </motion.div>
    <p>Already have an account? <Link href="/sign-in">Sign in</Link></p>
  </section>;
}

export function LandingPage() {
  useEffect(() => {
    const page = document.querySelector(".home-page")!;
    const observer = new IntersectionObserver(entries => {
      for(const entry of entries) {
        entry.target.toggleAttribute("data-live",entry.isIntersecting);
        if(entry.isIntersecting) entry.target.setAttribute("data-entered","");
      }
    });
    page.querySelectorAll(".proof,.finish,.features,.promise p,.art").forEach(el=>observer.observe(el));
    const words = page.querySelectorAll<HTMLElement>(".promise h2 span");
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    function brighten() {
      const top = words[0].parentElement!.getBoundingClientRect().top;
      const count = (innerHeight*.9-top)/(innerHeight*.45)*words.length;
      words.forEach((word,index)=>{
        word.style.color = preference.matches || index<count ? "var(--lp-text)" : "var(--lp-text-muted)";
      });
    }
    const update = () => page.toggleAttribute("data-hidden",document.hidden);
    update();
    brighten();
    preference.addEventListener("change",brighten);
    window.addEventListener("scroll",brighten);
    document.addEventListener("visibilitychange",update);
    return () => {
      observer.disconnect();
      preference.removeEventListener("change",brighten);
      window.removeEventListener("scroll",brighten);
      document.removeEventListener("visibilitychange",update);
    };
  },[]);
  return <MarketingLayout className="home-page">
    <link rel="preload" href={onest} as="font" type="font/woff2" crossOrigin="anonymous"/>
    <Proof/>
    <Journey/>
    <section id="practice" tabIndex={-1} className="lp-section lp-practice" aria-labelledby="practice-title">
      <div className="lp-frame lp-split">
        <div className="lp-copy">
          <h2 id="practice-title">Confidence comes with practice.</h2>
          <p>Practise realistic interview questions on camera and review your session before the real conversation.</p>
          <ul className="lp-checklist">
            {["Camera and microphone readiness","Feedback on individual answers","A clear session review"].map(text=>
              <li key={text}><CopilotIcon name="check" size={16}/> {text}</li>)}
          </ul>
          <Link href="/mock-interview/preparation" className="lp-text-action">Sign in to start a practice interview</Link>
          <p>Sample session with six AI-generated candidates.</p>
        </div>
        <InterviewDemo/>
      </div>
    </section>
    <Features/>
    <section className="lp-frame promise">
      <h2 aria-label="We show the evidence. Not a verdict.">
        {"We show the evidence. Not a verdict.".split(" ").map(word=><span key={word} aria-hidden="true">{word} </span>)}
      </h2>
      <h3>What we do not do</h3>
      {["Readiness is not a chance of being hired.","Missing means not found in your resume, not a judgement.","Interview reports show evidence only, with no performance score."].map(line=>
        <p key={line}><svg width="24" height="20" aria-hidden="true"><path d="M2 10l6 6L21 2" fill="none" stroke="currentColor" strokeWidth="3" pathLength="1"/></svg>{line}</p>)}
    </section>
    <Finish/>
  </MarketingLayout>;
}
