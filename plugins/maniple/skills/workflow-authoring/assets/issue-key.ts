import { workflow, z } from "maniple";

export default workflow({
  name: "issue_key",
  description: "Build an issue key from a project code and issue number",
  input: z.strictObject({
    project: z
      .string()
      .regex(/^[A-Z][A-Z0-9]*$/)
      .default("BUG"),
    number: z.number().int().positive(),
  }),
  run({ project, number }) {
    return { key: `${project}-${number}` };
  },
});
