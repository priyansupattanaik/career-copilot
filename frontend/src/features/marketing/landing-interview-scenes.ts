export type AnswerMark = "situation" | "action" | "result";

export type AnswerSegment = {
  text: string;
  mark?: AnswerMark;
  gapNote?: string;
};

export type ClipKind = "listen" | "answer";

export type InterviewScene = {
  id: "priya" | "arjun" | "amara" | "mateo" | "mei" | "omar";
  name: string;
  role: string;
  question: string;
  answer: readonly AnswerSegment[];
};

export const interviewAssetBase = "/landing/interview";

export const interviewMarkLabels: readonly { mark: AnswerMark; label: string }[] = [
  { mark: "situation", label: "Situation" },
  { mark: "action", label: "Action" },
  { mark: "result", label: "Result" },
];

export const interviewDemoCopy = {
  title: "Interview practice",
  interviewerLabel: "Interviewer",
  youLabel: "You",
  exampleAnswerLabel: "Example answer",
  evidenceLabel: "Evidence labels in the example answer",
  pickerLabel: "Choose an example candidate",
  placeholderUnavailable: (kind: ClipKind) => `Placeholder · ${kind} video unavailable`,
} as const;

export const interviewScenes: readonly InterviewScene[] = [
  {
    id: "priya",
    name: "Priya",
    role: "Product designer",
    question: "Tell me about a time you simplified a complicated flow.",
    answer: [
      { text: "At my last studio project, new users stalled on a three-step setup.", mark: "situation" },
      { text: "I mapped each screen, removed two optional fields, and rewrote the first prompt.", mark: "action" },
      { text: "The result was a shorter first-run flow.", mark: "result" },
      { text: "The team saw fewer setup questions that week.", gapNote: "Add a number" },
    ],
  },
  {
    id: "arjun",
    name: "Arjun",
    role: "Frontend engineer",
    question: "Describe a bug you tracked down under pressure.",
    answer: [
      { text: "During release week, our checkout button stopped responding on older phones.", mark: "situation" },
      { text: "I reproduced the state, isolated a stale listener, and added a guard with a test.", mark: "action" },
      { text: "The result was a checkout path that worked on every supported device.", mark: "result" },
      { text: "The fix held through several busy release days.", gapNote: "Add a number" },
    ],
  },
  {
    id: "amara",
    name: "Amara",
    role: "Operations analyst",
    question: "Tell me about a time you improved a recurring process.",
    answer: [
      { text: "In my previous role, the weekly report took two people most of a morning.", mark: "situation" },
      { text: "I rebuilt the template, connected the source sheets, and wrote a short handover note.", mark: "action" },
      { text: "The result was a repeatable routine that one person could run.", mark: "result" },
      { text: "The team saved several hours every month.", gapNote: "Add a number" },
    ],
  },
  {
    id: "mateo",
    name: "Mateo",
    role: "Customer success lead",
    question: "Describe a time you handled a difficult handover.",
    answer: [
      { text: "When a teammate left, I inherited accounts with no handover notes.", mark: "situation" },
      { text: "I set up short calls, wrote shared summaries, and tagged each open risk.", mark: "action" },
      { text: "The result was a calm handover with clear owners for every next step.", mark: "result" },
      { text: "A few customers said the switch felt smoother.", gapNote: "Add a number" },
    ],
  },
  {
    id: "mei",
    name: "Mei",
    role: "Data analyst",
    question: "Tell me about a time you made a finding easy to act on.",
    answer: [
      { text: "Our weekly dashboard had several charts but no clear starting point.", mark: "situation" },
      { text: "I asked what decision it supported, removed extra panels, and added a one-line takeaway.", mark: "action" },
      { text: "The result was a short view that pointed to the next question.", mark: "result" },
      { text: "It reduced the time people spent scanning the page.", gapNote: "Add a number" },
    ],
  },
  {
    id: "omar",
    name: "Omar",
    role: "Support specialist",
    question: "Tell me about a time you turned feedback into a fix.",
    answer: [
      { text: "Customers kept writing in about a confusing confirmation email.", mark: "situation" },
      { text: "I grouped the questions, drafted a clearer note with the team, and tested it with five people.", mark: "action" },
      { text: "The result was a message people understood on the first read.", mark: "result" },
      { text: "It cut follow-up replies by a few each week.", gapNote: "Add a number" },
    ],
  },
];
