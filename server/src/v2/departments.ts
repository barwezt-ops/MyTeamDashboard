/** The roster's Account 2 is the sole department source. */
export function departmentsOf(account2: string | null): string[] {
  const text = account2?.trim() ?? "";
  const parts = text.includes("(")
    ? [...text.matchAll(/\(([^)]*)\)/g)].map((match) => match[1]).join("/")
    : text;
  return parts
    .split("/")
    .map((part) => part.trim().replace(/\s+/g, " "))
    .filter((part) => part && !/^(in|out)bound$/i.test(part));
}
export const departmentLabel = (account2: string | null) =>
  departmentsOf(account2).join(" / ") || "No department";
export const departmentTooltip = (
  account2: string | null,
  names: Record<string, string>,
) =>
  departmentsOf(account2)
    .map((part) => names[part] ?? part)
    .join(" / ");
