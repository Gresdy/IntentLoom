import { invoke } from "@tauri-apps/api/core";
import type { SubscriptionQuota } from "@cc-switch/types/subscription";

export const subscriptionApi = {
  getQuota: (tool: string): Promise<SubscriptionQuota> =>
    invoke("cc_switch_get_subscription_quota", { tool }),
  getCodexOauthQuota: (accountId: string | null): Promise<SubscriptionQuota> =>
    invoke("get_codex_oauth_quota", { accountId }),
  getCodingPlanQuota: (
    baseUrl: string,
    apiKey: string,
    // 火山方舟用账号 AK/SK 签名查询用量；其他供应商不传。
    accessKeyId?: string,
    secretAccessKey?: string,
  ): Promise<SubscriptionQuota> =>
    invoke("cc_switch_get_coding_plan_quota", {
      baseUrl,
      apiKey,
      accessKeyId,
      secretAccessKey,
    }),
  getBalance: (
    baseUrl: string,
    apiKey: string,
  ): Promise<import("@cc-switch/types").UsageResult> =>
    invoke("cc_switch_get_balance", { baseUrl, apiKey }),
};
