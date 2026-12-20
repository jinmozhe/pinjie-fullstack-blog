import type { ProColumns } from "@ant-design/pro-components";
import type { TaxonomyCreate, TaxonomyImpact, TaxonomyRead } from "@pinjie/api-client";
import { DeleteOutlined, EditOutlined, PlusOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { ProTable } from "@ant-design/pro-components";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, Input, InputNumber, Modal, Select, Space, Switch, Tag, message } from "antd";
import { useEffect, useRef, useState } from "react";

import { PageFrame, QueryState } from "@/components/PageFrame";
import { StandardConfirmModal } from "@/components/StandardConfirmModal";
import { canAccess, useCurrentAdmin } from "@/features/auth";
import { blogApi, type TaxonomyKind } from "@/lib/api/blog";
import { errorMessage } from "@/lib/api/http";

import { CategoryThemePicker, CategoryThemePill, DEFAULT_CATEGORY_COLOR_THEME } from "./categoryThemes";
import { TopicFields } from "./SearchFields";
import "./blog.css";

const SORT_ORDER_MIN = -9999;
const SORT_ORDER_MAX = 9999;

type FeaturedFilter = "all" | "featured" | "normal";

/** 列表行内排序值输入控件：支持回车或失焦提交，失败自动恢复原值。 */
function InlineSortOrderCell({
  row,
  label,
  disabled,
  loading,
  onSave,
}: {
  row: TaxonomyRead;
  label: string;
  disabled: boolean;
  loading: boolean;
  onSave: (target: TaxonomyRead, nextSortOrder: number) => Promise<boolean>;
}) {
  const currentValue = row.sort_order ?? 0;
  const [draft, setDraft] = useState<number | null>(currentValue);

  useEffect(() => {
    setDraft(currentValue);
  }, [currentValue, row.revision]);

  const commit = async () => {
    if (disabled || loading) return;
    if (draft === null || !Number.isInteger(draft) || draft < SORT_ORDER_MIN || draft > SORT_ORDER_MAX) {
      setDraft(currentValue);
      return;
    }
    if (draft === currentValue) return;
    const saved = await onSave(row, draft);
    if (!saved) setDraft(currentValue);
  };

  return (
    <InputNumber
      size="small"
      className="blog-sort-input"
      min={SORT_ORDER_MIN}
      max={SORT_ORDER_MAX}
      precision={0}
      value={draft}
      disabled={disabled || loading}
      aria-label={`修改${label}排序：${row.name}`}
      onChange={(value) => setDraft(typeof value === "number" ? value : null)}
      onBlur={() => void commit()}
      onPressEnter={() => void commit()}
    />
  );
}

