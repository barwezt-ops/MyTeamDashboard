import { callTopics, callActions } from "./coachingTemplate.js";
export { callTopics, callActions } from "./coachingTemplate.js";
import { z } from "zod";
const seconds = z.number().finite().nonnegative().nullable().default(null);
const rate = z.number().min(0).max(1).nullable().default(null);
export const callPreferencesSchema = z.strictObject({
  callTargets: z
    .strictObject({
      ahtGreenMax: seconds,
      ahtRedMin: seconds,
      missGreenMax: rate,
      missRedMin: rate,
    })
    .refine(
      (t) =>
        (t.ahtGreenMax === null) === (t.ahtRedMin === null) &&
        (t.missGreenMax === null) === (t.missRedMin === null),
      "Set both green and red targets for each call metric",
    )
    .refine(
      (t) =>
        (t.ahtGreenMax === null || t.ahtGreenMax <= t.ahtRedMin!) &&
        (t.missGreenMax === null || t.missGreenMax <= t.missRedMin!),
      "Green call targets cannot exceed red targets",
    )
    .default({
      ahtGreenMax: null,
      ahtRedMin: null,
      missGreenMax: null,
      missRedMin: null,
    }),
  callMinDays: z.number().int().positive().default(5),
  callMinCalls: z.number().int().positive().default(50),
  breakAllowanceMin: seconds,
});
export function appendCallChoices<
  T extends { couldBeBetter: string[]; actionItems: string[] },
>(lists: T): T {
  const append = (prior: string[], additions: string[]) => [
    ...prior,
    ...additions.filter((item) => !prior.includes(item)),
  ];
  return {
    ...lists,
    couldBeBetter: append(lists.couldBeBetter, callTopics),
    actionItems: append(lists.actionItems, callActions),
  };
}
