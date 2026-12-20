"use client";

import { useReportWebVitals } from "next/web-vitals";

// 仅发送页面类型、视口分组和指标，不带查询词、来源网址或 Cookie。
function report({ name, value }: { name: string; value: number }) {
  if (!["LCP", "INP", "CLS", "TTFB"].includes(name) || !Number.isFinite(value) || value < 0) return;
  const path = window.location.pathname;
  const group =
    /^\/(posts|categories|tags|archives|series|search)(?:\/|$)/.exec(path)?.[1] ??
    (path === "/" ? "home" : "page");
  const viewport = window.matchMedia("(max-width: 767px)").matches ? "narrow" : "wide";
  const params = new URLSearchParams({ group, viewport, name, value: value.toFixed(4) });
  void window
    .fetch(`/metrics/vitals?${params.toString()}`, {
      method: "POST",
      keepalive: true,
      credentials: "omit",
      mode: "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
    })
    .then((response) => {
      if (response.status !== 204) window.console.warn("性能指标接收异常", response.status);
    })
    .catch(() => window.console.warn("性能指标发送失败"));
}

export function ReadingVitals() {
  useReportWebVitals(report);
  return null;
}
