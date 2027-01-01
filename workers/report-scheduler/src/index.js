/**
 * Cloudflare Worker: AlphaDesk scheduler.
 *
 * Fires on one daily polling cron trigger and acts only at these IST slots:
 *   Mon-Fri 08:30 / 16:15 / 20:00 IST — calls GitHub's workflow_dispatch API
 *     for .github/workflows/reports.yml with an explicit edition and IST date.
 *   Mon-Fri 09:15-15:30 IST every 5 minutes — wakes the instabox box to store
 *     one aggregate Upstox intraday-breadth sample for the current slot.
 *   Mon-Fri 19:30 / 19:45 / 20:15 IST — POSTs to the instabox ingest trigger so
 *     the box wakes from idle auto-pause and runs NSE EOD ingestion (daily,
 *     flows, then desk: deals, alerts, con-call announcements + LLM summaries).
 *   Sat 06:00 IST — weekly maintenance on instabox (backup, index valuations,
 *     20Y archive refresh + studies).
 *   Sat 08:30 IST — weekly wrap report via GitHub Actions.
 *   First Sunday 09:00 IST — monthly prune-db --vacuum on instabox.
 *
 * Report generation and Telegram push stay in GitHub Actions; ingestion/ops
 * run on the residential-network instabox box because NSE blocks cloud IPs and
 * the archive/backups are not in Git. Only the clock lives here, avoiding
 * GitHub Actions `schedule` delays (observed 6-10+ hours late in 2026) and the
 * box's idle auto-pause.
 */

import { resolveScheduledDispatch } from "./schedule.js";

const DEFAULT_WORKFLOW_FILE = "reports.yml";
const DEFAULT_REF = "main";
const GITHUB_API_VERSION = "2022-11-28";
const MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Validate Worker bindings and return the GitHub dispatch target.
 * @param {Record<string, string | undefined>} env
 */
export function readConfig(env) {
  const repo = (env.GITHUB_REPO || "").trim();
  const token = (env.GITHUB_TOKEN || "").trim();
  const ref = (env.GITHUB_REF || DEFAULT_REF).trim() || DEFAULT_REF;
  const workflow = (env.WORKFLOW_FILE || DEFAULT_WORKFLOW_FILE).trim() || DEFAULT_WORKFLOW_FILE;

  if (!repo) {
    throw new Error("GITHUB_REPO is not configured");
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error("GITHUB_REPO must look like owner/repo");
  }
  if (!token) {
    throw new Error("GITHUB_TOKEN secret is not configured");
  }
  return { repo, token, ref, workflow };
}

/**
 * Validate the instabox ingest trigger bindings.
 * @param {Record<string, string | undefined>} env
 */
export function readIngestConfig(env) {
  const url = (env.INGEST_URL || "").trim().replace(/\/+$/, "");
  const token = (env.INGEST_TOKEN || "").trim();
  if (!url) {
    throw new Error("INGEST_URL is not configured");
  }
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/.*)?$/.test(url)) {
    throw new Error("INGEST_URL must be an HTTPS URL");
  }
  if (!token) {
    throw new Error("INGEST_TOKEN secret is not configured");
  }
  return { url, token };
}

/**
 * Trigger one workflow_dispatch run. Retries transient failures (network,
 * 408/429/5xx) and does not retry authentication/validation failures.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{reportType: string, reportDate: string}} payload
 * @param {{fetchImpl?: typeof fetch, sleepImpl?: (ms: number) => Promise<void>}} [options]
 */
export async function dispatchReport(env, payload, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const sleepImpl = options.sleepImpl || sleep;
  const { repo, token, ref, workflow } = readConfig(env);
  const { reportType, reportDate } = payload;

  const [owner, name] = repo.split("/");
  const url =
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}` +
    `/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const body = JSON.stringify({
    ref,
    inputs: {
      report_type: reportType,
      report_date: reportDate,
      send_telegram: "true",
    },
  });

  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "User-Agent": "alphadesk-report-scheduler",
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
        },
        body,
      });

      if (response.ok) {
        const result = {
          dispatched: true,
          status: response.status,
          repo,
          ref,
          workflow,
          reportType,
          reportDate,
        };
        console.log(JSON.stringify({ event: "report_dispatch", ...result }));
        return result;
      }

      let detail = "";
      try {
        detail = (await response.text()).slice(0, 500);
      } catch {
        detail = "";
      }
      lastError = new Error(
        `GitHub workflow_dispatch failed with HTTP ${response.status}` +
          (detail ? `: ${detail}` : ""),
      );
      const retryable =
        response.status === 408 || response.status === 429 || response.status >= 500;
      if (!retryable) {
        break;
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
    if (attempt < MAX_ATTEMPTS) {
      await sleepImpl(RETRY_BASE_MS * attempt);
    }
  }
  throw lastError;
}

