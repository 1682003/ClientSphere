export type WorkflowCondition = {
  field: string;
  operator:
    | "EQUALS"
    | "NOT_EQUALS"
    | "GREATER_THAN"
    | "GREATER_THAN_OR_EQUAL"
    | "LESS_THAN"
    | "LESS_THAN_OR_EQUAL"
    | "CONTAINS"
    | "IS_SET";
  value?: unknown;
};

const BLOCKED_KEYS = new Set([
  "__proto__",
  "prototype",
  "constructor",
]);

function getField(source: unknown, path: string): unknown {
  if (
    typeof path !== "string" ||
    path.length === 0 ||
    path.length > 150
  ) {
    return undefined;
  }

  const keys = path.split(".");

  if (
    keys.length > 10 ||
    keys.some(key => !key || BLOCKED_KEYS.has(key))
  ) {
    return undefined;
  }

  return keys.reduce<unknown>((current, key) => {
    if (
      current === null ||
      typeof current !== "object" ||
      Array.isArray(current)
    ) {
      return undefined;
    }

    return Object.prototype.hasOwnProperty.call(current, key)
      ? (current as Record<string, unknown>)[key]
      : undefined;
  }, source);
}

export function evaluateWorkflowConditions(
  triggerData: unknown,
  conditions: WorkflowCondition[],
): boolean {
  if (!Array.isArray(conditions) || conditions.length > 20) {
    return false;
  }

  return conditions.every(condition => {
    if (
      !condition ||
      typeof condition.field !== "string" ||
      typeof condition.operator !== "string"
    ) {
      return false;
    }

    const actual = getField(triggerData, condition.field);
    const expected = condition.value;

    switch (condition.operator) {
      case "EQUALS":
        return actual === expected;

      case "NOT_EQUALS":
        return actual !== expected;

      case "GREATER_THAN":
        return typeof actual === "number" &&
          Number.isFinite(actual) &&
          typeof expected === "number" &&
          Number.isFinite(expected) &&
          actual > expected;

      case "GREATER_THAN_OR_EQUAL":
        return typeof actual === "number" &&
          Number.isFinite(actual) &&
          typeof expected === "number" &&
          Number.isFinite(expected) &&
          actual >= expected;

      case "LESS_THAN":
        return typeof actual === "number" &&
          Number.isFinite(actual) &&
          typeof expected === "number" &&
          Number.isFinite(expected) &&
          actual < expected;

      case "LESS_THAN_OR_EQUAL":
        return typeof actual === "number" &&
          Number.isFinite(actual) &&
          typeof expected === "number" &&
          Number.isFinite(expected) &&
          actual <= expected;

      case "CONTAINS":
        return typeof actual === "string" &&
          typeof expected === "string" &&
          actual.includes(expected);

      case "IS_SET":
        return actual !== undefined &&
          actual !== null &&
          actual !== "";

      default:
        return false;
    }
  });
}
