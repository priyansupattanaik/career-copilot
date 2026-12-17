export function passwordRevealName(shown: boolean, label: string) {
  return `${shown ? "Hide" : "Show"} ${label}`;
}