/**
 * Ask the instabox ingest trigger to run one ingestion task. The trigger
 * returns 202 immediately and runs the engine in the background; retries
 * transient failures only. The box script takes a flock, so a duplicate
 * request cannot start a second overlapping run.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{task: "daily" | "flows" | "desk" | "intraday" | "weekly" | "prune", reportDate: string}} payload
 * @param {{fetchImpl?: typeof fetch, sleepImpl?: (ms: number) => Promise<void>}} [options]
 */
export async function triggerIngest(env, payload, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const sleepImpl = options.sleepImpl || sleep;
  const { url, token } = readIngestConfig(env);
  const { task, reportDate } = payload;
  const body = JSON.stringify({ task });

  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchImpl(`${url}/run`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "User-Agent": "alphadesk-report-scheduler",
        },
        body,
      });

      if (response.ok) {
        let detail = null;
        try {
          detail = await response.json();
        } catch {
          detail = null;
        }
        const result = {
          triggered: true,
          status: response.status,
          task,
          reportDate,
          log: detail && typeof detail.log === "string" ? detail.log : null,
        };
        console.log(JSON.stringify({ event: "ingest_trigger", ...result }));
        return result;
      }

      let detail = "";
      try {
        detail = (await response.text()).slice(0, 500);
      } catch {
        detail = "";
      }
      lastError = new Error(
        `Ingest trigger failed with HTTP ${response.status}` +
          (detail ? `: ${detail}` : ""),
      );
      const retryable =
        response.status === 408 || response.status === 429 || response.status >= 500;
      if (!retryable) {
        break;
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
    if (attempt < MAX_ATTEMPTS) {
      await sleepImpl(RETRY_BASE_MS * attempt);
    }
  }
  throw lastError;
}

/** Health/page endpoint — confirms configuration without exposing secrets. */
function healthResponse(env) {
  return new Response(
    JSON.stringify({
      service: "alphadesk-report-scheduler",
      ok: true,
      repo: env.GITHUB_REPO || null,
      ref: env.GITHUB_REF || DEFAULT_REF,
      workflow: env.WORKFLOW_FILE || DEFAULT_WORKFLOW_FILE,
      token_configured: Boolean((env.GITHUB_TOKEN || "").trim()),
      ingest: {
        url_configured: Boolean((env.INGEST_URL || "").trim()),
        token_configured: Boolean((env.INGEST_TOKEN || "").trim()),
      },
      schedules_ist: {
        morning: "08:30 Mon-Fri",
        prelim: "16:15 Mon-Fri",
        final: "20:00 Mon-Fri",
        report_weekly: "08:30 Sat",
        ingest_daily: "19:30 Mon-Fri",
        ingest_flows: "19:45 Mon-Fri",
        ingest_desk: "20:15 Mon-Fri",
        ingest_intraday: "09:15-15:30 every 5 min Mon-Fri",
        ingest_weekly: "06:00 Sat",
        ingest_prune: "09:00 first Sun",
      },
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    },
  );
}

export default {
  async scheduled(event, env, ctx) {
    let payload;
    try {
      payload = resolveScheduledDispatch(event.cron, event.scheduledTime);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "scheduler_error",
          stage: "resolve",
          cron: event.cron,
          scheduledTime: event.scheduledTime,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      throw error;
    }
    if (payload === null) {
      // Polling trigger outside the scheduled slots — expected no-op.
      return undefined;
    }
    try {
      if (payload.kind === "ingest") {
        return await triggerIngest(env, payload);
      }
      return await dispatchReport(env, payload);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "scheduler_error",
          stage: payload.kind === "ingest" ? "ingest" : "dispatch",
          cron: event.cron,
          scheduledTime: event.scheduledTime,
          ...payload,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      // Throwing marks the cron invocation as failed in Cloudflare logs/metrics.
      throw error;
    } finally {
      void ctx;
    }
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if ((url.pathname === "/" || url.pathname === "/health") && request.method === "GET") {
      return healthResponse(env);
    }
    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  },
};
