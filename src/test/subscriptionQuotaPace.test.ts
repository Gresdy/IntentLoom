import { describe, expect, it } from "vitest";
import { quotaPace } from "../cc-switch/components/SubscriptionQuotaFooter";

describe("subscription quota pace", () => {
  const reset = Date.parse("2026-12-11T12:00:00Z");
  const tier = {
    name: "five_hour",
    utilization: 80,
    resetsAt: new Date(reset).toISOString(),
  };

  it("compares utilization with elapsed time at the quota query", () => {
    const result = quotaPace(tier, reset - 2.5 * 3_600_000);
    expect(result).toEqual({ elapsed: 50, level: "rapid" });
  });

  it("omits pace for expired or unknown windows", () => {
    expect(quotaPace(tier, reset)).toBeNull();
    expect(quotaPace({ ...tier, name: "monthly" }, reset - 1000)).toBeNull();
  });
});
