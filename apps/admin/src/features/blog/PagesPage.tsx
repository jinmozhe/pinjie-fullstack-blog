import { DeleteOutlined, EditOutlined, ExportOutlined, PlusOutlined, UndoOutlined } from "@ant-design/icons";
import { ProTable } from "@ant-design/pro-components";
import type { PageChange, PageSummary, PostStatus } from "@pinjie/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { history } from "@umijs/max";
import { Alert, Button, Input, Select, Space, Switch, Tabs, Tag, Typography, message } from "antd";
import { useRef, useState } from "react";

import { PageFrame, QueryState } from "@/components/PageFrame";
import { StandardConfirmModal } from "@/components/StandardConfirmModal";
import { canAccess, useCurrentAdmin } from "@/features/auth";
import { pageApi, type PageFilters } from "@/lib/api/blog";
import { errorMessage } from "@/lib/api/http";
import { pageUrl } from "@/lib/web-url";
import { formatBlogTime } from "./time";

function batch(rows: PageSummary[]): PageChange {
  return { targets: rows.map(({ id, revision }) => ({ id, revision })) };
}

export default function PagesPage() {
  const admin = useCurrentAdmin();
  const client = useQueryClient();
  const [filters, setFilters] = useState<PageFilters>({ page: 1, page_size: 20, deleted: false });
  const [keyword, setKeyword] = useState("");
  const [selected, setSelected] = useState<PageSummary[]>([]);
  const [confirmation, setConfirmation] = useState<PageChange | null>(null);
  const lock = useRef(false);
  const read = canAccess(admin, "pages:read");
  const edit = !filters.deleted && canAccess(admin, "pages:update");
  const change = canAccess(admin, filters.deleted ? "pages:restore" : "pages:delete");
  const query = useQuery({ queryKey: ["pages", filters], queryFn: () => pageApi.list(filters), enabled: read });
  const refresh = () => client.invalidateQueries({ queryKey: ["pages"] });
  const update = (values: PageFilters) => {
    setSelected([]);
    setFilters({ ...filters, page: 1, ...values });
  };
  const lifecycle = useMutation({
    mutationFn: ({ restore, input }: { restore: boolean; input: PageChange }) =>
      pageApi.lifecycle(restore ? "restore" : "delete", input),
    onSuccess: async ({ completed_count: count }, { restore }) => {
      message.success(restore ? `已恢复 ${count} 个页面，当前为隐藏状态` : `已将 ${count} 个页面移入回收站`);
      setConfirmation(null);
      const page = filters.page ?? 1;
      update({ page: query.data?.items.length === count && page > 1 ? page - 1 : page });
      await refresh();
    },
  });
  const status = useMutation({
    mutationFn: (row: PageSummary) => pageApi.status(row.id, { revision: row.revision, status: row.status === "public" ? "hidden" : "public" }),
    onSuccess: async () => { message.success("单页面状态已更新"); setSelected([]); await refresh(); },
  });
  const busy = Boolean(confirmation) || lifecycle.isPending || status.isPending;
  const run = async (operation: () => Promise<unknown>) => {
    if (lock.current || busy) return;
    lock.current = true;
    try { await operation(); }
    catch (error) { message.error(errorMessage(error)); }
    finally { lock.current = false; }
  };
  const action = (rows: PageSummary[], bulk = false) => filters.deleted
    ? <Button type="link" disabled={busy} icon={<UndoOutlined />} onClick={() => void run(() => lifecycle.mutateAsync({ restore: true, input: batch(rows) }))}>{bulk ? "批量恢复" : "恢复"}</Button>
    : <Button type="link" danger disabled={busy} icon={<DeleteOutlined />} onClick={() => setConfirmation(batch(rows))}>{bulk ? "批量删除" : "删除"}</Button>;
  const open = (row: PageSummary) => history.push(`/blog/pages/${row.id}/edit`);
  const hasRows = Boolean(query.data?.items.length);
  if (!read) return <Alert type="warning" title="没有查看单页面的权限" />;
  return <PageFrame title="单页面" description="独立管理页面内容和访问地址。新建页面不会自动加入顶部导航。">
    <Tabs activeKey={filters.deleted ? "trash" : "active"} onChange={(key) => update({ deleted: key === "trash" })}
      items={[{ key: "active", label: "正常页面" }, { key: "trash", label: "回收站" }]} />
    <Space wrap style={{ marginBottom: 16 }}>
      <Input.Search allowClear aria-label="关键词" placeholder="搜索标题或网址" value={keyword} maxLength={200}
        onChange={(e) => setKeyword(e.target.value)} onSearch={(q) => update({ q: q.trim() })} enterButton="查询" />
      <Select<PostStatus> allowClear aria-label="页面状态" placeholder="全部状态" style={{ width: 128 }}
        value={filters.status ?? undefined} options={[{ value: "public", label: "公开" }, { value: "hidden", label: "隐藏" }]}
        onChange={(value) => update({ status: value })} />
      <Button onClick={() => { setKeyword(""); update({ status: undefined, q: "" }); }}>重置</Button>
    </Space>
    <QueryState loading={query.isLoading} error={query.isError ? errorMessage(query.error) : undefined} onRetry={() => void query.refetch()} />
    {query.data && <ProTable<PageSummary>
      rowKey="id" search={false} cardProps={false} className="responsive-data-table" tableLayout="auto"
      headerTitle={filters.deleted ? "回收站单页面列表" : "单页面列表"}
      dataSource={query.data.items} loading={query.isFetching}
      options={{ reload: () => { setSelected([]); void query.refetch(); }, density: true, setting: true, fullScreen: true }}
      pagination={{ current: filters.page, pageSize: 20, total: query.data.total, showSizeChanger: false, onChange: (page) => update({ page }) }}
      rowSelection={change ? { selectedRowKeys: selected.map((row) => row.id), onChange: (_, rows) => setSelected(rows), getCheckboxProps: () => ({ disabled: busy }) } : false}
      tableAlertOptionRender={() => action(selected, true)}
      toolBarRender={() => [!filters.deleted && canAccess(admin, "pages:create") &&
        <Button key="new" type="primary" icon={<PlusOutlined />} onClick={() => history.push("/blog/pages/new")}>新建单页面</Button>]}
      columns={[
        {
          title: "页面标题",
          dataIndex: "title",
          ellipsis: true,
          onCell: () => ({ style: { minWidth: 120, maxWidth: 0 } }),
          render: (_, row) => edit
            ? <Typography.Link style={{ display: "block", maxWidth: "100%" }} ellipsis title={row.title} onClick={() => open(row)}>{row.title}</Typography.Link>
            : <Typography.Text style={{ display: "block", maxWidth: "100%" }} ellipsis={{ tooltip: row.title }}>{row.title}</Typography.Text>,
        },
        {
          title: "页面 URL",
          width: hasRows ? 168 : undefined,
          onCell: () => (hasRows ? { style: { width: 168, maxWidth: 168 } } : {}),
          render: (_, row) => (
            <Typography.Text style={{ maxWidth: 136 }} ellipsis={{ tooltip: pageUrl(row.slug) }} copyable={{ text: pageUrl(row.slug) }}>
              /{row.slug}
            </Typography.Text>
          ),
        },
        {
          title: "状态",
          width: hasRows ? 88 : undefined,
          onCell: () => (hasRows ? { style: { width: 88 } } : {}),
          render: (_, row) => edit
            ? <Switch aria-label={`切换公开状态 ${row.title}`} checked={row.status === "public"} checkedChildren="公开" unCheckedChildren="隐藏" disabled={busy} loading={status.isPending && status.variables?.id === row.id} onChange={() => void run(() => status.mutateAsync(row))} />
            : <Tag>{filters.deleted ? "已回收" : row.status === "public" ? "公开" : "隐藏"}</Tag>,
        },
        {
          title: "创建时间",
          width: hasRows ? 164 : undefined,
          onCell: () => (hasRows ? { style: { width: 164 } } : {}),
          render: (_, row) => formatBlogTime(row.created_at),
        },
        {
          title: "更新时间",
          width: hasRows ? 164 : undefined,
          onCell: () => (hasRows ? { style: { width: 164 } } : {}),
          render: (_, row) => formatBlogTime(row.updated_at),
        },
        {
          title: "操作",
          width: "1%",
          render: (_, row) => <Space className="table-actions" size={4} wrap={false}>
            {edit && <Button type="link" icon={<EditOutlined />} onClick={() => open(row)}>编辑</Button>}
            {!filters.deleted && row.status === "public" && <Button type="link" icon={<ExportOutlined />} href={pageUrl(row.slug)} target="_blank" rel="noopener noreferrer">访问</Button>}
            {change && action([row])}
          </Space>,
        },
      ]}
    />}
    <StandardConfirmModal open={Boolean(confirmation)} title="将单页面移入回收站" loading={lifecycle.isPending}
      description={`将所选 ${confirmation?.targets.length ?? 0} 个页面移入回收站，当前及历史网址停止访问，图片引用保留。可在回收站恢复为隐藏状态。`}
      onCancel={() => setConfirmation(null)} onConfirm={async () => {
        if (confirmation) await lifecycle.mutateAsync({ restore: false, input: confirmation });
      }} />
  </PageFrame>;
}
