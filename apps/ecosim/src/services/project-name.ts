/** The name a new project gets among projects named `taken`: "Project" and the smallest number that is free. */
export function nextProjectName(taken: readonly string[]): string {
  let number = 1;
  while (taken.includes(`Project ${number}`)) number++;
  return `Project ${number}`;
}

/** The name a copy of a project named `name` gets among projects named `taken`: `name`, or `name` and the smallest free number from 2. */
export function freeProjectName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  let number = 2;
  while (taken.includes(`${name} ${number}`)) number++;
  return `${name} ${number}`;
}
