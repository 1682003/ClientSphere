import { describe, expect, it } from "vitest";
import { evaluateWorkflowConditions } from "../src/lib/workflow-conditions";

describe("Workflow condition evaluation", () => {
  it("evaluates nested fields", () => {
    expect(evaluateWorkflowConditions(
      { lead: { score: 80 } },
      [{ field: "lead.score", operator: "GREATER_THAN", value: 70 }],
    )).toBe(true);
  });

  it("returns false for missing nested fields", () => {
    expect(evaluateWorkflowConditions(
      {},
      [{ field: "lead.score", operator: "IS_SET" }],
    )).toBe(false);
  });

  it("rejects prototype-related field paths", () => {
    expect(evaluateWorkflowConditions(
      {},
      [{ field: "__proto__.polluted", operator: "IS_SET" }],
    )).toBe(false);

    expect(evaluateWorkflowConditions(
      {},
      [{ field: "constructor.prototype", operator: "IS_SET" }],
    )).toBe(false);
  });

  it("rejects non-finite numeric comparisons", () => {
    expect(evaluateWorkflowConditions(
      { score: Number.POSITIVE_INFINITY },
      [{ field: "score", operator: "GREATER_THAN", value: 10 }],
    )).toBe(false);
  });

  it("requires all conditions to pass", () => {
    expect(evaluateWorkflowConditions(
      { score: 80, name: "Acme" },
      [
        { field: "score", operator: "GREATER_THAN", value: 70 },
        { field: "name", operator: "CONTAINS", value: "Missing" },
      ],
    )).toBe(false);
  });

  it("rejects excessive condition counts", () => {
    const conditions = Array.from({ length: 21 }, () => ({
      field: "score",
      operator: "IS_SET" as const,
    }));

    expect(evaluateWorkflowConditions({ score: 1 }, conditions)).toBe(false);
  });
});