export function TaxonomyPage({ kind }: { kind: TaxonomyKind }) {
  const isCategory = kind === "categories";
  const label = isCategory ? "分类" : "标签";
  const current = useCurrentAdmin();
  const canRead = canAccess(current, `${kind}:read`);
  const canCreate = canAccess(current, `${kind}:create`);
  const canUpdate = canAccess(current, `${kind}:update`);
  const canDelete = canAccess(current, `${kind}:delete`);
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [featuredFilter, setFeaturedFilter] = useState<FeaturedFilter>("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<TaxonomyRead | "new" | null>(null);
  const [impact, setImpact] = useState<TaxonomyImpact | null>(null);
  const [form] = Form.useForm<TaxonomyCreate>();
  const [imageBusy, setImageBusy] = useState(false);
  const submitting = useRef(false);
  const slugLock = useRef(false);
  const inlineLock = useRef(false);
  const isFeaturedParam = !isCategory && featuredFilter !== "all" ? featuredFilter === "featured" : undefined;
  const query = useQuery({
    queryKey: ["blog", kind, page, isFeaturedParam ?? "all"],
    queryFn: () => blogApi.taxonomy(kind, page, 20, { is_featured: isFeaturedParam }),
    enabled: canRead,
  });
  const hasRows = Boolean(query.data?.items.length);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["blog"] });
  const save = useMutation({
    mutationFn: async (values: TaxonomyCreate) => {
      const sortOrder = values.sort_order ?? 0;
      const payload: TaxonomyCreate = isCategory
        ? { name: values.name, slug: values.slug, color_theme: values.color_theme ?? null, sort_order: sortOrder }
        : { name: values.name, slug: values.slug, sort_order: sortOrder, is_featured: Boolean(values.is_featured) };
      if (values.seo && Object.values(values.seo).some((value) => value !== undefined)) {
        payload.seo = { ...values.seo, selections: values.seo.selections?.map(item => item.trim()).filter(Boolean) };
      }
      if (editing === "new") return blogApi.createTaxonomy(kind, payload);
      if (!editing) throw new Error("编辑目标不存在");
      return blogApi.updateTaxonomy(kind, editing.id, { ...payload, revision: editing.revision });
    },
    onSuccess: async () => { setEditing(null); message.success(`${label}已保存`); await invalidate(); },
  });
  const updateSort = useMutation({
    mutationFn: ({ row, sort_order }: { row: TaxonomyRead; sort_order: number }) =>
      blogApi.updateTaxonomySort(kind, row.id, { revision: row.revision, sort_order }),
    onSuccess: async () => { message.success(`${label}排序已更新`); await invalidate(); },
  });
  const toggleFeatured = useMutation({
    mutationFn: ({ row, is_featured }: { row: TaxonomyRead; is_featured: boolean }) =>
      blogApi.updateTagFeatured(row.id, { revision: row.revision, is_featured }),
    onSuccess: async () => { message.success("标签推荐状态已更新"); await invalidate(); },
  });
  const preview = useMutation({ mutationFn: (ids: string[]) => blogApi.deleteImpact(kind, ids), onSuccess: setImpact, onError: (error) => message.error(errorMessage(error)) });
  const remove = useMutation({
    mutationFn: (snapshot: TaxonomyImpact) => blogApi.deleteTaxonomy(kind, { target_ids: snapshot.targets.map((target) => target.id), confirmation: snapshot.confirmation }),
    onSuccess: async () => { setImpact(null); setSelected([]); message.success(`${label}已删除，文章已保留`); await invalidate(); },
  });
  const suggestSlug = useMutation({
    mutationFn: (input: { name: string; exclude_id?: string | null }) => blogApi.suggestTaxonomySlug(kind, input),
  });
  const modalBusy = save.isPending || suggestSlug.isPending || imageBusy;
  const busy = modalBusy || preview.isPending || remove.isPending || updateSort.isPending || toggleFeatured.isPending || Boolean(impact) || Boolean(editing);
  const submit = async () => {
    if (submitting.current || slugLock.current || imageBusy) return;
    submitting.current = true;
    try { await save.mutateAsync(await form.validateFields()); }
    catch (error) { if (error instanceof Error) message.error(errorMessage(error)); }
    finally { submitting.current = false; }
  };
  const handleSaveSort = async (row: TaxonomyRead, sortOrder: number): Promise<boolean> => {
    if (inlineLock.current) return false;
    inlineLock.current = true;
    try {
      await updateSort.mutateAsync({ row, sort_order: sortOrder });
      return true;
    } catch (error) {
      message.error(errorMessage(error));
      return false;
    } finally {
      inlineLock.current = false;
    }
  };
  const handleToggleFeatured = async (row: TaxonomyRead, isFeatured: boolean) => {
    if (inlineLock.current || Boolean(row.is_featured) === isFeatured) return;
    inlineLock.current = true;
    try {
      await toggleFeatured.mutateAsync({ row, is_featured: isFeatured });
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      inlineLock.current = false;
    }
  };
  const generateSlug = async () => {
    if (slugLock.current || submitting.current) return;
    const name = String(form.getFieldValue("name") ?? "").trim();
    if (!name) { message.warning(`请先输入${label}名称`); return; }
    slugLock.current = true;
    try {
      const excludeId = editing && editing !== "new" ? editing.id : undefined;
      const result = await suggestSlug.mutateAsync({ name, exclude_id: excludeId });
      form.setFieldValue("slug", result.slug);
      void form.validateFields(["slug"]).catch(() => undefined);
      if (result.deduplicated) message.info("原标识已存在，已自动生成唯一标识");
      else message.success("已自动生成网址标识");
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      slugLock.current = false;
    }
  };
  const columns: ProColumns<TaxonomyRead>[] = [
    { title: "名称", dataIndex: "name", ellipsis: true, onCell: () => ({ style: { minWidth: 120, maxWidth: 0 } }) },
    { title: "标识", dataIndex: "slug", ellipsis: true, width: hasRows ? 220 : undefined, onCell: () => ({ style: { minWidth: 120, maxWidth: 220 } }) },
    ...(isCategory
      ? [{
        title: "配色主题",
        dataIndex: "color_theme",
        width: hasRows ? 140 : undefined,
        onHeaderCell: () => ({ style: { whiteSpace: "nowrap" as const } }),
        onCell: () => ({ style: { whiteSpace: "nowrap" as const } }),
        render: (_: unknown, row: TaxonomyRead) => <CategoryThemePill value={row.color_theme} />,
      }]
      : [{
        title: "首页推荐",
        dataIndex: "is_featured",
        width: hasRows ? 110 : undefined,
        onHeaderCell: () => ({ style: { whiteSpace: "nowrap" as const } }),
        onCell: () => ({ style: { whiteSpace: "nowrap" as const } }),
        render: (_: unknown, row: TaxonomyRead) => canUpdate
          ? (
            <Switch
              checked={Boolean(row.is_featured)}
              checkedChildren="推荐"
              unCheckedChildren="普通"
              aria-label={`${row.is_featured ? "取消推荐" : "设为推荐"}标签：${row.name}`}
              disabled={busy}
              loading={toggleFeatured.isPending && toggleFeatured.variables?.row.id === row.id}
              onChange={(checked) => void handleToggleFeatured(row, checked)}
            />
          )
          : <Tag color={row.is_featured ? "blue" : "default"}>{row.is_featured ? "推荐" : "普通"}</Tag>,
      }]),
    {
      title: "排序",
      dataIndex: "sort_order",
      width: hasRows ? 120 : undefined,
      onHeaderCell: () => ({ style: { whiteSpace: "nowrap" as const } }),
      onCell: () => ({ style: { whiteSpace: "nowrap" as const } }),
      render: (_, row) => canUpdate
        ? (
          <InlineSortOrderCell
            row={row}
            label={label}
            disabled={busy}
            loading={updateSort.isPending && updateSort.variables?.row.id === row.id}
            onSave={handleSaveSort}
          />
        )
        : (row.sort_order ?? 0),
    },
    {
      title: "操作",
      width: "1%",
      render: (_, row) => <Space className="table-actions" wrap={false}>
        {canUpdate && <Button type="link" icon={<EditOutlined />} disabled={busy} onClick={() => {
          save.reset();
          suggestSlug.reset();
          setEditing(row);
          form.resetFields();
          form.setFieldsValue({ seo: row.seo });
          form.setFieldsValue(isCategory
            ? { name: row.name, slug: row.slug, color_theme: row.color_theme ?? undefined, sort_order: row.sort_order ?? 0 }
            : { name: row.name, slug: row.slug, sort_order: row.sort_order ?? 0, is_featured: Boolean(row.is_featured) });
        }}>编辑</Button>}
        {canDelete && <Button type="link" danger icon={<DeleteOutlined />} disabled={busy} onClick={() => preview.mutate([row.id])}>删除</Button>}
      </Space>,
    },
  ];
  if (!canRead) return <PageFrame title={`${label}管理`} description="维护文章的分类与标签。"><Alert type="warning" title="没有查看权限" /></PageFrame>;
  return <PageFrame
    title={`${label}管理`}
    description={isCategory
      ? "排序值越小越靠前（同值按名称排序）。删除分类会解除全部关联，包含回收站文章；文章本身会保留。"
      : "排序值越小越靠前（同值按名称排序）；设为推荐的标签会优先展示在公开站首页。删除标签会解除全部关联，包含回收站文章；文章本身会保留。"}
  >
    <QueryState loading={query.isLoading} error={query.isError ? errorMessage(query.error) : undefined} onRetry={() => void query.refetch()} />
    {query.data && <ProTable<TaxonomyRead>
      className="responsive-data-table" rowKey="id" cardProps={false} search={false}
      headerTitle={`${label}列表`} dataSource={query.data.items} loading={query.isFetching}
      options={{ reload: () => void query.refetch(), density: true, setting: true, fullScreen: true }}
      pagination={{ current: page, pageSize: 20, total: query.data.total, showSizeChanger: false, onChange: (next) => { setPage(next); setSelected([]); } }}
      tableLayout="auto"
      rowSelection={canDelete ? { selectedRowKeys: selected, onChange: (keys) => setSelected(keys.map(String)), getCheckboxProps: () => ({ disabled: busy }) } : false}
      tableAlertOptionRender={() => <Button danger icon={<DeleteOutlined />} disabled={busy} onClick={() => preview.mutate([...selected])}>批量删除</Button>}
      toolBarRender={() => [
        !isCategory && (
          <Select<FeaturedFilter>
            key="featured-filter"
            aria-label="首页推荐筛选"
            className="blog-featured-filter"
            value={featuredFilter}
            disabled={busy}
            options={[
              { value: "all", label: "全部标签" },
              { value: "featured", label: "仅首页推荐" },
              { value: "normal", label: "普通标签" },
            ]}
            onChange={(value) => { setFeaturedFilter(value); setPage(1); setSelected([]); }}
          />
        ),
        canCreate && <Button key="create" type="primary" icon={<PlusOutlined />} disabled={busy} onClick={() => {
          save.reset();
          suggestSlug.reset();
          form.resetFields();
          form.setFieldsValue(isCategory
            ? { color_theme: DEFAULT_CATEGORY_COLOR_THEME, sort_order: 0 }
            : { sort_order: 0, is_featured: false });
          setEditing("new");
        }}>新建{label}</Button>,
      ]}
      columns={columns}
    />}
    <Modal open={Boolean(editing)} width={isCategory ? 560 : 520} title={`${editing === "new" ? "新建" : "编辑"}${label}`} okText="保存" cancelText="取消" confirmLoading={save.isPending}
      okButtonProps={{ disabled: modalBusy }}
      closable={!modalBusy} maskClosable={!modalBusy} keyboard={!modalBusy} cancelButtonProps={{ disabled: modalBusy }}
      onCancel={() => { if (!submitting.current && !slugLock.current) setEditing(null); }} onOk={() => void submit()}>
      {save.isError && <Alert type="error" showIcon title={errorMessage(save.error)} />}
      <Form form={form} layout="vertical" disabled={modalBusy}>
        <Form.Item name="name" label="名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={80} /></Form.Item>
        <Form.Item name="slug" label="网址标识" extra="支持手动输入或按名称自动生成；默认不加连字符，名称自带连字符时保留。" rules={[{ required: true }, { pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: "使用小写字母、数字和连字符" }]}>
          <Input
            maxLength={120}
            placeholder="例如：daily"
            addonAfter={<Button type="link" size="small" className="blog-slug-generate-btn" icon={<ThunderboltOutlined />} loading={suggestSlug.isPending} disabled={modalBusy} onClick={() => void generateSlug()}>自动生成</Button>}
          />
        </Form.Item>
        <Form.Item
          name="sort_order"
          label="排序值"
          initialValue={0}
          extra="数字越小越靠前，支持 -9999 至 9999，默认 0；同值按名称排序。"
          rules={[{ required: true, message: "请输入排序值" }]}
        >
          <InputNumber min={SORT_ORDER_MIN} max={SORT_ORDER_MAX} precision={0} style={{ width: "100%" }} />
        </Form.Item>
        {isCategory ? (
          <Form.Item
            name="color_theme"
            label="配色主题"
            extra="固定提供 6 套遵循“近墨者”配色规范的主题色，同步用于公开站分类胶囊、文章卡片标签与无图封面；未指定时按默认规则回退。"
          >
            <CategoryThemePicker disabled={modalBusy} />
          </Form.Item>
        ) : (
          <Form.Item
            name="is_featured"
            label="首页推荐"
            valuePropName="checked"
            initialValue={false}
            extra="开启后该标签会优先展示在公开站首页标签区（仅展示有关联公开文章的标签）。"
          >
            <Switch checkedChildren="推荐" unCheckedChildren="普通" />
          </Form.Item>
        )}
        <TopicFields category={isCategory} creating={editing === "new"} onUpload={setImageBusy} />
      </Form>
    </Modal>
    <StandardConfirmModal open={Boolean(impact)} title={`删除${label}`} loading={remove.isPending} onCancel={() => setImpact(null)}
      description={impact ? `将删除：${impact.targets.map((target) => target.name).join("、")}。影响 ${impact.affected_posts} 篇文章（包含回收站）。文章会保留，${kind === "tags" ? "其他标签不受影响；" : "关联分类会设为空；"}${label}本身无法从文章回收站恢复。` : ""}
      onConfirm={async () => { if (impact) await remove.mutateAsync(impact); }} />
  </PageFrame>;
}
