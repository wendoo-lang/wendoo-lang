/** The name a new project gets among projects named `taken`: "Project" and the smallest number that is free. */
export function nextProjectName(taken: readonly string[]): string {
  let number = 1;
  while (taken.includes(`Project ${number}`)) number++;
  return `Project ${number}`;
}
