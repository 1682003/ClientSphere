export type WorkflowCondition = {
  field: string;
  operator: "EQUALS" | "NOT_EQUALS" | "GREATER_THAN" | "GREATER_THAN_OR_EQUAL" | "LESS_THAN" | "LESS_THAN_OR_EQUAL" | "CONTAINS" | "IS_SET";
  value?: unknown;
};

function getField(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current === null || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, source);
}

export function evaluateWorkflowConditions(
  triggerData: unknown,
  conditions: WorkflowCondition[],
): boolean {
  return conditions.every((condition) => {
    const actual = getField(triggerData, condition.field);
    const expected = condition.value;

    switch (condition.operator) {
      case "EQUALS":
        return actual === expected;
      case "NOT_EQUALS":
        return actual !== expected;
      case "GREATER_THAN":
        return typeof actual === "number" && typeof expected === "number" && actual > expected;
      case "GREATER_THAN_OR_EQUAL":
        return typeof actual === "number" && typeof expected === "number" && actual >= expected;
      case "LESS_THAN":
        return typeof actual === "number" && typeof expected === "number" && actual < expected;
      case "LESS_THAN_OR_EQUAL":
        return typeof actual === "number" && typeof expected === "number" && actual <= expected;
      case "CONTAINS":
        return typeof actual === "string" && typeof expected === "string" && actual.includes(expected);
      case "IS_SET":
        return actual !== undefined && actual !== null && actual !== "";
      default:
        return false;
    }
  });
}
