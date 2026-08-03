import type { AuditDashboardEvent, AuditStatus } from "../services/audit-service.js";
import { html, joinHtml, renderHtmlDocument, type HtmlFragment } from "./html.js";

export interface AuditDashboardQuery {
  limit: number;
  offset: number;
  status?: AuditStatus;
  operationId?: string;
  walletId?: string;
}

export interface AuditDashboardInput {
  events: readonly AuditDashboardEvent[];
  query: AuditDashboardQuery;
}

const dashboardPath = "/admin/audit-dashboard";

export function renderAuditDashboard(input: AuditDashboardInput): string {
  return renderHtmlDocument({
    title: "Admin Audit Dashboard",
    body: joinHtml([
      html`<h1>Admin Audit Dashboard</h1>`,
      renderFilterSummary(input.query),
      renderAuditTable(input.events),
      renderPagination(input.query, input.events.length)
    ])
  });
}

function renderFilterSummary(query: AuditDashboardQuery): HtmlFragment {
  return joinHtml([
    html`<p>`,
    html`Limit ${query.limit}`,
    html` | Offset ${query.offset}`,
    renderSummaryFilter("Status", query.status),
    renderSummaryFilter("Operation", query.operationId),
    renderSummaryFilter("Wallet", query.walletId),
    html`</p>`
  ]);
}

function renderSummaryFilter(label: string, value: string | undefined): HtmlFragment {
  if (value === undefined) {
    return html``;
  }

  return html` | ${label} ${value}`;
}

function renderAuditTable(events: readonly AuditDashboardEvent[]): HtmlFragment {
  return joinHtml([
    html`<table><thead><tr>`,
    html`<th>Time</th>`,
    html`<th>User</th>`,
    html`<th>Agent / Session</th>`,
    html`<th>Operation</th>`,
    html`<th>Wallet</th>`,
    html`<th>Chain</th>`,
    html`<th>Amount</th>`,
    html`<th>Risk</th>`,
    html`<th>Approval</th>`,
    html`<th>Tx ID</th>`,
    html`<th>Status</th>`,
    html`<th>Trace ID</th>`,
    html`</tr></thead><tbody>`,
    events.length === 0 ? renderEmptyRow() : joinHtml(events.map(renderAuditRow)),
    html`</tbody></table>`
  ]);
}

function renderAuditRow(event: AuditDashboardEvent): HtmlFragment {
  return joinHtml([
    html`<tr>`,
    renderCell(event.createdAt),
    renderCell(event.nyxUserId),
    renderCell(event.agentId),
    renderCell(event.operationId),
    renderCell(event.walletId),
    renderCell(event.chainId),
    renderCell(event.amount),
    renderCell(event.riskLevel),
    renderCell(event.approvalId),
    renderCell(event.txId),
    renderCell(event.status),
    renderCell(event.traceId),
    html`</tr>`
  ]);
}

function renderCell(value: string | undefined): HtmlFragment {
  if (value === undefined || value.trim().length === 0) {
    return html`<td>&mdash;</td>`;
  }

  return html`<td>${value}</td>`;
}

function renderEmptyRow(): HtmlFragment {
  return html`<tr><td colspan="12">&mdash;</td></tr>`;
}

function renderPagination(query: AuditDashboardQuery, rowCount: number): HtmlFragment {
  const links: HtmlFragment[] = [];
  if (query.offset > 0) {
    links.push(renderPaginationLink("Previous", { ...query, offset: Math.max(0, query.offset - query.limit) }));
  }
  if (rowCount === query.limit) {
    links.push(renderPaginationLink("Next", { ...query, offset: query.offset + query.limit }));
  }
  if (links.length === 0) {
    return html``;
  }

  return joinHtml([html`<nav>`, joinHtml(links, html` `), html`</nav>`]);
}

function renderPaginationLink(label: string, query: AuditDashboardQuery): HtmlFragment {
  return html`<a href="${buildDashboardHref(query)}">${label}</a>`;
}

function buildDashboardHref(query: AuditDashboardQuery): string {
  const params = new URLSearchParams({
    limit: String(query.limit),
    offset: String(query.offset)
  });

  appendOptionalParam(params, "status", query.status);
  appendOptionalParam(params, "operationId", query.operationId);
  appendOptionalParam(params, "walletId", query.walletId);

  return `${dashboardPath}?${params.toString()}`;
}

function appendOptionalParam(params: URLSearchParams, name: string, value: string | undefined): void {
  if (value !== undefined) {
    params.set(name, value);
  }
}
